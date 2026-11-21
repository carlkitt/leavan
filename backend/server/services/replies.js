import { Admin, Family, Reply } from '../models.js';
import { cleanName, isFullName, listInWords } from '../lib/names.js';
import { Refusal, countSeats, isId, log } from './guestlist.js';

/*
 * What a reply must be: a whole number from none up to the family's seats,
 * and a first and last name for each person attending.
 * Returns { count, names } or { refused: 'invalid' | 'too_many' | 'name_missing' }.
 */
export function readReply(family, input) {
  const count = input?.count;
  if (!Number.isInteger(count) || count < 0) return { refused: 'invalid' };
  if (count > family.seats) return { refused: 'too_many' };
  if (!Array.isArray(input.names) || input.names.length !== count) return { refused: 'name_missing' };
  const names = input.names.map(cleanName);
  if (!names.every(isFullName)) return { refused: 'name_missing' };
  return { count, names };
}

function describe(count, before) {
  const now = count === 0 ? 'not coming' : `${count} attending`;
  if (!before) return now;
  const was = before.count === 0 ? 'not coming' : `${before.count} attending`;
  return was === now ? `${now} (sent again)` : `${now}, changed from ${was}`;
}

/*
 * Save a reply. The newest reply is the one that counts; every reply is kept.
 * `via` is { source: 'invitation' } for a guest, or { source: 'admin', by } for a reply an admin entered.
 * Returns the updated family, or null if the family's seats dropped below the count meanwhile.
 */
export async function saveReply(ctx, family, { count, names }, via) {
  const now = ctx.now();
  const before = family.reply ? { count: family.reply.count } : null;
  const reply = { count, names, at: now, source: via.source, by: via.by || null, reviewed: false };

  const updated = await Family.findOneAndUpdate(
    { _id: family._id, removedAt: null, seats: { $gte: count } },
    { $set: { reply, needsReply: false, lastActivityAt: now } },
    { returnDocument: 'after' }
  );
  if (!updated) return null;

  await Reply.create({ family: family._id, count, names, seats: updated.seats, at: now, source: via.source, by: via.by || null });
  await log({
    at: now,
    who: via.source === 'admin' ? via.by : 'From the invitation',
    type: 'reply',
    text: `${via.source === 'admin' ? 'Reply entered' : 'Replied'}: ${describe(count, before)}`,
    family: family._id,
    familyName: family.name,
  });

  if (via.source === 'invitation') {
    notifyOwners(ctx, updated).catch((err) => console.error('[mail] reply notice not sent:', err.message));
  }
  return updated;
}

// Owners who chose "every time a guest replies" hear about it straight away.
async function notifyOwners(ctx, family) {
  const owners = await Admin.find({ role: 'owner', notify: 'every' }).lean();
  if (!owners.length) return;
  const totals = countSeats(await Family.find({ removedAt: null }).lean());
  const { count, names } = family.reply;
  await ctx.mailer.send({
    to: owners.map((owner) => owner.email),
    subject:
      count > 0
        ? `${family.name} replied: ${count} of ${family.seats} attending`
        : `${family.name} replied: not coming`,
    text:
      (count > 0 ? `Attending: ${listInWords(names)}.` : `The ${family.name} family cannot come.`) +
      `\n\nSo far: ${totals.attending} attending, ${totals.notComing} not coming, ${totals.awaiting} awaiting reply, of ${totals.seats} seats.` +
      `\n\n${ctx.config.publicUrl}/admin`,
  });
}

/* ---------- what admins can do with replies ---------- */

async function familyFor(id) {
  if (!isId(id)) throw new Refusal(404, 'not_found', 'That family is not on the list.');
  const family = await Family.findOne({ _id: id, removedAt: null });
  if (!family) throw new Refusal(404, 'not_found', 'That family is not on the list. It may have been removed.');
  return family;
}

// For a guest who answered by phone or in person. Allowed after replies close.
export async function enterReply(ctx, id, input, admin) {
  const family = await familyFor(id);
  const reply = readReply(family, input);
  if (reply.refused === 'too_many') {
    throw new Refusal(422, 'too_many', `The ${family.name} family has ${family.seats} ${family.seats === 1 ? 'seat' : 'seats'}. Raise their seats first to enter more.`);
  }
  if (reply.refused === 'name_missing') throw new Refusal(422, 'name_missing', 'Enter a first and last name for each person attending.');
  if (reply.refused) throw new Refusal(422, 'invalid', 'Choose how many will attend.');
  const updated = await saveReply(ctx, family, reply, { source: 'admin', by: admin.name });
  if (!updated) throw new Refusal(409, 'too_many', 'This family was changed a moment ago. Open it again and retry.');
  return updated;
}

// Back to "no reply", so the family can answer again. The cleared reply stays in the history.
export async function clearReply(ctx, id, admin) {
  const family = await familyFor(id);
  if (!family.reply) return family;
  const now = ctx.now();
  const was = family.reply.count === 0 ? 'not coming' : `${family.reply.count} attending`;
  family.set({ reply: null, lastActivityAt: now });
  await family.save();
  await log({ at: now, who: admin.name, type: 'reply_cleared', text: `Reply cleared (was ${was})`, family: family._id, familyName: family.name });
  return family;
}

// An admin has looked at a name that is not on the family's list and is content with it.
export async function markReviewed(ctx, id, admin) {
  const family = await familyFor(id);
  if (!family.reply || family.reply.reviewed) return family;
  const now = ctx.now();
  family.reply.reviewed = true;
  await family.save();
  await log({ at: now, who: admin.name, type: 'reply_reviewed', text: 'Unfamiliar name in the reply reviewed', family: family._id, familyName: family.name });
  return family;
}
