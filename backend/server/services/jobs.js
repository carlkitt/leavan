import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import mongoose from 'mongoose';
import { Admin, BACKED_UP, Backup, Family, Reply, Settings, getSettings } from '../models.js';
import { listInWords } from '../lib/names.js';
import { addDays, daysBetween, hourNow, startOfDay, today } from '../lib/time.js';
import { countSeats, purgeRemoved } from './guestlist.js';

const { EJSON } = mongoose.mongo.BSON;
const zip = promisify(gzip);
const unzip = promisify(gunzip);

/* ---------- the daily backup, kept for 30 days ---------- */

// Packs the guest list (families, replies, history, settings, admins) into one compressed file.
export async function packGuestList(now = new Date()) {
  const collections = {};
  for (const [name, model] of Object.entries(BACKED_UP)) collections[name] = await model.collection.find({}).toArray();
  return zip(EJSON.stringify({ madeAt: now, collections }, { relaxed: false }));
}

// Keeps today's backup in the database, where it survives the server being restarted or redeployed.
export async function writeBackup(ctx) {
  const now = ctx.now();
  const day = today(ctx.config.timezone, now);
  const data = await packGuestList(now);
  await Backup.updateOne({ _id: day }, { $set: { madeAt: now, data } }, { upsert: true });
  for (const kept of await Backup.find({}, { _id: 1 }).lean()) {
    if (daysBetween(kept._id, day) > ctx.config.backupDays) await Backup.deleteOne({ _id: kept._id });
  }
  return { day, bytes: data.length };
}

export async function readBackup(day) {
  const kept = await Backup.findById(day);
  return kept ? Buffer.from(kept.data) : null;
}

// Puts the guest list back exactly as it was when the backup was made. Everything saved since is replaced.
export async function restoreBackup(packed) {
  const { collections } = EJSON.parse((await unzip(packed)).toString('utf8'), { relaxed: false });
  const counts = {};
  for (const [name, model] of Object.entries(BACKED_UP)) {
    const docs = collections[name] || [];
    await model.collection.deleteMany({});
    if (docs.length) await model.collection.insertMany(docs);
    counts[name] = docs.length;
  }
  return counts;
}

/* ---------- the evening summary ---------- */

// The replies since the last summary and the running count, for Owners who chose one email each evening.
async function sendSummary(ctx, settings) {
  const now = ctx.now();
  const since = settings.lastSummaryAt || startOfDay(today(ctx.config.timezone, now), ctx.config.timezone);
  await Settings.updateOne({ _id: 'wedding' }, { $set: { lastSummaryAt: now } });

  const owners = await Admin.find({ role: 'owner', notify: 'daily' }).lean();
  const families = await Family.find({ removedAt: null }).lean();
  if (!owners.length || !families.length) return;
  const replies = await Reply.find({ at: { $gt: since, $lte: now } }).sort({ at: 1 }).lean();
  const names = new Map(families.map((family) => [String(family._id), family.name]));
  const lines = replies
    .filter((reply) => names.has(String(reply.family)))
    .map((reply) =>
      reply.count > 0
        ? `${names.get(String(reply.family))}: ${reply.count} of ${reply.seats} attending (${listInWords(reply.names)})`
        : `${names.get(String(reply.family))}: not coming`
    );
  const totals = countSeats(families);
  await ctx.mailer.send({
    to: owners.map((owner) => owner.email),
    subject: lines.length ? `Lea & Van: ${lines.length} new ${lines.length === 1 ? 'reply' : 'replies'}` : 'Lea & Van: no new replies today',
    text:
      (lines.length ? `Replies since the last summary:\n\n${lines.join('\n')}` : 'No replies have arrived since the last summary.') +
      `\n\nSo far: ${totals.attending} attending, ${totals.notComing} not coming, ${totals.awaiting} awaiting reply, of ${totals.seats} seats.` +
      `\n${totals.repliedFamilies} of ${totals.families} families have replied.` +
      `\n\n${ctx.config.publicUrl}/admin`,
  });
}

// On the date the couple chose after the wedding: a reminder to download the list and delete the data.
async function sendReminder(ctx, settings) {
  const day = today(ctx.config.timezone, ctx.now());
  if (!settings.reminderDate || settings.reminderSentAt || day < settings.reminderDate) return;
  const owners = await Admin.find({ role: 'owner' }).lean();
  await ctx.mailer.send({
    to: owners.map((owner) => owner.email),
    subject: 'Lea & Van: time to download and delete the guest data',
    text:
      'You asked to be reminded today. Download the full guest list from the dashboard for your own records, ' +
      `then delete the guest data.\n\n${ctx.config.publicUrl}/admin`,
  });
  await Settings.updateOne({ _id: 'wedding' }, { $set: { reminderSentAt: ctx.now() } });
}

/* ---------- things that run by themselves ---------- */

/*
 * Once a day, at the evening hour: the summary, the backup, the clean-up of removed families, and the reminder.
 * A host may put an idle server to sleep, so this also catches up: if a whole evening was slept through,
 * the work is done as soon as the server is awake again. Only one run claims each day,
 * so a restart or a second server never repeats it. Returns whether anything ran.
 */
export async function runEvening(ctx, { force = false } = {}) {
  const now = ctx.now();
  const day = today(ctx.config.timezone, now);
  const settings = await getSettings();
  if (!force) {
    const evening = hourNow(ctx.config.timezone, now) >= ctx.config.eveningHour;
    const missed = Boolean(settings.lastEveningRun) && daysBetween(settings.lastEveningRun, day) > 1;
    if (!evening && !missed) return false;
    const claim = evening ? day : addDays(day, -1);
    const claimed = await Settings.findOneAndUpdate({ _id: 'wedding', lastEveningRun: { $ne: claim } }, { $set: { lastEveningRun: claim } }).lean();
    if (!claimed) return false;
  }
  const steps = [
    ['summary', () => sendSummary(ctx, settings)],
    ['backup', () => writeBackup(ctx)],
    ['clean-up', () => purgeRemoved(ctx)],
    ['reminder', () => sendReminder(ctx, settings)],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (err) {
      console.error(`[evening] ${name} failed:`, err.message);
    }
  }
  return true;
}

export function startJobs(ctx) {
  const tick = () => runEvening(ctx).catch((err) => console.error('[evening] failed:', err.message));
  const timer = setInterval(tick, 60_000);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
