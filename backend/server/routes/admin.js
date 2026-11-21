import express, { Router } from 'express';
import { Admin, Session, Settings, getSettings } from '../models.js';
import { cleanName } from '../lib/names.js';
import { isDay } from '../lib/time.js';
import {
  adminJson,
  beginGoogle,
  devSignIn,
  endSession,
  finishGoogle,
  requireAdmin,
  requireDashboardHeader,
  requireOwner,
} from '../services/auth.js';
import {
  DEFAULT_MESSAGE,
  Refusal,
  createFamily,
  dashboard,
  environment,
  familyJson,
  getFamily,
  isId,
  listFamilies,
  listRemoved,
  log,
  markSent,
  removeFamily,
  replacePin,
  repliesState,
  restoreFamily,
  unlockPin,
  updateFamily,
} from '../services/guestlist.js';
import { commitImport, previewImport } from '../services/importer.js';
import { buildList, listInfo, toCsv } from '../services/lists.js';
import { clearReply, enterReply, markReviewed } from '../services/replies.js';

function settingsJson(settings, ctx, req) {
  const state = repliesState(settings, ctx.config, ctx.now());
  return {
    deadline: settings.deadline || '',
    repliesOpen: settings.repliesOpen !== false,
    open: state.open,
    contactName: settings.contactName || '',
    contactNumber: settings.contactNumber || '',
    messageTemplate: settings.messageTemplate || DEFAULT_MESSAGE,
    reminderDate: settings.reminderDate || '',
    link: ctx.config.publicUrl,
    timezone: ctx.config.timezone,
    // The address this server sees the admin at. If it is not their own, TRUST_PROXY is wrong (see README.md).
    seenFrom: req.ip,
  };
}

