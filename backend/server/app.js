import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { adminRoutes } from './routes/admin.js';
import { invitationRoutes } from './routes/invitation.js';
import { createGoogle, sameText } from './services/auth.js';
import { Refusal } from './services/guestlist.js';
import { runEvening } from './services/jobs.js';
import { createMailer } from './services/mailer.js';

/*
 * Everything the routes share. Tests pass their own clock, mailer and Google stand-in.
 */
export function createContext(config, overrides = {}) {
  return {
    config,
    now: () => new Date(),
    mailer: createMailer(config),
    google: createGoogle(config),
    ...overrides,
  };
}

export function createApp(ctx) {
  const { config } = ctx;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  // The same rules are written in frontend/vercel.json for the pages Vercel serves.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          // The invitation positions its panels with style attributes; scripts stay locked to this site.
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:'],
          mediaSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          ...(config.production ? { upgradeInsecureRequests: [] } : {}),
        },
      },
      strictTransportSecurity: config.production,
    })
  );

  /* ---------- the services ---------- */

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  // Tells the host the server is up, and wakes a sleeping server when the invitation is opened.
  app.get('/api/health', (req, res) => {
    const up = mongoose.connection.readyState === 1;
    res.status(up ? 200 : 503).json({ ok: up });
  });

  // For a scheduler outside the server: wakes it and runs the evening's work if it is due.
  app.post('/api/jobs/evening', async (req, res) => {
    const given = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!config.cronSecret || !sameText(given, config.cronSecret)) return res.status(404).json({ error: 'not_found', message: 'There is nothing at this address.' });
    res.json({ ran: await runEvening(ctx) });
  });

  app.use('/api/invitation', express.json({ limit: '16kb' }), invitationRoutes(ctx));
  app.use('/api/admin', adminRoutes(ctx));
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found', message: 'There is nothing at this address.' }));

  /* ---------- the front end, when this server is asked to serve it (on your own computer) ---------- */

  if (config.serveFrontend && existsSync(config.frontendDir)) {
    // The admin dashboard: its own address, never linked from the invitation, never indexed.
    const adminDir = path.join(config.frontendDir, 'admin');
    app.use('/admin/assets', express.static(path.join(adminDir, 'assets'), { fallthrough: false, index: false }));
    app.get(['/admin', '/admin/*screen'], (req, res) => {
      res.set('X-Robots-Tag', 'noindex, nofollow');
      res.set('Cache-Control', 'no-store');
      res.sendFile(path.join(adminDir, 'index.html'));
    });
    // The invitation.
    app.get('/vercel.json', (req, res) => res.status(404).type('text/plain').send('Not found'));
    app.use(express.static(config.frontendDir, { index: 'index.html' }));
  } else {
    // This server answers /api only. Anyone who lands here is sent to the invitation.
    app.get('/', (req, res) => res.redirect(config.publicUrl));
  }
  app.use((req, res) => res.status(404).type('text/plain').send('Not found'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const wantsJson = req.originalUrl.startsWith('/api/');
    if (err instanceof Refusal) return res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
    if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
      return res.status(err.status || 400).json({ error: 'invalid', message: 'That request could not be read.' });
    }
    if (err?.status === 404 || err?.code === 'ENOENT') return res.status(404).type('text/plain').send('Not found');
    if (err?.name === 'ValidationError') return res.status(422).json({ error: 'invalid', message: Object.values(err.errors)[0]?.message || 'That could not be saved.' });
    console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
    if (wantsJson) return res.status(500).json({ error: 'server', message: 'Something went wrong on our side. Please try again.' });
    res.status(500).type('text/plain').send('Something went wrong. Please try again.');
  });

  return app;
}
