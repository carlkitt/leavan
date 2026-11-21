import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The backend folder. The front end lives beside it and is hosted separately (see README.md).
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Values in .env never replace ones already set in the environment.
const envFile = path.join(ROOT, '.env');
const testing = process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
if (existsSync(envFile) && !testing) process.loadEnvFile(envFile);

function num(value, fallback) {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback;
}

function flag(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function trustProxy(value) {
  if (value === undefined || value === '') return false;
  if (/^\d+$/.test(value)) return Number(value);
  if (/^(true|false)$/i.test(value)) return /^true$/i.test(value);
  return value; // an address or subnet list, as Express accepts
}

export function loadConfig(overrides = {}) {
  const env = process.env;
  const production = env.NODE_ENV === 'production';
  const port = num(env.PORT, 3000);

  const config = {
    production,
    port,
    mongoUri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017/leavan',
    // The address guests are sent: the front end's address. It goes into the invitation message
    // and is where Google sends an admin back after sign-in.
    publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
    // Scrambles the device mark kept with each PIN try.
    secret: env.SECRET_KEY || '',
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    // Sign-in by typing an approved email, for trying the dashboard on your own computer. Never on in production.
    devLogin: !production && flag(env.ALLOW_DEV_LOGIN),
    ownerEmails: (env.OWNER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    // YYYY-MM-DD. A PIN is never made from this date.
    weddingDate: /^\d{4}-\d{2}-\d{2}$/.test(env.WEDDING_DATE || '') ? env.WEDDING_DATE : '',
    // Decides when "the end of the deadline day" and "each evening" are.
    timezone: env.TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    // How many proxies stand between a guest and this server, so each guest's own address is seen.
    trustProxy: trustProxy(env.TRUST_PROXY),
    // On your own computer this server also serves the front end. On the host it answers /api only.
    serveFrontend: flag(env.SERVE_FRONTEND, true),
    frontendDir: path.resolve(ROOT, env.FRONTEND_DIR || '../frontend'),
    // Lets a scheduler outside the server wake it each evening (POST /api/jobs/evening).
    cronSecret: env.CRON_SECRET || '',
    smtpUrl: env.SMTP_URL || '',
    mailFrom: env.MAIL_FROM || 'Lea & Van <no-reply@localhost>',
    eveningHour: num(env.EVENING_HOUR, 20),
    backupDays: 30,
    removedDays: 30,
    sessionMinutes: 30,
    limits: {
      deviceTries: 5, // wrong tries from one device ...
      deviceWaitMs: 60_000, // ... before that device waits this long
      familyTries: 15, // wrong tries against one family's PIN ...
      familyWindowMs: 60 * 60_000, // ... within this long, before the PIN locks
      globalTries: num(env.PIN_GLOBAL_TRIES, 100), // wrong tries from everywhere ...
      globalWindowMs: 10 * 60_000, // ... within this long, before every check is slowed
      globalDelayMs: 1500, // while slowed, one check at a time with this pause between them
      globalQueue: 30, // and no more than this many waiting their turn
    },
    ...overrides,
  };

  if (production && !config.secret) throw new Error('SECRET_KEY must be set in production. See .env.example.');
  if (production && !env.PUBLIC_URL && !overrides.publicUrl) throw new Error('PUBLIC_URL must be set in production: the address guests open.');
  if (!config.secret) config.secret = 'local-development-only';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: config.timezone });
  } catch {
    throw new Error(`TIMEZONE "${config.timezone}" is not a time zone name such as Asia/Manila.`);
  }
  config.googleSignIn = Boolean(config.googleClientId && config.googleClientSecret);
  config.secureCookies = config.publicUrl.startsWith('https://');
  return config;
}
