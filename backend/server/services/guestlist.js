import { Activity, Family, Reply, getSettings } from '../models.js';
import { NAME_MAX, cleanName, firstName, listInWords, nameKey, resembles } from '../lib/names.js';
import { formatPin, makePin } from '../lib/pins.js';
import { daysBetween, endOfDay, today } from '../lib/time.js';

/* A request the service turns down, with words an admin can act on. */
export class Refusal extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const DEFAULT_MESSAGE =
  'Dear [first names], we would love you to join us. Open your invitation at [link] and enter your PIN: [PIN]';

export function isId(value) {
  return typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
}

export function log(entry) {
  return Activity.create({ at: new Date(), ...entry });
}

/* ---------- what follows from the data ---------- */

// Replies close at the end of the deadline day, or when an Owner switches them off.
export function repliesState(settings, config, now = new Date()) {
  const deadline = settings.deadline || null;
  const switchedOn = settings.repliesOpen !== false;
  const passed = deadline ? now >= endOfDay(deadline, config.timezone) : false;
  return {
    deadline,
    switchedOn,
    open: switchedOn && !passed,
    daysLeft: deadline ? daysBetween(today(config.timezone, now), deadline) : null,
  };
}

export function statusOf(family) {
  if (family.reply) return family.reply.count > 0 ? 'attending' : 'not_coming';
  return family.pinFirstUsedAt ? 'opened' : 'not_opened';
}

// Names typed in the reply that do not look like anybody on the family's list.
export function unfamiliarNames(family) {
  if (!family.reply) return [];
  return family.reply.names.filter((typed) => !family.people.some((person) => resembles(typed, person.name)));
}

export function attentionOf(family, state) {
  const flags = [];
  if (!family.sentAt) flags.push('not_sent');
  if (!family.reply && state.daysLeft !== null && state.daysLeft <= 7) flags.push('no_reply');
  if (family.locked) flags.push('locked');
  if (family.needsReply && !family.reply) flags.push('seats_changed');
  if (family.reply && !family.reply.reviewed && unfamiliarNames(family).length) flags.push('unfamiliar');
  return flags;
}

export function firstNamesOf(family) {
  return family.people.map((person) => firstName(person.name));
}

export function greetingOf(family) {
  const names = firstNamesOf(family);
  const joined = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
  return `Dear ${joined},`;
}

export function messageFor(family, settings, config) {
  const fill = { 'first names': listInWords(firstNamesOf(family)), pin: formatPin(family.pin), link: config.publicUrl };
  return (settings.messageTemplate || DEFAULT_MESSAGE).replace(/\[(first names|pin|link)\]/gi, (_, key) => fill[key.toLowerCase()]);
}

// Everything is counted in seats. Attending + not coming + awaiting always equals seats reserved.
export function countSeats(families) {
  const totals = { families: families.length, seats: 0, attending: 0, notComing: 0, awaiting: 0, awaitingFamilies: 0, repliedFamilies: 0 };
  for (const family of families) {
    totals.seats += family.seats;
    if (family.reply) {
      const coming = Math.min(family.reply.count, family.seats);
      totals.attending += coming;
      totals.notComing += family.seats - coming;
      totals.repliedFamilies += 1;
    } else {
      totals.awaiting += family.seats;
      totals.awaitingFamilies += 1;
    }
  }
  return totals;
}

export function familyJson(family, { settings, config, state }) {
  const reply = family.reply
    ? {
        count: family.reply.count,
        names: family.reply.names,
        at: family.reply.at,
        source: family.reply.source,
        by: family.reply.by,
        reviewed: Boolean(family.reply.reviewed),
        unfamiliar: unfamiliarNames(family),
      }
    : null;
  return {
    id: String(family._id),
    name: family.name,
    people: family.people.map((person) => person.name),
    seats: family.seats,
    note: family.note || '',
    pin: family.pin,
    sentAt: family.sentAt,
    pinFirstUsedAt: family.pinFirstUsedAt,
    pinLastUsedAt: family.pinLastUsedAt,
    locked: Boolean(family.locked),
    needsReply: Boolean(family.needsReply && !family.reply),
    reply,
    status: statusOf(family),
    attention: attentionOf(family, state),
    greeting: greetingOf(family),
    message: messageFor(family, settings, config),
    lastActivityAt: family.lastActivityAt,
    removedAt: family.removedAt,
    removedBy: family.removedBy,
  };
}

export async function environment(ctx) {
  const settings = await getSettings();
  return { settings, config: ctx.config, state: repliesState(settings, ctx.config, ctx.now()) };
}

/* ---------- checks on every save ---------- */

