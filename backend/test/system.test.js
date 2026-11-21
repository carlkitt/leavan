import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.js';
import { Activity, Admin, Backup, Family, PinTry, Reply, Session } from '../server/models.js';
import { isGuessable, isNear } from '../server/lib/pins.js';
import { readBackup, restoreBackup, runEvening, writeBackup } from '../server/services/jobs.js';
import { toCsv } from '../server/services/lists.js';
import { startSystem } from './helpers.js';

const MINUTE = 60_000;
const DAY = 86_400_000;

describe('the whole system, with a made-up guest list', () => {
  let sys;
  let lea; // an Owner
  let bea; // a Helper
  let guest;
  const ids = {};
  const pins = {};

  // Attending + not coming + awaiting must equal seats reserved after every kind of change.
  async function counts() {
    const { data } = await lea.get('/api/admin/dashboard');
    assert.equal(data.attending + data.notComing + data.awaiting, data.seats, 'the three counts must add up to seats reserved');
    return data;
  }
  const family = async (id) => {
    const res = await lea.get(`/api/admin/families/${id}`);
    assert.equal(res.status, 200, `opening family ${id} answered ${res.status}: ${res.text}`);
    return res.data;
  };
  const attention = async () => (await counts()).attention.map((item) => item.type);
  // Moving the clock a long way signs everybody out, as it should. This signs the two admins back in.
  async function later(move) {
    move();
    await lea.signIn('lea@example.com');
    await bea.signIn('bea@example.com');
  }

  before(async () => {
    sys = await startSystem();
    await Admin.create({ email: 'lea@example.com', name: 'Lea', role: 'owner', notify: 'every' });
    await Admin.create({ email: 'van@example.com', name: 'Van', role: 'owner', notify: 'daily' });
    await Admin.create({ email: 'bea@example.com', name: 'Bea', role: 'helper' });
    lea = sys.client('10.1.0.1');
    bea = sys.client('10.1.0.2');
    guest = sys.client('10.2.0.1');
  });

  after(async () => {
    await sys.stop();
  });

  /* ---------- sign-in ---------- */

  it('refuses the dashboard without sign-in, and refuses an account that is not approved', async () => {
    assert.equal((await lea.get('/api/admin/dashboard')).status, 401);
    assert.equal((await lea.get('/api/admin/lists/full?format=csv')).status, 401);

    const stranger = await sys.client().signIn('stranger@example.com');
    assert.equal(stranger.status, 403);
    assert.equal(stranger.data.message, 'This account does not have access.');
    assert.equal((await sys.client().signIn({ $ne: '' })).status, 403);

    assert.equal((await lea.signIn('LEA@example.com')).data.admin.role, 'owner');
    assert.equal((await bea.signIn('bea@example.com')).data.admin.role, 'helper');
    assert.equal((await lea.get('/api/admin/session')).data.admin.name, 'Lea');
  });

  it('only accepts changes that come from the dashboard page itself', async () => {
    const res = await lea.post('/api/admin/families', { name: 'X', people: ['A B'], seats: 1 }, { 'X-LV-Admin': '' });
    assert.equal(res.status, 403);
    assert.equal(await Family.countDocuments(), 0);
  });

  it('signs in with Google only for approved accounts', async () => {
    sys.ctx.google = {
      signInUrl: async (state) => `https://accounts.example/o/oauth2?state=${state}`,
      profile: async (code) => ({ email: code, verified: code !== 'unverified@example.com', name: 'From Google' }),
    };
    const goodState = async (browser) => new URL((await browser.get('/api/admin/auth/google')).headers.get('location')).searchParams.get('state');

    const van = sys.client('10.1.0.3');
    let state = await goodState(van);
    let back = await van.get(`/api/admin/auth/google/callback?code=van@example.com&state=${state}`);
    assert.equal(back.headers.get('location'), '/admin');
    assert.equal((await van.get('/api/admin/session')).data.admin.email, 'van@example.com');

    const stranger = sys.client('10.1.0.4');
    state = await goodState(stranger);
    back = await stranger.get(`/api/admin/auth/google/callback?code=stranger@example.com&state=${state}`);
    assert.equal(back.headers.get('location'), '/admin?signin=denied');
    assert.equal((await stranger.get('/api/admin/session')).status, 401);

    // a sign-in that did not start in this browser is refused, even for an approved account
    const forged = sys.client('10.1.0.5');
    back = await forged.get('/api/admin/auth/google/callback?code=lea@example.com&state=made-up');
    assert.equal(back.headers.get('location'), '/admin?signin=failed');
    assert.equal((await forged.get('/api/admin/session')).status, 401);
    sys.ctx.google = null;
  });

  /* ---------- the guest list ---------- */

  it('adds families, each with its own PIN made automatically', async () => {
    const added = [
      await lea.post('/api/admin/families', { name: 'Reyes', people: ['Maria Reyes', 'Jose Reyes'], seats: 2 }),
      await bea.post('/api/admin/families', { name: 'Tan', people: ['Daniel Tan', 'Grace Tan', 'Lola Nena'], seats: 3, note: 'Thank you for travelling so far to be with us.' }),
      await lea.post('/api/admin/families', { name: 'Cruz', people: ['Paolo Cruz'], seats: 1 }),
      await lea.post('/api/admin/families', { name: 'Santos', people: ['Ana Santos', 'Luis Santos'], seats: 2 }),
    ];
    for (const res of added) {
      assert.equal(res.status, 201);
      const f = res.data.family;
      ids[f.name] = f.id;
      pins[f.name] = f.pin;
      assert.match(f.pin, /^[1-9]\d{5}$/);
      assert.equal(isGuessable(f.pin, '2037-02-14'), false);
      assert.equal(f.status, 'not_opened');
    }
    const all = Object.values(pins);
    assert.equal(new Set(all).size, 4);
    for (const a of all) for (const b of all) assert.equal(isNear(a, b), false);
    assert.equal(added[0].data.family.greeting, 'Dear Maria & Jose,');
    assert.equal(added[1].data.family.greeting, 'Dear Daniel, Grace & Lola,');

    const d = await counts();
    assert.deepEqual([d.seats, d.families, d.attending, d.notComing, d.awaiting], [8, 4, 0, 0, 8]);
    assert.equal((await family(ids.Tan)).history[0].who, 'Bea');
  });

  it('checks every save: no names, no seats, and nobody listed twice', async () => {
    const save = (body) => lea.post('/api/admin/families', body);
    assert.equal((await save({ name: 'Empty', people: [], seats: 1 })).data.error, 'names_required');
    assert.equal((await save({ name: 'Empty', people: ['  '], seats: 1 })).data.error, 'names_required');
    assert.equal((await save({ name: 'Zero', people: ['Zed Zero'], seats: 0 })).data.error, 'seats_invalid');
    assert.equal((await save({ name: '', people: ['Zed Zero'], seats: 1 })).data.error, 'name_required');
    assert.equal((await save({ name: 'Long', people: ['Zed Zero'], seats: 1, note: 'x'.repeat(121) })).data.error, 'note_long');
    assert.equal((await save({ name: 'Twice', people: ['Zed Zero', 'zed  ZERO'], seats: 2 })).data.error, 'duplicate_person');

    const again = await save({ name: 'Other Reyes', people: ['maria reyes'], seats: 1 });
    assert.equal(again.status, 409);
    assert.equal(again.data.message, 'maria reyes is already listed in the Reyes family.');
    assert.equal(again.data.family.id, ids.Reyes);
    assert.equal(await Family.countDocuments(), 4);
  });

  it('builds the invitation message from the wording in Settings', async () => {
    const { family: reyes } = await family(ids.Reyes);
    const spaced = `${pins.Reyes.slice(0, 3)} ${pins.Reyes.slice(3)}`;
    assert.equal(reyes.message, `Dear Maria and Jose, we would love you to join us. Open your invitation at https://leaandvan.example and enter your PIN: ${spaced}`);
  });

  /* ---------- the invitation: PIN and reply ---------- */

  it('opens one family’s card for the right PIN, and nothing else', async () => {
    const short = await guest.open('20481');
    assert.equal(short.status, 400);
    assert.equal(short.data.status, 'invalid');
    assert.equal((await guest.open({ $ne: null })).status, 400); // a PIN is six digits, never a query
    assert.equal(await PinTry.countDocuments(), 0);

    const res = await guest.open(`${pins.Tan.slice(0, 3)} ${pins.Tan.slice(3)}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.card, {
      firstNames: ['Daniel', 'Grace', 'Lola'],
      seats: 3,
      note: 'Thank you for travelling so far to be with us.',
      reply: null,
      repliesOpen: true,
    });
    // nothing about the list leaves the server: no PIN, no surname, no other family
    assert.ok(!res.text.includes('Tan') && !res.text.includes(pins.Tan) && !res.text.includes('Reyes'));

    const { family: tan, history } = await family(ids.Tan);
    assert.equal(tan.status, 'opened');
    assert.equal(history[0].text, 'PIN used for the first time');
    assert.equal(history[0].who, 'Guest');
  });

  it('says only “no match” for a wrong PIN, with the contact person to message', async () => {
    await lea.put('/api/admin/settings', { deadline: '2036-12-08', repliesOpen: true, contactName: 'Tita Bing', contactNumber: '0917 555 0100', messageTemplate: '' });
    const wrong = await guest.open('999000');
    assert.equal(wrong.status, 404);
    assert.deepEqual(wrong.data, { status: 'no_match', contact: { name: 'Tita Bing', number: '0917 555 0100' } });
  });

  it('saves a reply: how many, then the full name of each', async () => {
    assert.equal((await guest.reply(pins.Tan, 4, ['A B', 'C D', 'E F', 'G H'])).data.status, 'too_many');
    assert.equal((await guest.reply(pins.Tan, 2, ['Daniel Tan'])).data.status, 'name_missing');
    assert.equal((await guest.reply(pins.Tan, 2, ['Daniel Tan', 'Grace'])).data.status, 'name_missing');
    assert.equal((await guest.reply(pins.Tan, 2.5, [])).data.status, 'invalid');
    assert.equal((await guest.reply(pins.Tan, -1, [])).data.status, 'invalid');
    assert.equal(await Reply.countDocuments(), 0);

    const ok = await guest.reply(pins.Tan, 3, ['Daniel Tan', '  Grace   Tan ', 'Lola Nena']);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.data.card.reply, { count: 3, names: ['Daniel Tan', 'Grace Tan', 'Lola Nena'] });

    let d = await counts();
    assert.deepEqual([d.attending, d.notComing, d.awaiting, d.repliedFamilies], [3, 0, 5, 1]);
    assert.equal(d.daysLeft, 18);
    assert.equal(d.latest[0].name, 'Tan');

    // changing their mind: the latest reply counts, the earlier one stays in the history
    sys.advance(MINUTE);
    await guest.reply(pins.Tan, 2, ['Daniel Tan', 'Grace Tan']);
    d = await counts();
    assert.deepEqual([d.attending, d.notComing, d.awaiting], [2, 1, 5]);
    assert.equal(await Reply.countDocuments({ family: ids.Tan }), 2);
    const { family: tan, history } = await family(ids.Tan);
    assert.equal(tan.status, 'attending');
    assert.equal(tan.reply.source, 'invitation');
    assert.equal(history[0].text, 'Replied: 2 attending, changed from 3 attending');
    assert.equal(history[0].who, 'From the invitation');

    // a returning guest finds the card already open with their reply
    assert.deepEqual((await guest.open(pins.Tan)).data.card.reply, { count: 2, names: ['Daniel Tan', 'Grace Tan'] });
  });

  it('takes a reply for one seat, and a reply that nobody can come', async () => {
    assert.equal((await guest.reply(pins.Cruz, 1, ['Paolo Cruz'])).data.card.reply.count, 1);
    const none = await guest.reply(pins.Santos, 0, []);
    assert.deepEqual(none.data.card.reply, { count: 0, names: [] });
    assert.equal((await family(ids.Santos)).family.status, 'not_coming');
    const d = await counts();
    assert.deepEqual([d.attending, d.notComing, d.awaiting, d.repliedFamilies], [3, 3, 2, 3]);
  });

  it('emails the Owner who asked to hear about every reply', async () => {
    // The notice is sent after the guest has their answer, so it can arrive a moment later.
    const arrived = async (subject) => {
      for (let waited = 0; waited < 5000; waited += 25) {
        const found = sys.mails.find((m) => m.subject === subject);
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return null;
    };
    const mail = await arrived('Tan replied: 3 of 3 attending');
    assert.ok(mail, 'a notice for the first Tan reply');
    assert.deepEqual(mail.to, ['lea@example.com']);
    assert.ok(await arrived('Santos replied: not coming'));
  });

  /* ---------- limits on wrong PINs ---------- */

  it('makes a device wait a minute after five wrong tries, and reloading does not reset it', async () => {
    const phone = sys.client('10.3.0.1');
    for (let i = 0; i < 4; i++) assert.equal((await phone.open(`90000${i}`)).data.status, 'no_match');
    const fifth = await phone.open('900004');
    assert.equal(fifth.status, 429);
    assert.equal(fifth.data.status, 'wait');
    assert.equal(fifth.headers.get('retry-after'), '60');

    // a fresh page from the same device is still waiting, even with the right PIN
    assert.equal((await sys.client('10.3.0.1').open(pins.Reyes)).data.status, 'wait');
    // another device is not affected
    assert.equal((await sys.client('10.3.0.2').open(pins.Reyes)).data.status, 'ok');

    sys.advance(59_000);
    assert.equal((await phone.open(pins.Reyes)).data.status, 'wait');
    sys.advance(2_000);
    assert.equal((await phone.open(pins.Reyes)).data.status, 'ok');
  });

  it('does not let a burst of tries sent at once get past the limit', async () => {
    const burst = sys.client('10.3.0.9');
    const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => burst.open(String(800_000 + i * 37))));
    const looked = answers.filter((a) => a.data.status === 'no_match').length;
    assert.ok(looked <= 5, `${looked} tries were looked at; at most 5 may be`);
    assert.ok(answers.some((a) => a.data.status === 'wait'));
  });

  it('locks a PIN after fifteen wrong tries against it in an hour, until an admin unlocks it', async () => {
    const digit = pins.Reyes[5] === '9' ? '8' : '9';
    const nearly = pins.Reyes.slice(0, 5) + digit; // one slip away from the Reyes PIN
    for (let i = 0; i < 14; i++) await sys.client(`10.4.0.${i + 1}`).open(nearly);
    assert.equal((await family(ids.Reyes)).family.locked, false);
    await sys.client('10.4.0.15').open(nearly);

    const { family: reyes, history } = await family(ids.Reyes);
    assert.equal(reyes.locked, true);
    assert.equal(history[0].text, 'PIN locked: 15 wrong tries in an hour');
    assert.ok((await attention()).includes('locked'));

    const locked = await guest.open(pins.Reyes);
    assert.equal(locked.status, 423);
    assert.equal(locked.data.status, 'locked');
    assert.equal(locked.data.card, undefined);
    assert.equal((await guest.reply(pins.Reyes, 2, ['Maria Reyes', 'Jose Reyes'])).data.status, 'locked');

    // a Helper can unlock; the guest can try again straight away
    assert.equal((await bea.post(`/api/admin/families/${ids.Reyes}/pin/unlock`)).data.family.locked, false);
    assert.ok(!(await attention()).includes('locked'));
    assert.equal((await guest.open(pins.Reyes)).data.status, 'ok');
    // and one more slip does not lock it again at once
    await sys.client('10.4.0.16').open(nearly);
    assert.equal((await family(ids.Reyes)).family.locked, false);
  });

  it('slows every check and emails the Owners when wrong PINs come from everywhere', async () => {
    const before = sys.mails.length;
    sys.config.limits.globalTries = 10;
    await sys.client('10.5.0.1').open('700001');
    await sys.client('10.5.0.2').open('700002');
    sys.config.limits.globalTries = 100_000;
    const alerts = sys.mails.slice(before).filter((m) => m.subject === 'Lea & Van: many wrong PINs are being tried');
    assert.equal(alerts.length, 1, 'one alert, not one per try');
    assert.deepEqual(alerts[0].to.sort(), ['lea@example.com', 'van@example.com']);
  });

  /* ---------- PIN tools ---------- */

  it('replaces a PIN: the old one stops at once and the reply is kept', async () => {
    const old = pins.Tan;
    const res = await bea.post(`/api/admin/families/${ids.Tan}/pin/replace`);
    pins.Tan = res.data.family.pin;
    assert.notEqual(pins.Tan, old);
    assert.equal((await guest.open(old)).data.status, 'no_match');
    assert.deepEqual((await guest.open(pins.Tan)).data.card.reply, { count: 2, names: ['Daniel Tan', 'Grace Tan'] });
    assert.equal(res.data.history[0].text, 'PIN replaced. The old PIN no longer works');
  });

  it('records which invitations have gone out', async () => {
    assert.equal((await counts()).attention.find((a) => a.type === 'not_sent').families, 4);
    for (const id of Object.values(ids)) await bea.post(`/api/admin/families/${id}/sent`, { sent: true });
    assert.ok(!(await attention()).includes('not_sent'));
    const listed = (await lea.get('/api/admin/families?invitation=not_sent')).data;
    assert.equal(listed.listed.families, 0);
    assert.equal((await family(ids.Cruz)).history[0].text, 'Invitation marked as sent');
  });

  /* ---------- editing ---------- */

  it('keeps the reply when a name is corrected, and never changes the PIN', async () => {
    const res = await lea.patch(`/api/admin/families/${ids.Tan}`, { name: 'Tan', people: ['Daniel Tan', 'Grace Tan', 'Lola Nena Tan'], seats: 3, note: '' });
    assert.equal(res.data.family.pin, pins.Tan);
    assert.equal(res.data.family.reply.count, 2);
    assert.equal(res.data.history[0].text, 'Name corrected: Lola Nena to Lola Nena Tan. Personal line removed');
  });

  it('warns before lowering seats below a confirmed reply, then clears the reply', async () => {
    const lower = { name: 'Tan', people: ['Daniel Tan', 'Grace Tan', 'Lola Nena Tan'], seats: 1, note: '' };
    const warned = await lea.patch(`/api/admin/families/${ids.Tan}`, lower);
    assert.equal(warned.status, 409);
    assert.equal(warned.data.error, 'seats_below_reply');
    assert.equal((await family(ids.Tan)).family.seats, 3, 'nothing changes until it is confirmed');

    const done = await lea.patch(`/api/admin/families/${ids.Tan}`, { ...lower, confirmLowerSeats: true });
    assert.equal(done.data.family.seats, 1);
    assert.equal(done.data.family.reply, null);
    assert.equal(done.data.family.needsReply, true);
    assert.ok((await attention()).includes('seats_changed'));

    // the family answers again within the new seats, and the flag clears
    assert.equal((await guest.reply(pins.Tan, 2, ['Daniel Tan', 'Grace Tan'])).data.status, 'too_many');
    assert.equal((await guest.reply(pins.Tan, 1, ['Daniel Tan'])).data.status, 'ok');
    assert.ok(!(await attention()).includes('seats_changed'));
  });

  it('flags a name in a reply that is not on the family’s list, until an admin has looked', async () => {
    await guest.reply(pins.Reyes, 2, ['Maria Reyes', 'Carlo Mendoza']);
    const item = (await counts()).attention.find((a) => a.type === 'unfamiliar');
    assert.deepEqual(item.names, ['Carlo Mendoza']);
    assert.equal(item.family.name, 'Reyes');
    assert.equal((await lea.get('/api/admin/families?attention=unfamiliar')).data.listed.families, 1);

    await bea.post(`/api/admin/families/${ids.Reyes}/reply/reviewed`);
    assert.ok(!(await attention()).includes('unfamiliar'));
  });

  /* ---------- roles ---------- */

  it('lets a Helper do everything except remove families, open Settings and print the PIN list', async () => {
    assert.equal((await bea.del(`/api/admin/families/${ids.Cruz}`)).status, 403);
    assert.equal((await bea.get('/api/admin/settings')).status, 403);
    assert.equal((await bea.put('/api/admin/settings', { repliesOpen: false })).status, 403);
    assert.equal((await bea.get('/api/admin/admins')).status, 403);
    assert.equal((await bea.post('/api/admin/admins', { email: 'x@example.com', name: 'X', role: 'owner' })).status, 403);
    assert.equal((await bea.get('/api/admin/removed')).status, 403);
    assert.equal((await bea.get('/api/admin/lists/pins')).status, 403);
    assert.equal((await bea.get('/api/admin/lists/pins?format=csv')).status, 403);
    assert.equal((await family(ids.Cruz)).family.name, 'Cruz');

    assert.equal((await bea.get('/api/admin/dashboard')).status, 200);
    assert.equal((await bea.get('/api/admin/lists/attending')).status, 200);
    assert.equal((await bea.get('/api/admin/families')).data.families.length, 4);
  });

  /* ---------- replies entered by an admin, and clearing ---------- */

  it('records a reply given by phone under the admin’s name, and can clear a reply', async () => {
    const entered = await bea.post(`/api/admin/families/${ids.Santos}/reply`, { count: 2, names: ['Ana Santos', 'Luis Santos'] });
    assert.equal(entered.data.family.reply.source, 'admin');
    assert.equal(entered.data.family.reply.by, 'Bea');
    assert.equal(entered.data.history[0].text, 'Reply entered: 2 attending, changed from not coming');
    assert.equal(entered.data.history[0].who, 'Bea');
    assert.equal((await bea.post(`/api/admin/families/${ids.Santos}/reply`, { count: 3, names: ['A B', 'C D', 'E F'] })).data.error, 'too_many');

    const cleared = await bea.del(`/api/admin/families/${ids.Santos}/reply`);
    assert.equal(cleared.data.family.reply, null);
    assert.equal(cleared.data.family.status, 'opened');
    assert.equal(await Reply.countDocuments({ family: ids.Santos }), 2, 'cleared replies stay in the history');
    await counts();
  });

  /* ---------- deadline ---------- */

  it('asks for a follow-up when the deadline is a week away or less', async () => {
    assert.ok(!(await attention()).includes('no_reply')); // 18 days left
    await later(() => sys.advance(12 * DAY));
    const item = (await counts()).attention.find((a) => a.type === 'no_reply');
    assert.deepEqual([item.families, item.daysLeft], [1, 6]); // only Santos has not replied
  });

  it('closes replies at the end of the deadline day, but not before', async () => {
    await later(() => (sys.clock.now = new Date('2036-12-08T15:59:00Z'))); // 23:59 on the deadline day in Manila
    assert.equal((await guest.open(pins.Santos)).data.card.repliesOpen, true);
    assert.equal((await guest.reply(pins.Santos, 1, ['Ana Santos'])).data.status, 'ok');

    sys.clock.now = new Date('2036-12-08T16:00:30Z'); // just after midnight
    const card = (await guest.open(pins.Santos)).data.card;
    assert.equal(card.repliesOpen, false);
    assert.deepEqual(card.reply, { count: 1, names: ['Ana Santos'] }, 'the card and their answer still show');
    const late = await guest.reply(pins.Santos, 2, ['Ana Santos', 'Luis Santos']);
    assert.equal(late.status, 403);
    assert.equal(late.data.status, 'closed');
    assert.equal((await family(ids.Santos)).family.reply.count, 1);
    assert.equal((await counts()).repliesOpen, false);

    // admins still can
    const entered = await lea.post(`/api/admin/families/${ids.Santos}/reply`, { count: 2, names: ['Ana Santos', 'Luis Santos'] });
    assert.equal(entered.data.family.reply.count, 2);
  });

  it('closes replies when an Owner switches them off, and opens them again', async () => {
    const base = { deadline: '2036-12-31', contactName: 'Tita Bing', contactNumber: '0917 555 0100', messageTemplate: '' };
    await lea.put('/api/admin/settings', { ...base, repliesOpen: false });
    assert.equal((await guest.reply(pins.Cruz, 0, [])).data.status, 'closed');
    await lea.put('/api/admin/settings', { ...base, repliesOpen: true });
    assert.equal((await guest.reply(pins.Cruz, 1, ['Paolo Cruz'])).data.status, 'ok');

    const bad = await lea.put('/api/admin/settings', { ...base, messageTemplate: 'Come to our wedding!' });
    assert.equal(bad.data.error, 'template');
    assert.equal((await lea.put('/api/admin/settings', { ...base, deadline: '2036-02-30' })).data.error, 'date');
  });

  /* ---------- removing and restoring ---------- */

  it('removes a family: the PIN stops at once and it is counted nowhere; restoring brings back PIN and reply', async () => {
    const beforeCounts = await counts();
    assert.equal((await lea.del(`/api/admin/families/${ids.Tan}`)).status, 204);
    assert.equal((await guest.open(pins.Tan)).data.status, 'no_match');
    assert.equal((await lea.get(`/api/admin/families/${ids.Tan}`)).status, 404);
    const without = await counts();
    assert.equal(without.seats, beforeCounts.seats - 1);
    assert.equal(without.families, beforeCounts.families - 1);

    const removed = (await lea.get('/api/admin/removed')).data.families;
    assert.deepEqual([removed[0].name, removed[0].removedBy, removed[0].daysLeft], ['Tan', 'Lea', 30]);

    // while removed, the same person can be added elsewhere, and then the restore says where they are
    const twin = await lea.post('/api/admin/families', { name: 'Tan cousins', people: ['Daniel Tan'], seats: 1 });
    const blocked = await lea.post(`/api/admin/removed/${ids.Tan}/restore`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.message, 'Daniel Tan is already listed in the Tan cousins family.');
    await lea.del(`/api/admin/families/${twin.data.family.id}`);
    ids.cousins = twin.data.family.id;

    const restored = await lea.post(`/api/admin/removed/${ids.Tan}/restore`);
    assert.equal(restored.data.family.pin, pins.Tan);
    assert.deepEqual((await guest.open(pins.Tan)).data.card.reply, { count: 1, names: ['Daniel Tan'] });
    assert.deepEqual(await counts().then((d) => [d.seats, d.families]), [beforeCounts.seats, beforeCounts.families]);
  });

  /* ---------- lists ---------- */

  it('downloads lists that match the screen, with PINs only in the PIN list', async () => {
    const d = await counts();
    const attending = (await lea.get('/api/admin/lists/attending')).data;
    assert.deepEqual(attending.total, ['Total attending', d.attending]);
    assert.equal(attending.rows.length, d.attending);

    const csv = await lea.get('/api/admin/lists/attending?format=csv');
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.headers.get('content-disposition'), /attachment; filename="lea-and-van-attending-guests\.csv"/);
    // fetch() drops the leading UTF-8 mark when it decodes text, so that mark is checked on what the server builds
    assert.ok(csv.text.startsWith('Family,Guest\r\n'));
    assert.equal(toCsv(attending).charCodeAt(0), 0xfeff, 'the file starts with the mark that makes Excel read accents correctly');
    assert.ok(csv.text.includes('Cruz,Paolo Cruz\r\n'));
    assert.ok(csv.text.endsWith(`Total attending,${d.attending}\r\n`));

    const declined = (await lea.get('/api/admin/lists/not-coming')).data;
    assert.equal(declined.total[3], d.notComing);
    const waiting = (await lea.get('/api/admin/lists/awaiting')).data;
    assert.equal(waiting.total[2], d.awaiting);
    const full = (await lea.get('/api/admin/lists/full')).data;
    assert.equal(full.rows.length, d.families);
    assert.deepEqual([full.total[2], full.total[5]], [d.seats, d.attending]);

    for (const name of ['attending', 'awaiting', 'not-coming', 'full']) {
      const text = (await lea.get(`/api/admin/lists/${name}?format=csv`)).text;
      for (const pin of Object.values(pins)) assert.ok(!text.includes(pin) && !text.includes(`${pin.slice(0, 3)} ${pin.slice(3)}`), `${name} must not hold a PIN`);
    }
    const pinList = (await lea.get('/api/admin/lists/pins?format=csv')).text;
    assert.ok(pinList.includes(`${pins.Cruz.slice(0, 3)} ${pins.Cruz.slice(3)}`));
    assert.equal((await lea.get('/api/admin/lists/nothing')).status, 404);
  });

  it('keeps a name that looks like a spreadsheet formula as plain text', async () => {
    await lea.post(`/api/admin/families/${ids.Cruz}/reply`, { count: 1, names: ['=HYPERLINK("http://x","y") Cruz'] });
    const csv = (await lea.get('/api/admin/lists/attending?format=csv')).text;
    assert.ok(csv.includes('"\'=HYPERLINK(""http://x"",""y"") Cruz"'));
    await lea.post(`/api/admin/families/${ids.Cruz}/reply`, { count: 1, names: ['Paolo Cruz'] });
  });

  /* ---------- finding families ---------- */

  it('searches by family, name or PIN, and filters and sorts', async () => {
    const find = async (query) => (await lea.get(`/api/admin/families?${query}`)).data;
    assert.deepEqual((await find('q=grace')).families.map((f) => f.name), ['Tan']);
    assert.deepEqual((await find('q=REYES')).families.map((f) => f.name), ['Reyes']);
    assert.deepEqual((await find(`q=${pins.Cruz.slice(0, 3)}%20${pins.Cruz.slice(3)}`)).families.map((f) => f.name), ['Cruz']);
    assert.deepEqual((await find('sort=name')).families.map((f) => f.name), ['Cruz', 'Reyes', 'Santos', 'Tan']);
    assert.deepEqual((await find('reply=attending&sort=name')).families.map((f) => f.name), ['Cruz', 'Reyes', 'Santos', 'Tan']);
    assert.equal((await find('reply=awaiting')).listed.families, 0);
    const listed = await find('reply=declined');
    assert.deepEqual([listed.listed.families, listed.total.families], [0, 4]);
    assert.equal((await find('q[$ne]=x')).listed.families, 4, 'a search is text, never a query');
  });

  /* ---------- uploading a whole list ---------- */

  it('previews an uploaded list, flags problems, and saves nothing until told to', async () => {
    const csv = [
      'Family,Names,Seats',
      'Lim,"Andrew Lim, Carla Lim, Mia Lim, Noah Lim",4',
      'Ramos,Mariel Ramos; Marco Ramos,',
      'Copy,Maria Reyes,1',
      ',Nobody Home,1',
      'Bad seats,Zed Zero,many',
      'Reyes,Pedro Reyes,1',
    ].join('\n');
    const preview = (await bea.post('/api/admin/families/import', { csv })).data;
    assert.deepEqual([preview.ready, preview.flagged], [3, 3]);
    assert.deepEqual(preview.rows[1].names, ['Mariel Ramos', 'Marco Ramos']);
    assert.equal(preview.rows[1].seats, 2, 'empty seats means one per name');
    assert.equal(preview.rows[2].problems[0], 'Maria Reyes is already listed in the Reyes family.');
    assert.equal(preview.rows[3].problems[0], 'No family name.');
    assert.match(preview.rows[4].problems[0], /not a whole number/);
    assert.deepEqual(preview.rows[5].warnings, ['A family with this name is already on the list.']);
    assert.equal(await Family.countDocuments({ removedAt: null }), 4, 'a preview saves nothing');

    assert.equal((await bea.post('/api/admin/families/import', { csv: 'Who,What\nA,B' })).data.error, 'columns');

    const done = (await bea.post('/api/admin/families/import', { csv, commit: true })).data;
    assert.deepEqual(done, { added: 3, skipped: 3 });
    const lim = await Family.findOne({ name: 'Lim' }).lean();
    assert.match(lim.pin, /^[1-9]\d{5}$/);
    assert.equal(lim.seats, 4);
    assert.equal((await Activity.findOne({ family: lim._id }).lean()).text, 'Family added with 4 seats, from an uploaded list');
    const d = await counts();
    assert.equal(d.families, 7);
    assert.equal((await lea.get('/api/admin/families?sort=name')).data.families.length, 7);
  });

  /* ---------- things that run by themselves ---------- */

  it('sends the evening summary, writes a backup, and can restore it', async () => {
    const mailsBefore = sys.mails.length;
    await later(() => (sys.clock.now = new Date('2036-12-09T11:00:00Z'))); // 19:00 in Manila: not evening yet
    assert.equal(await runEvening(sys.ctx), false);
    await later(() => (sys.clock.now = new Date('2036-12-09T12:05:00Z'))); // 20:05
    await guest.reply(pins.Reyes, 1, ['Maria Reyes']);
    assert.equal(await runEvening(sys.ctx), true);
    assert.equal(await runEvening(sys.ctx), false, 'only once a day');

    const summary = sys.mails.slice(mailsBefore).find((m) => /new repl(y|ies)/.test(m.subject));
    assert.deepEqual(summary.to, ['van@example.com']); // Van chose the daily summary; Lea hears about every reply instead
    assert.match(summary.subject, /^Lea & Van: \d+ new replies$/); // every reply since the last summary, however it arrived
    assert.match(summary.text, /Reyes: 1 of 2 attending \(Maria Reyes\)/);

    // the backup is kept in the database, so it survives the host restarting the server
    assert.deepEqual((await Backup.find({}, { _id: 1 }).lean()).map((b) => b._id), ['2036-12-09']);

    // change things, then put the backup back
    const snapshot = await counts();
    await lea.del(`/api/admin/families/${ids.Cruz}`);
    await guest.reply(pins.Reyes, 0, []);
    assert.notEqual((await counts()).attending, snapshot.attending);
    const restored = await restoreBackup(await readBackup('2036-12-09'));
    assert.equal(restored.families, await Family.countDocuments());
    const again = await counts();
    assert.deepEqual([again.seats, again.attending, again.notComing, again.awaiting], [snapshot.seats, snapshot.attending, snapshot.notComing, snapshot.awaiting]);
    assert.equal((await guest.open(pins.Cruz)).data.status, 'ok');
    assert.ok((await family(ids.Reyes)).family.reply.at, 'dates come back as dates');
  });

  it('deletes a removed family for good after 30 days, and reminds the Owners about the data', async () => {
    assert.equal((await lea.get('/api/admin/removed')).data.families.length, 1); // the Tan cousins
    await lea.put('/api/admin/settings', { deadline: '2036-12-31', repliesOpen: true, contactName: '', contactNumber: '', messageTemplate: '', reminderDate: '2037-01-09' });
    await later(() => sys.advance(29 * DAY));
    await runEvening(sys.ctx, { force: true });
    assert.equal(await Family.countDocuments({ _id: ids.cousins }), 1);
    assert.equal((await lea.get('/api/admin/removed')).data.families[0].daysLeft, 1);

    const mailsBefore = sys.mails.length;
    await later(() => sys.advance(2 * DAY));
    await writeBackup(sys.ctx);
    await runEvening(sys.ctx, { force: true });
    assert.equal(await Family.countDocuments({ _id: ids.cousins }), 0);
    assert.equal(await Reply.countDocuments({ family: ids.cousins }), 0);
    assert.equal(await Family.countDocuments({ removedAt: null }), 7, 'families on the list are untouched');

    const reminders = () => sys.mails.slice(mailsBefore).filter((m) => m.subject === 'Lea & Van: time to download and delete the guest data');
    assert.equal(reminders().length, 1);
    await runEvening(sys.ctx, { force: true });
    assert.equal(reminders().length, 1, 'the reminder is sent once');
    // a backup is kept for 30 days: the one from 9 December is gone, the newer ones remain
    assert.deepEqual((await Backup.find({}, { _id: 1 }).sort({ _id: 1 }).lean()).map((b) => b._id), ['2037-01-07', '2037-01-09']);
  });

  it('catches up on an evening the server slept through, and can be woken by a scheduler', async () => {
    // The last evening run that claimed a day was on 9 December. It is now a morning in January.
    await later(() => (sys.clock.now = new Date('2037-01-12T01:00:00Z'))); // 09:00 in Manila
    assert.equal(await runEvening(sys.ctx), true, 'the missed evening is made up at once');
    assert.equal(await runEvening(sys.ctx), false);

    const scheduler = sys.client('10.8.0.1');
    const wake = (secret) => scheduler.post('/api/jobs/evening', {}, secret ? { Authorization: `Bearer ${secret}` } : {});
    assert.equal((await wake()).status, 404, 'without the secret there is nothing here');
    assert.equal((await wake('wrong')).status, 404);
    assert.deepEqual((await wake('test-cron-secret')).data, { ran: false }, 'nothing is due in the morning');
    sys.advance(12 * 60 * MINUTE); // 21:00
    assert.deepEqual((await wake('test-cron-secret')).data, { ran: true });
    assert.deepEqual((await wake('test-cron-secret')).data, { ran: false }, 'only once an evening');
    await later(() => {});
  });

  /* ---------- admins and sessions ---------- */

  it('lets an Owner manage admins, but never their own account', async () => {
    const added = await lea.post('/api/admin/admins', { email: 'Coordinator@Example.com', name: 'Cora', role: 'helper' });
    assert.equal(added.status, 201);
    const cora = added.data.admins.find((a) => a.email === 'coordinator@example.com');
    assert.equal(cora.role, 'helper');
    assert.equal((await lea.post('/api/admin/admins', { email: 'coordinator@example.com', name: 'Again', role: 'helper' })).status, 409);
    assert.equal((await lea.post('/api/admin/admins', { email: 'not-an-email', name: 'X', role: 'helper' })).data.error, 'email');

    const browser = sys.client('10.1.0.9');
    await browser.signIn('coordinator@example.com');
    assert.equal((await browser.get('/api/admin/settings')).status, 403);
    await lea.patch(`/api/admin/admins/${cora.id}`, { role: 'owner' });
    assert.equal((await browser.get('/api/admin/settings')).status, 200, 'a role change takes effect at once');

    const self = (await lea.get('/api/admin/session')).data.admin;
    assert.equal((await lea.patch(`/api/admin/admins/${self.id}`, { role: 'helper' })).data.error, 'self');
    assert.equal((await lea.del(`/api/admin/admins/${self.id}`)).data.error, 'self');

    await lea.del(`/api/admin/admins/${cora.id}`);
    assert.equal((await browser.get('/api/admin/dashboard')).status, 401, 'a removed admin is signed out at once');
    assert.equal((await browser.signIn('coordinator@example.com')).status, 403);
  });

  it('saves each Owner’s own choice of emails', async () => {
    const res = await lea.put('/api/admin/settings', { deadline: '2036-12-31', repliesOpen: true, messageTemplate: '', notify: 'never' });
    assert.equal(res.data.admin.notify, 'never');
    assert.equal((await Admin.findOne({ email: 'van@example.com' }).lean()).notify, 'daily');
  });

  it('signs an admin out after 30 minutes without activity, and a self-refresh does not count as activity', async () => {
    const tablet = sys.client('10.1.0.8');
    await tablet.signIn('bea@example.com');
    sys.advance(20 * MINUTE);
    assert.equal((await tablet.get('/api/admin/dashboard')).status, 200); // activity: 30 more minutes
    sys.advance(20 * MINUTE);
    assert.equal((await tablet.get('/api/admin/dashboard', { 'X-Background': '1' })).status, 200); // the page refreshing by itself
    sys.advance(11 * MINUTE);
    assert.equal((await tablet.get('/api/admin/dashboard')).status, 401);

    await tablet.signIn('bea@example.com');
    assert.equal((await tablet.del('/api/admin/session')).status, 204);
    assert.equal((await tablet.get('/api/admin/dashboard')).status, 401);
    assert.ok((await Session.countDocuments()) >= 1);
  });

  /* ---------- the pages themselves ---------- */

  it('serves the invitation and the dashboard pages, and keeps the dashboard out of search engines', async () => {
    const anyone = sys.client('10.9.0.1');
    const home = await anyone.get('/');
    assert.equal(home.status, 200);
    assert.ok(home.text.includes('<script src="/invitation.js"></script>'));
    assert.ok(!home.text.toLowerCase().includes('/admin'), 'the invitation never links to the dashboard');
    assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);

    const script = await anyone.get('/invitation.js');
    assert.equal(script.status, 200);
    assert.ok(!/\b\d{6}\b/.test(script.text.replace(/#[0-9A-Fa-f]{6}\b/g, '')), 'no PIN is built into the page');
    assert.ok(!script.text.includes('/admin'));

    for (const route of ['/admin', '/admin/families', '/admin/families/new', '/admin/settings']) {
      const page = await anyone.get(route);
      assert.equal(page.status, 200, route);
      assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.ok(page.text.includes('/admin/assets/admin.js'));
    }
    assert.equal((await anyone.get('/admin/assets/admin.css')).status, 200);
    assert.equal((await anyone.get('/admin/assets/nothing.js')).status, 404);
    assert.equal((await anyone.get('/server/config.js')).status, 404);
    assert.equal((await anyone.get('/.env')).status, 404);
    assert.equal((await anyone.get('/api/nothing')).status, 404);
    assert.equal((await anyone.post('/api/invitation/open', '{not json')).status, 400);
    assert.equal((await anyone.get('/vercel.json')).status, 404);
    assert.deepEqual((await anyone.get('/api/health')).data, { ok: true });
  });

  it('answers /api only when the front end is hosted elsewhere', async () => {
    const apiOnly = createApp({ ...sys.ctx, config: { ...sys.config, serveFrontend: false } });
    const listener = await new Promise((resolve) => {
      const s = apiOnly.listen(0, '127.0.0.1', () => resolve(s));
    });
    const at = `http://127.0.0.1:${listener.address().port}`;
    try {
      const home = await fetch(`${at}/`, { redirect: 'manual' });
      assert.equal(home.status, 302);
      assert.equal(home.headers.get('location'), 'https://leaandvan.example');
      assert.equal((await fetch(`${at}/admin`)).status, 404);
      assert.equal((await fetch(`${at}/invitation.js`)).status, 404);
      assert.equal((await fetch(`${at}/api/health`)).status, 200);
      const open = await fetch(`${at}/api/invitation/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.0.7' },
        body: JSON.stringify({ pin: pins.Cruz }),
      });
      assert.equal((await open.json()).status, 'ok');
    } finally {
      await new Promise((resolve) => listener.close(resolve));
    }
  });
});
