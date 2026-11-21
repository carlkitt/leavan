import { Router } from 'express';
import { getSettings } from '../models.js';
import { normalizePin } from '../lib/pins.js';
import { firstNamesOf, repliesState } from '../services/guestlist.js';
import { checkPin } from '../services/pincheck.js';
import { readReply, saveReply } from '../services/replies.js';

const HTTP = { ok: 200, no_match: 404, wait: 429, locked: 423, closed: 403, too_many: 422, name_missing: 422, invalid: 400 };

/*
 * The only two things the invitation page can ask.
 * Neither can reveal the guest list: each answers about one PIN, and a wrong PIN learns nothing.
 */
export function invitationRoutes(ctx) {
  const router = Router();

  // What one family sees on their card. First names only: the page never receives the list, a PIN or a surname.
  function cardOf(family, state) {
    return {
      firstNames: firstNamesOf(family),
      seats: family.seats,
      note: family.note || '',
      reply: family.reply ? { count: family.reply.count, names: family.reply.names } : null,
      repliesOpen: state.open,
    };
  }

  async function answer(req, res, build) {
    const settings = await getSettings();
    // The contact person is public: guests are told to message them when a PIN does not work.
    const contact = { name: settings.contactName || '', number: settings.contactNumber || '' };
    const state = repliesState(settings, ctx.config, ctx.now());

    const pin = normalizePin(req.body?.pin);
    if (!pin) return res.status(400).json({ status: 'invalid', contact });

    const check = await checkPin(ctx, pin, req.ip);
    if (check.status !== 'ok') {
      if (check.retryAfter) res.set('Retry-After', String(check.retryAfter));
      return res.status(HTTP[check.status]).json({ status: check.status, retryAfter: check.retryAfter, contact });
    }
    const out = await build(check.family, state);
    res.status(HTTP[out.status]).json({ ...out, contact });
  }

  // "Open invitation": the six digits the guest typed.
  router.post('/open', (req, res) =>
    answer(req, res, async (family, state) => ({ status: 'ok', card: cardOf(family, state) }))
  );

  // "Send reply": the PIN, the number attending and the names.
  router.post('/reply', (req, res) =>
    answer(req, res, async (family, state) => {
      if (!state.open) return { status: 'closed', card: cardOf(family, state) };
      const reply = readReply(family, req.body);
      if (reply.refused) return { status: reply.refused, card: cardOf(family, state) };
      const saved = await saveReply(ctx, family, reply, { source: 'invitation' });
      if (!saved) return { status: 'too_many', card: cardOf(family, state) };
      return { status: 'ok', card: cardOf(saved, state) };
    })
  );

  return router;
}