function readFamilyInput(input) {
  if (!input || typeof input !== 'object') throw new Refusal(400, 'invalid', 'Nothing was sent to save.');
  const name = cleanName(input.name);
  if (!name) throw new Refusal(422, 'name_required', 'Enter a family name.');
  if (name.length > 80) throw new Refusal(422, 'name_long', 'The family name is too long. Keep it under 80 characters.');

  if (!Array.isArray(input.people)) throw new Refusal(422, 'names_required', 'A family cannot be saved with no names. Add at least one person.');
  const people = input.people.map(cleanName).filter(Boolean).map((person) => ({ name: person, key: nameKey(person) }));
  if (!people.length) throw new Refusal(422, 'names_required', 'A family cannot be saved with no names. Add at least one person.');
  if (people.length > 50) throw new Refusal(422, 'names_many', 'That is more than 50 names for one family.');
  for (const person of people) {
    if (person.name.length > NAME_MAX || !person.key) {
      throw new Refusal(422, 'name_invalid', `“${person.name.slice(0, 40)}” is not a name that can be saved.`);
    }
  }
  const seen = new Set();
  for (const person of people) {
    if (seen.has(person.key)) throw new Refusal(422, 'duplicate_person', `${person.name} is listed twice in this family.`, { person: person.name });
    seen.add(person.key);
  }

  const seats = typeof input.seats === 'string' && /^\d+$/.test(input.seats.trim()) ? Number(input.seats) : input.seats;
  if (!Number.isInteger(seats) || seats < 1) throw new Refusal(422, 'seats_invalid', 'Seats must be a whole number, at least 1.');
  if (seats > 50) throw new Refusal(422, 'seats_invalid', 'That is more than 50 seats for one family.');

  const note = input.note == null ? '' : cleanName(String(input.note));
  if (note.length > 120) throw new Refusal(422, 'note_long', 'The personal line can be up to 120 characters.');

  return { name, people, seats, note };
}

// The same person cannot be on the list twice. Says which family they are already in.
async function refuseDuplicates(people, exceptId = null) {
  const filter = { removedAt: null, 'people.key': { $in: people.map((person) => person.key) } };
  if (exceptId) filter._id = { $ne: exceptId };
  const other = await Family.findOne(filter).lean();
  if (!other) return;
  const keys = new Set(other.people.map((person) => person.key));
  const person = people.find((p) => keys.has(p.key));
  throw new Refusal(409, 'duplicate_person', `${person.name} is already listed in the ${other.name} family.`, {
    person: person.name,
    family: { id: String(other._id), name: other.name },
  });
}

async function saveWithNewPin(ctx, build) {
  for (let attempt = 0; ; attempt++) {
    const taken = await Family.distinct('pin');
    try {
      return await build(makePin(taken, ctx.config.weddingDate));
    } catch (err) {
      if (err?.code !== 11000 || attempt >= 4) throw err; // another save took the same PIN a moment ago: make another
    }
  }
}

async function activeFamily(id) {
  if (!isId(id)) throw new Refusal(404, 'not_found', 'That family is not on the list.');
  const family = await Family.findOne({ _id: id, removedAt: null });
  if (!family) throw new Refusal(404, 'not_found', 'That family is not on the list. It may have been removed.');
  return family;
}

/* ---------- adding, editing, removing ---------- */

export async function createFamily(ctx, input, admin, { checked = false, how = '' } = {}) {
  const data = readFamilyInput(input);
  if (!checked) await refuseDuplicates(data.people);
  const now = ctx.now();
  const family = await saveWithNewPin(ctx, (pin) => Family.create({ ...data, pin, lastActivityAt: now }));
  await log({
    at: now,
    who: admin.name,
    type: 'family_added',
    text: `Family added with ${family.seats} ${family.seats === 1 ? 'seat' : 'seats'}${how}`,
    family: family._id,
    familyName: family.name,
  });
  return family;
}

function describeEdit(before, after) {
  const changes = [];
  if (before.name !== after.name) changes.push(`Family name changed from ${before.name} to ${after.name}`);
  const oldNames = before.people.map((p) => p.name);
  const newNames = after.people.map((p) => p.name);
  const gone = oldNames.filter((n) => !newNames.includes(n));
  const added = newNames.filter((n) => !oldNames.includes(n));
  if (gone.length === 1 && added.length === 1) changes.push(`Name corrected: ${gone[0]} to ${added[0]}`);
  else {
    if (added.length) changes.push(`${added.length === 1 ? 'Name' : 'Names'} added: ${added.join(', ')}`);
    if (gone.length) changes.push(`${gone.length === 1 ? 'Name' : 'Names'} removed: ${gone.join(', ')}`);
  }
  if (!gone.length && !added.length && oldNames.join('|') !== newNames.join('|')) changes.push('Order of names changed');
  if (before.seats !== after.seats) changes.push(`Seats changed from ${before.seats} to ${after.seats}`);
  if ((before.note || '') !== after.note) changes.push(after.note ? 'Personal line changed' : 'Personal line removed');
  return changes;
}

