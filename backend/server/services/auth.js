import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Admin, Session } from '../models.js';

const SESSION_COOKIE = 'lv_admin';
const STATE_COOKIE = 'lv_signin';

export function readCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  }
  return out;
}

function cookie(config, name, value, { path, sameSite, maxAge }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', `SameSite=${sameSite}`];
  if (config.secureCookies) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

function hash(token) {
  return createHash('sha256').update(token).digest('base64url');
}

export function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function adminJson(admin) {
  return { id: String(admin._id), email: admin.email, name: admin.name || admin.email.split('@')[0], role: admin.role, notify: admin.notify };
}

/* ---------- sessions: each person signs in as themselves, and is signed out after 30 idle minutes ---------- */

export async function startSession(ctx, res, admin) {
  const token = randomBytes(32).toString('base64url');
  const now = ctx.now();
  await Session.create({ _id: hash(token), admin: admin._id, createdAt: now, expiresAt: new Date(now.getTime() + ctx.config.sessionMinutes * 60_000) });
  // No lifetime on the cookie: the server decides when the session ends.
  res.append('Set-Cookie', cookie(ctx.config, SESSION_COOKIE, token, { path: '/api/admin', sameSite: 'Strict' }));
}

export async function endSession(ctx, req, res) {
  const token = readCookies(req)[SESSION_COOKIE];
  if (token) await Session.deleteOne({ _id: hash(token) });
  res.append('Set-Cookie', cookie(ctx.config, SESSION_COOKIE, '', { path: '/api/admin', sameSite: 'Strict', maxAge: 0 }));
}

// Every dashboard request and every download passes through here.
export function requireAdmin(ctx) {
  return async (req, res, next) => {
    const token = readCookies(req)[SESSION_COOKIE];
    const now = ctx.now();
    const session = token ? await Session.findById(hash(token)).lean() : null;
    if (!session || session.expiresAt <= now) return res.status(401).json({ error: 'signed_out', message: 'Please sign in.' });
    // An admin taken off the approved list loses access at once.
    const admin = await Admin.findById(session.admin).lean();
    if (!admin) {
      await Session.deleteOne({ _id: session._id });
      return res.status(401).json({ error: 'signed_out', message: 'This account does not have access.' });
    }
    // The dashboard refreshing by itself is not activity, so a phone left on a table still signs out.
    if (req.get('X-Background') !== '1') {
      await Session.updateOne({ _id: session._id }, { $set: { expiresAt: new Date(now.getTime() + ctx.config.sessionMinutes * 60_000) } });
    }
    req.admin = { ...admin, name: admin.name || admin.email.split('@')[0] };
    next();
  };
}

// Roles are enforced here, not just hidden in the screens.
export function requireOwner(req, res, next) {
  if (req.admin.role !== 'owner') return res.status(403).json({ error: 'owners_only', message: 'Only an Owner can do this.' });
  next();
}

// Changes must come from the dashboard page itself: another site cannot add this header to a request.
export function requireDashboardHeader(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('X-LV-Admin') === '1') return next();
  res.status(403).json({ error: 'forbidden', message: 'This request did not come from the dashboard.' });
}

/* ---------- Google sign-in ---------- */

// Talks to Google. Kept behind this small interface so tests can stand in for it.
export function createGoogle(config) {
  if (!config.googleSignIn) return null;
  let client = null;
  async function oauth() {
    if (!client) {
      const { OAuth2Client } = await import('google-auth-library');
      client = new OAuth2Client({
        clientId: config.googleClientId,
        clientSecret: config.googleClientSecret,
        redirectUri: `${config.publicUrl}/api/admin/auth/google/callback`,
      });
    }
    return client;
  }
  return {
    async signInUrl(state) {
      return (await oauth()).generateAuthUrl({ scope: ['openid', 'email', 'profile'], state, prompt: 'select_account' });
    },
    async profile(code) {
      const google = await oauth();
      const { tokens } = await google.getToken(code);
      const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: config.googleClientId });
      const payload = ticket.getPayload();
      return { email: payload.email, verified: payload.email_verified === true, name: payload.given_name || payload.name || '' };
    },
  };
}

export function beginGoogle(ctx) {
  return async (req, res) => {
    if (!ctx.google) return res.redirect('/admin?signin=unavailable');
    const state = randomBytes(24).toString('base64url');
    res.append('Set-Cookie', cookie(ctx.config, STATE_COOKIE, state, { path: '/api/admin/auth', sameSite: 'Lax', maxAge: 600 }));
    res.redirect(await ctx.google.signInUrl(state));
  };
}

export function finishGoogle(ctx) {
  return async (req, res) => {
    const expected = readCookies(req)[STATE_COOKIE];
    res.append('Set-Cookie', cookie(ctx.config, STATE_COOKIE, '', { path: '/api/admin/auth', sameSite: 'Lax', maxAge: 0 }));
    const { code, state } = req.query;
    if (!ctx.google || typeof code !== 'string' || typeof state !== 'string' || !expected || !sameText(state, expected)) {
      return res.redirect('/admin?signin=failed');
    }
    let profile;
    try {
      profile = await ctx.google.profile(code);
    } catch (err) {
      console.error('[sign-in] Google did not confirm the sign-in:', err.message);
      return res.redirect('/admin?signin=failed');
    }
    const admin = await approved(profile);
    if (!admin) return res.redirect('/admin?signin=denied');
    await startSession(ctx, res, admin);
    res.redirect('/admin');
  };
}

// Only email addresses on the approved list get in.
async function approved(profile) {
  if (!profile?.verified || typeof profile.email !== 'string') return null;
  const admin = await Admin.findOne({ email: profile.email.trim().toLowerCase() });
  if (admin && !admin.name && profile.name) {
    admin.name = profile.name;
    await admin.save();
  }
  return admin;
}

// For trying the dashboard on your own computer, when ALLOW_DEV_LOGIN is on. Never available in production.
export async function devSignIn(ctx, res, email) {
  if (!ctx.config.devLogin || typeof email !== 'string') return null;
  const admin = await approved({ email, verified: true });
  if (admin) await startSession(ctx, res, admin);
  return admin;
}

// The Owners named in OWNER_EMAILS always have an account, so the first sign-in is possible.
export async function ensureOwners(emails) {
  for (const email of emails) {
    const name = email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    await Admin.updateOne({ email }, { $setOnInsert: { email, name, role: 'owner', notify: 'daily' } }, { upsert: true });
  }
}
