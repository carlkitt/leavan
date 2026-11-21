import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createApp, createContext } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { connect, getSettings } from '../server/models.js';

/*
 * Starts the whole system against a throwaway database, with a clock the test can move
 * and a mailbox that collects what would have been emailed.
 * The database name always starts with "leavan_test_" and only that database is ever dropped.
 */
export async function startSystem() {
  const server = process.env.TEST_MONGODB || 'mongodb://127.0.0.1:27017';
  const dbName = `leavan_test_${process.pid}_${Date.now()}`;

  const config = loadConfig({
    production: false,
    mongoUri: `${server}/${dbName}`,
    publicUrl: 'https://leaandvan.example',
    secret: 'test-secret',
    googleClientId: '',
    googleClientSecret: '',
    devLogin: true,
    ownerEmails: [],
    weddingDate: '2037-02-14',
    timezone: 'Asia/Manila',
    trustProxy: 1, // lets a test play different devices through X-Forwarded-For
    serveFrontend: true,
    cronSecret: 'test-cron-secret',
    smtpUrl: '',
  });
  config.secureCookies = false;
  config.limits = { ...config.limits, globalTries: 100_000, globalDelayMs: 5 };

  await connect(config.mongoUri);
  await getSettings();

  // The test's clock starts years ahead of the real one. MongoDB clears expired sign-ins by the real clock,
  // and would otherwise clear the test's sign-ins in the middle of a run.
  const clock = { now: new Date('2036-11-20T02:00:00Z') }; // 10:00 in Manila
  const mails = [];
  const ctx = createContext(config, {
    now: () => new Date(clock.now),
    mailer: { enabled: true, send: async (mail) => void mails.push(mail) },
    google: null,
  });
  const listener = await new Promise((resolve) => {
    const s = createApp(ctx).listen(0, '127.0.0.1', () => resolve(s));
  });
  const url = `http://127.0.0.1:${listener.address().port}`;

  return {
    url,
    ctx,
    config,
    clock,
    mails,
    advance(ms) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    client: (ip = '10.0.0.1') => makeClient(url, ip),
    async stop() {
      await new Promise((resolve) => listener.close(resolve));
      assert.ok(mongoose.connection.name.startsWith('leavan_test_'), 'refusing to drop a database that is not a test database');
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}

// A browser-like caller: keeps its cookies, sends the dashboard header, and comes from one address.
function makeClient(url, ip) {
  const jar = new Map();
  async function call(method, route, body, headers = {}) {
    const res = await fetch(url + route, {
      method,
      redirect: 'manual',
      headers: {
        'X-Forwarded-For': ip,
        'X-LV-Admin': '1',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1);
      if (!value || attrs.some((a) => /^\s*max-age=0$/i.test(a))) jar.delete(name);
      else jar.set(name, value);
    }
    const text = await res.text();
    let data = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON: keep the text */
    }
    return { status: res.status, data, headers: res.headers, text };
  }
  return {
    get: (route, headers) => call('GET', route, undefined, headers),
    post: (route, body = {}, headers) => call('POST', route, body, headers),
    put: (route, body = {}, headers) => call('PUT', route, body, headers),
    patch: (route, body = {}, headers) => call('PATCH', route, body, headers),
    del: (route, headers) => call('DELETE', route, undefined, headers),
    open: (pin) => call('POST', '/api/invitation/open', { pin }),
    reply: (pin, count, names) => call('POST', '/api/invitation/reply', { pin, count, names }),
    signIn: (email) => call('POST', '/api/admin/session', { email }),
  };
}