export async function updateFamily(ctx, id, input, admin) {
  const family = await activeFamily(id);
  const data = readFamilyInput(input);
  await refuseDuplicates(data.people, family._id);

  const before = { name: family.name, people: family.people.map((p) => ({ name: p.name })), seats: family.seats, note: family.note };
  const changes = describeEdit(before, data);
  if (!changes.length) return family;

  // Lowering seats below what they confirmed: warn first, then clear the reply so they answer again.
  const confirmed = family.reply ? family.reply.count : 0;
  const clearsReply = Boolean(family.reply) && data.seats < confirmed;
  if (clearsReply && input.confirmLowerSeats !== true) {
    throw new Refusal(
      409,
      'seats_below_reply',
      `The ${family.name} family replied that ${confirmed} will attend. Lowering their seats to ${data.seats} clears that reply, and they will need to answer again.`,
      { confirmed, seats: data.seats }
    );
  }

  const now = ctx.now();
  family.set({ ...data, lastActivityAt: now });
  if (clearsReply) {
    family.reply = null;
    family.needsReply = true;
    changes.push(`Reply of ${confirmed} attending cleared, because seats are now fewer`);
  }
  await family.save();
  await log({ at: now, who: admin.name, type: 'family_edited', text: changes.join('. '), family: family._id, familyName: family.name });
  return family;
}

export async function removeFamily(ctx, id, admin) {
  const family = await activeFamily(id);
  const now = ctx.now();
  family.set({ removedAt: now, removedBy: admin.name });
  await family.save();
  await log({ at: now, who: admin.name, type: 'family_removed', text: 'Family removed from the list', family: family._id, familyName: family.name });
  return family;
}

export async function restoreFamily(ctx, id, admin) {
  if (!isId(id)) throw new Refusal(404, 'not_found', 'That family is not in the Removed list.');
  const family = await Family.findOne({ _id: id, removedAt: { $ne: null } });
  if (!family) throw new Refusal(404, 'not_found', 'That family is not in the Removed list.');
  await refuseDuplicates(family.people, family._id);
  const now = ctx.now();
  family.set({ removedAt: null, removedBy: null, lastActivityAt: now });
  await family.save();
  await log({ at: now, who: admin.name, type: 'family_restored', text: 'Family restored, with its PIN and reply', family: family._id, familyName: family.name });
  return family;
}

export async function listRemoved(ctx) {
  const families = await Family.find({ removedAt: { $ne: null } }).sort({ removedAt: -1 }).lean();
  const now = ctx.now();
  return families.map((family) => ({
    id: String(family._id),
    name: family.name,
    seats: family.seats,
    removedAt: family.removedAt,
    removedBy: family.removedBy,
    daysLeft: Math.max(0, ctx.config.removedDays - Math.floor((now - family.removedAt) / 86_400_000)),
  }));
}

/* ---------- PIN tools ---------- */

export async function markSent(ctx, id, sent, admin) {
  const family = await activeFamily(id);
  const now = ctx.now();
  family.set({ sentAt: sent ? now : null, lastActivityAt: now });
  await family.save();
  await log({
    at: now,
    who: admin.name,
    type: 'marked_sent',
    text: sent ? 'Invitation marked as sent' : 'Invitation marked as not sent',
    family: family._id,
    familyName: family.name,
  });
  return family;
}

// A new PIN. The old one stops at once; the reply is kept.
export async function replacePin(ctx, id, admin) {
  const family = await activeFamily(id);
  const now = ctx.now();
  await saveWithNewPin(ctx, (pin) => {
    family.set({ pin, locked: false, lockedAt: null, unlockedAt: now, lastActivityAt: now });
    return family.save();
  });
  await log({ at: now, who: admin.name, type: 'pin_replaced', text: 'PIN replaced. The old PIN no longer works', family: family._id, familyName: family.name });
  return family;
}

export async function unlockPin(ctx, id, admin) {
  const family = await activeFamily(id);
  if (!family.locked) return family;
  const now = ctx.now();
  family.set({ locked: false, lockedAt: null, unlockedAt: now, lastActivityAt: now });
  await family.save();
  await log({ at: now, who: admin.name, type: 'pin_unlocked', text: 'PIN unlocked', family: family._id, familyName: family.name });
  return family;
}

/* ---------- reading ---------- */

export async function getFamily(ctx, id) {
  const family = await activeFamily(id);
  const [env, history] = await Promise.all([
    environment(ctx),
    Activity.find({ family: family._id }).sort({ at: -1, _id: -1 }).limit(200).lean(),
  ]);
  return {
    family: familyJson(family, env),
    history: history.map((entry) => ({ at: entry.at, who: entry.who, text: entry.text, type: entry.type })),
  };
}

