import { createHmac } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Admin, Family, PinDevice, PinTry, Settings } from '../models.js';
import { isNear } from '../lib/pins.js';
import { log } from './guestlist.js';

// A device is known only by a scrambled mark of its address, which cannot be turned back into the address.
export function deviceMark(secret, ip) {
  return createHmac('sha256', secret).update(String(ip || 'unknown')).digest('base64url').slice(0, 32);
}

function secondsLeft(until, now) {
  return Math.max(1, Math.ceil((until - now) / 1000));
}

// Take one try from this device's allowance before looking at the PIN,
// so a burst of requests sent at the same moment cannot get more tries than the limit.
async function takeTry(device, now) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await PinDevice.findOneAndUpdate(
        { _id: device, $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] },
        { $inc: { misses: 1 }, $set: { expiresAt: new Date(now.getTime() + 60 * 60_000) } },
        { upsert: true, returnDocument: 'after' }
      ).lean();
    } catch (err) {
      if (err?.code !== 11000) throw err;
      // The device is already known and did not match the filter: it is waiting, or it was created a moment ago.
      const known = await PinDevice.findById(device).lean();
      if (known?.lockedUntil && known.lockedUntil > now) return { waiting: known.lockedUntil };
    }
  }
  return { waiting: new Date(now.getTime() + 1000) };
}

function makeWait(ctx, device, now) {
  const until = new Date(now.getTime() + ctx.config.limits.deviceWaitMs);
  return PinDevice.updateOne({ _id: device }, { $set: { lockedUntil: until, misses: 0 } }).then(() => until);
}

// The slow lane: checks pass one at a time with a pause between them, and only so many may wait their turn.
let lane = Promise.resolve();
let queued = 0;
async function slowLane(limits) {
  if (queued >= limits.globalQueue) return false;
  queued++;
  const turn = lane.then(() => sleep(limits.globalDelayMs));
  lane = turn;
  try {
    await turn;
  } finally {
    queued--;
  }
  return true;
}

// Many wrong tries from everywhere at once: every check goes through the slow lane, and the Owners are told,
// at most once an hour. This holds even if somebody disguises where their tries come from.
// Returns false when the lane is full and this check must be turned away.
async function slowDownIfGuessing(ctx, now) {
  const { limits } = ctx.config;
  const wrong = await PinTry.countDocuments({ ok: false, at: { $gte: new Date(now.getTime() - limits.globalWindowMs) } });
  if (wrong < limits.globalTries) return true;
  const hourAgo = new Date(now.getTime() - 60 * 60_000);
  const first = await Settings.findOneAndUpdate(
    { _id: 'wedding', $or: [{ lastAlertAt: null }, { lastAlertAt: { $lt: hourAgo } }] },
    { $set: { lastAlertAt: now } }
  ).lean();
  if (first) {
    const owners = await Admin.find({ role: 'owner' }).lean();
    ctx.mailer
      .send({
        to: owners.map((owner) => owner.email),
        subject: 'Lea & Van: many wrong PINs are being tried',
        text:
          `${wrong} wrong PINs were entered on the invitation in the last ${Math.round(limits.globalWindowMs / 60_000)} minutes.\n\n` +
          'Every PIN check is being slowed down while this continues. No invitation has been opened by a wrong PIN. ' +
          `You do not need to do anything, but you can see locked PINs at ${ctx.config.publicUrl}/admin.`,
      })
      .catch((err) => console.error('[mail] alert not sent:', err.message));
  }
  return slowLane(limits);
}

// A wrong PIN that is one slip away from a family's PIN counts as a try against that family.
// Fifteen of those in an hour lock the PIN until an admin unlocks it.
async function countAgainstFamily(ctx, family, now) {
  const { limits } = ctx.config;
  // Tries made before an admin unlocked the PIN no longer count against it.
  let since = new Date(now.getTime() - limits.familyWindowMs);
  if (family.unlockedAt && family.unlockedAt > since) since = family.unlockedAt;
  const tries = await PinTry.countDocuments({ near: family._id, ok: false, at: { $gt: since } });
  if (tries < limits.familyTries) return;
  const locked = await Family.updateOne({ _id: family._id, locked: { $ne: true } }, { $set: { locked: true, lockedAt: now, lastActivityAt: now } });
  if (locked.modifiedCount) {
    await log({ at: now, who: 'System', type: 'pin_locked', text: `PIN locked: ${tries} wrong tries in an hour`, family: family._id, familyName: family.name });
  }
}

/*
 * Check the six digits a guest typed.
 *   { status: 'ok', family }   the PIN belongs to this family
 *   { status: 'no_match' }     it belongs to nobody (or to a removed family)
 *   { status: 'wait', retryAfter }  this device made five wrong tries and waits a minute
 *   { status: 'locked' }       the PIN is right, but locked until an admin unlocks it
 */
export async function checkPin(ctx, pin, ip) {
  const { limits } = ctx.config;
  const now = ctx.now();
  const device = deviceMark(ctx.config.secret, ip);

  const slot = await takeTry(device, now);
  if (slot.waiting) return { status: 'wait', retryAfter: secondsLeft(slot.waiting, now) };
  if (slot.misses > limits.deviceTries) {
    const until = await makeWait(ctx, device, now);
    return { status: 'wait', retryAfter: secondsLeft(until, now) };
  }

  if (!(await slowDownIfGuessing(ctx, now))) return { status: 'wait', retryAfter: 60 };

  const family = await Family.findOne({ pin, removedAt: null });
  if (!family) {
    const others = await Family.find({ removedAt: null }, { pin: 1, name: 1, unlockedAt: 1 }).lean();
    const near = others.find((other) => isNear(pin, other.pin)) || null;
    await PinTry.create({ at: now, device, ok: false, near: near ? near._id : null });
    if (near) await countAgainstFamily(ctx, near, now);
    if (slot.misses >= limits.deviceTries) {
      const until = await makeWait(ctx, device, now);
      return { status: 'wait', retryAfter: secondsLeft(until, now) };
    }
    return { status: 'no_match' };
  }

  await PinDevice.updateOne({ _id: device }, { $set: { misses: 0 } });
  if (family.locked) {
    await PinTry.create({ at: now, device, ok: false, family: family._id });
    return { status: 'locked' };
  }

  await PinTry.create({ at: now, device, ok: true, family: family._id });
  const first = await Family.updateOne({ _id: family._id, pinFirstUsedAt: null }, { $set: { pinFirstUsedAt: now } });
  await Family.updateOne({ _id: family._id }, { $set: { pinLastUsedAt: now, lastActivityAt: now } });
  if (first.modifiedCount) {
    family.pinFirstUsedAt = now;
    await log({ at: now, who: 'Guest', type: 'pin_first_used', text: 'PIN used for the first time', family: family._id, familyName: family.name });
  }
  family.pinLastUsedAt = now;
  return { status: 'ok', family };
}