export function adminRoutes(ctx) {
  const router = Router();
  const admin = requireAdmin(ctx);
  const owner = [admin, requireOwner];

  router.use(requireDashboardHeader);
  router.use(express.json({ limit: '1mb' }));

  /* ---------- signing in and out ---------- */

  router.get('/auth/google', beginGoogle(ctx));
  router.get('/auth/google/callback', finishGoogle(ctx));

  // What the sign-in screen needs to know before anybody is signed in.
  router.get('/auth', (req, res) => res.json({ google: Boolean(ctx.google), devLogin: ctx.config.devLogin }));

  router.post('/session', async (req, res) => {
    const who = await devSignIn(ctx, res, req.body?.email);
    if (!who) return res.status(403).json({ error: 'denied', message: 'This account does not have access.' });
    res.json({ admin: adminJson(who) });
  });

  router.get('/session', admin, (req, res) => res.json({ admin: adminJson(req.admin), sessionMinutes: ctx.config.sessionMinutes }));

  router.delete('/session', async (req, res) => {
    await endSession(ctx, req, res);
    res.status(204).end();
  });

  /* ---------- counts ---------- */

  router.get('/dashboard', admin, async (req, res) => res.json(await dashboard(ctx)));

  /* ---------- families ---------- */

  router.get('/families', admin, async (req, res) => res.json(await listFamilies(ctx, req.query)));

  router.post('/families', admin, async (req, res) => {
    const family = await createFamily(ctx, req.body, req.admin);
    res.status(201).json({ family: familyJson(family, await environment(ctx)) });
  });

  // Upload a whole list. Without `commit` nothing is saved: the answer is a preview with problems flagged.
  router.post('/families/import', admin, async (req, res) => {
    if (req.body?.commit === true) return res.json(await commitImport(ctx, req.body.csv, req.admin));
    res.json(await previewImport(req.body?.csv));
  });

  router.get('/families/:id', admin, async (req, res) => res.json(await getFamily(ctx, req.params.id)));

  const act = (work) => async (req, res) => {
    await work(req);
    res.json(await getFamily(ctx, req.params.id));
  };

  router.patch('/families/:id', admin, act((req) => updateFamily(ctx, req.params.id, req.body, req.admin)));
  router.post('/families/:id/sent', admin, act((req) => markSent(ctx, req.params.id, req.body?.sent !== false, req.admin)));
  router.post('/families/:id/pin/replace', admin, act((req) => replacePin(ctx, req.params.id, req.admin)));
  router.post('/families/:id/pin/unlock', admin, act((req) => unlockPin(ctx, req.params.id, req.admin)));
  router.post('/families/:id/reply', admin, act((req) => enterReply(ctx, req.params.id, req.body, req.admin)));
  router.delete('/families/:id/reply', admin, act((req) => clearReply(ctx, req.params.id, req.admin)));
  router.post('/families/:id/reply/reviewed', admin, act((req) => markReviewed(ctx, req.params.id, req.admin)));

  router.delete('/families/:id', owner, async (req, res) => {
    await removeFamily(ctx, req.params.id, req.admin);
    res.status(204).end();
  });

  router.get('/removed', owner, async (req, res) => res.json({ families: await listRemoved(ctx) }));

  router.post('/removed/:id/restore', owner, async (req, res) => {
    const family = await restoreFamily(ctx, req.params.id, req.admin);
    res.json({ family: familyJson(family, await environment(ctx)) });
  });

  /* ---------- lists to download or print ---------- */

  router.get('/lists/:name', admin, async (req, res) => {
    const info = listInfo(req.params.name);
    if (!info) throw new Refusal(404, 'not_found', 'There is no list by that name.');
    if (info.ownerOnly && req.admin.role !== 'owner') throw new Refusal(403, 'owners_only', 'Only an Owner can open the PIN list.');
    const list = await buildList(ctx, req.params.name);
    if (req.query.format !== 'csv') return res.json(list);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="lea-and-van-${list.file}.csv"`);
    res.send(toCsv(list));
  });

  /* ---------- settings: Owners only ---------- */

  router.get('/settings', owner, async (req, res) => res.json({ settings: settingsJson(await getSettings(), ctx, req) }));

  router.put('/settings', owner, async (req, res) => {
    const body = req.body || {};
    const text = (value, max, label) => {
      const clean = typeof value === 'string' ? value.replace(/[ \t]+/g, ' ').trim() : '';
      if (clean.length > max) throw new Refusal(422, 'too_long', `${label} can be up to ${max} characters.`);
      return clean;
    };
    const date = (value, label) => {
      if (value === '' || value == null) return null;
      if (!isDay(value)) throw new Refusal(422, 'date', `${label} is not a date.`);
      return value;
    };
    const next = {
      deadline: date(body.deadline, 'The reply deadline'),
      repliesOpen: body.repliesOpen !== false,
      contactName: text(body.contactName, 80, 'The contact name'),
      contactNumber: text(body.contactNumber, 40, 'The contact number'),
      messageTemplate: text(body.messageTemplate, 600, 'The invitation message'),
      reminderDate: date(body.reminderDate, 'The reminder date'),
    };
    if (!next.messageTemplate) next.messageTemplate = DEFAULT_MESSAGE;
    if (!/\[pin\]/i.test(next.messageTemplate)) {
      throw new Refusal(422, 'template', 'The invitation message must contain [PIN], or guests will not receive their PIN.');
    }

    const before = await getSettings();
    const changed = [];
    if ((before.deadline || null) !== next.deadline) changed.push(next.deadline ? `reply deadline set to ${next.deadline}` : 'reply deadline removed');
    if ((before.repliesOpen !== false) !== next.repliesOpen) changed.push(next.repliesOpen ? 'replies switched on' : 'replies switched off');
    if ((before.contactName || '') !== next.contactName || (before.contactNumber || '') !== next.contactNumber) changed.push('contact person changed');
    if ((before.messageTemplate || DEFAULT_MESSAGE) !== next.messageTemplate) changed.push('invitation message changed');
    if ((before.reminderDate || null) !== next.reminderDate) changed.push(next.reminderDate ? `reminder set for ${next.reminderDate}` : 'reminder removed');

    const update = { ...next };
    if ((before.reminderDate || null) !== next.reminderDate) update.reminderSentAt = null;
    const saved = await Settings.findOneAndUpdate({ _id: 'wedding' }, { $set: update }, { returnDocument: 'after' }).lean();
    if (changed.length) await log({ at: ctx.now(), who: req.admin.name, type: 'settings_changed', text: `Settings: ${changed.join(', ')}` });

    // Each Owner's own choice of emails travels with the same Save button.
    if (['every', 'daily', 'never'].includes(body.notify)) await Admin.updateOne({ _id: req.admin._id }, { $set: { notify: body.notify } });
    const me = await Admin.findById(req.admin._id).lean();
    res.json({ settings: settingsJson(saved, ctx, req), admin: adminJson(me) });
  });

  /* ---------- the approved admins: Owners only ---------- */

  const adminList = async () => (await Admin.find().sort({ role: -1, createdAt: 1 }).lean()).map(adminJson);

  router.get('/admins', owner, async (req, res) => res.json({ admins: await adminList() }));

  router.post('/admins', owner, async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = cleanName(req.body?.name);
    const role = req.body?.role === 'owner' ? 'owner' : 'helper';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new Refusal(422, 'email', 'Enter the Google email address this person signs in with.');
    if (!name || name.length > 80) throw new Refusal(422, 'name', 'Enter this person’s name, as it should appear in the history.');
    if (await Admin.exists({ email })) throw new Refusal(409, 'exists', `${email} is already an admin.`);
    await Admin.create({ email, name, role, notify: 'daily' });
    await log({ at: ctx.now(), who: req.admin.name, type: 'admin_added', text: `Admin added: ${name} (${role === 'owner' ? 'Owner' : 'Helper'})` });
    res.status(201).json({ admins: await adminList() });
  });

  async function otherAdmin(req) {
    const target = isId(req.params.id) ? await Admin.findById(req.params.id) : null;
    if (!target) throw new Refusal(404, 'not_found', 'That admin is no longer on the list.');
    // Nobody changes or removes their own account, so the dashboard can never be left without an Owner.
    if (String(target._id) === String(req.admin._id)) throw new Refusal(409, 'self', 'You cannot change your own account. Ask another Owner.');
    return target;
  }

  router.patch('/admins/:id', owner, async (req, res) => {
    const target = await otherAdmin(req);
    const role = req.body?.role === 'owner' ? 'owner' : 'helper';
    if (target.role !== role) {
      target.role = role;
      await target.save();
      await log({ at: ctx.now(), who: req.admin.name, type: 'admin_role', text: `${target.name || target.email} is now ${role === 'owner' ? 'an Owner' : 'a Helper'}` });
    }
    res.json({ admins: await adminList() });
  });

  router.delete('/admins/:id', owner, async (req, res) => {
    const target = await otherAdmin(req);
    await Admin.deleteOne({ _id: target._id });
    await Session.deleteMany({ admin: target._id }); // signed out everywhere, at once
    await log({ at: ctx.now(), who: req.admin.name, type: 'admin_removed', text: `Admin removed: ${target.name || target.email}` });
    res.json({ admins: await adminList() });
  });

  return router;
}