const REPLY_FILTERS = {
  attending: (f) => statusOf(f) === 'attending',
  not_coming: (f) => statusOf(f) === 'not_coming',
  declined: (f) => Boolean(f.reply) && f.reply.count < f.seats,
  replied: (f) => Boolean(f.reply),
  awaiting: (f) => !f.reply,
  opened: (f) => statusOf(f) === 'opened',
  not_opened: (f) => statusOf(f) === 'not_opened',
};

const SORTS = {
  activity: (a, b) => new Date(b.lastActivityAt) - new Date(a.lastActivityAt),
  name: (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  seats: (a, b) => b.seats - a.seats || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
};

function one(value) {
  return typeof value === 'string' ? value : '';
}

export async function listFamilies(ctx, query) {
  const env = await environment(ctx);
  const all = await Family.find({ removedAt: null }).lean();
  let rows = all;

  const search = one(query.q).trim();
  if (search) {
    const key = nameKey(search);
    const digits = /^[\d\s]+$/.test(search) ? search.replace(/\s/g, '') : '';
    rows = rows.filter(
      (f) =>
        (digits && f.pin.includes(digits)) ||
        (key && (nameKey(f.name).includes(key) || f.people.some((person) => person.key.includes(key))))
    );
  }
  const byReply = REPLY_FILTERS[one(query.reply)];
  if (byReply) rows = rows.filter(byReply);
  if (query.invitation === 'sent') rows = rows.filter((f) => f.sentAt);
  if (query.invitation === 'not_sent') rows = rows.filter((f) => !f.sentAt);
  const attention = one(query.attention);
  if (attention === 'any') rows = rows.filter((f) => attentionOf(f, env.state).length);
  else if (attention) rows = rows.filter((f) => attentionOf(f, env.state).includes(attention));

  const sort = one(query.sort);
  rows = [...rows].sort(SORTS[sort] || SORTS.activity);

  const size = 25;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(pages, Math.max(1, parseInt(one(query.page), 10) || 1));
  const slice = rows.slice((page - 1) * size, page * size);

  return {
    families: slice.map((family) => familyJson(family, env)),
    page,
    pages,
    from: rows.length ? (page - 1) * size + 1 : 0,
    to: (page - 1) * size + slice.length,
    listed: { families: rows.length, seats: rows.reduce((sum, f) => sum + f.seats, 0) },
    total: { families: all.length, seats: all.reduce((sum, f) => sum + f.seats, 0) },
  };
}

export async function dashboard(ctx) {
  const env = await environment(ctx);
  const families = await Family.find({ removedAt: null }).lean();
  const totals = countSeats(families);

  const latest = families
    .filter((f) => f.reply)
    .sort((a, b) => new Date(b.reply.at) - new Date(a.reply.at))
    .slice(0, 10)
    .map((f) => ({ id: String(f._id), name: f.name, count: f.reply.count, seats: f.seats, names: f.reply.names, at: f.reply.at }));

  const attention = [];
  const flagged = (flag) => families.filter((f) => attentionOf(f, env.state).includes(flag));
  const brief = (f) => ({ id: String(f._id), name: f.name });
  const notSent = flagged('not_sent');
  if (notSent.length) attention.push({ type: 'not_sent', families: notSent.length });
  const noReply = flagged('no_reply');
  if (noReply.length) attention.push({ type: 'no_reply', families: noReply.length, daysLeft: env.state.daysLeft });
  for (const f of flagged('locked')) attention.push({ type: 'locked', family: brief(f) });
  for (const f of flagged('seats_changed')) attention.push({ type: 'seats_changed', family: brief(f) });
  for (const f of flagged('unfamiliar')) attention.push({ type: 'unfamiliar', family: brief(f), names: unfamiliarNames(f) });

  return {
    at: ctx.now(),
    ...totals,
    deadline: env.state.deadline,
    daysLeft: env.state.daysLeft,
    repliesOpen: env.state.open,
    switchedOn: env.state.switchedOn,
    latest,
    attention,
  };
}

// Families taken off the list 30 days ago are deleted for good, with their replies.
export async function purgeRemoved(ctx) {
  const cutoff = new Date(ctx.now().getTime() - ctx.config.removedDays * 86_400_000);
  const old = await Family.find({ removedAt: { $ne: null, $lt: cutoff } }).lean();
  for (const family of old) {
    await Reply.deleteMany({ family: family._id });
    await Family.deleteOne({ _id: family._id });
    await log({ at: ctx.now(), who: 'System', type: 'family_deleted', text: `Deleted for good, ${ctx.config.removedDays} days after it was removed`, familyName: family.name });
  }
  return old.length;
}
