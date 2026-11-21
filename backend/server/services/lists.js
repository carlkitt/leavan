import { Family } from '../models.js';
import { formatPin } from '../lib/pins.js';
import { countSeats, statusOf } from './guestlist.js';

const STATUS_WORDS = { attending: 'Attending', not_coming: 'Not coming', opened: 'Opened, no reply', not_opened: 'Not opened' };

function day(date, timeZone) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date));
}

function byName(a, b) {
  return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
}

/*
 * The lists the couple hand to other people. PINs appear only in the PIN list.
 * Each is { title, note, columns, rows, total } so the same data can be shown, printed or downloaded.
 */
const LISTS = {
  attending: {
    title: 'Attending guests',
    file: 'attending-guests',
    build(families) {
      const rows = [];
      let guests = 0;
      for (const family of families.filter((f) => f.reply && f.reply.count > 0)) {
        family.reply.names.forEach((name, i) => rows.push([i === 0 ? family.name : '', name]));
        guests += family.reply.count;
      }
      return { note: 'Every name attending, grouped by family.', columns: ['Family', 'Guest'], rows, total: ['Total attending', guests] };
    },
  },
  awaiting: {
    title: 'Still to reply',
    file: 'still-to-reply',
    build(families, timeZone) {
      const waiting = families.filter((f) => !f.reply);
      return {
        note: 'Families with no reply yet.',
        columns: ['Family', 'Names', 'Seats', 'Invitation', 'Status'],
        rows: waiting.map((f) => [
          f.name,
          f.people.map((p) => p.name).join(', '),
          f.seats,
          f.sentAt ? `Sent ${day(f.sentAt, timeZone)}` : 'Not sent',
          STATUS_WORDS[statusOf(f)],
        ]),
        total: ['Total', '', waiting.reduce((sum, f) => sum + f.seats, 0), '', ''],
      };
    },
  },
  'not-coming': {
    title: 'Not coming',
    file: 'not-coming',
    build(families) {
      const declined = families.filter((f) => f.reply && f.reply.count < f.seats);
      return {
        note: 'Families who replied with fewer guests than their seats.',
        columns: ['Family', 'Seats', 'Attending', 'Seats declined'],
        rows: declined.map((f) => [f.name, f.seats, f.reply.count, f.seats - f.reply.count]),
        total: ['Total', '', '', declined.reduce((sum, f) => sum + f.seats - f.reply.count, 0)],
      };
    },
  },
  full: {
    title: 'Full guest list',
    file: 'full-guest-list',
    build(families, timeZone) {
      const totals = countSeats(families);
      return {
        note: 'Every family with names, seats, status and reply.',
        columns: ['Family', 'Names', 'Seats', 'Invitation', 'Status', 'Attending', 'Names attending', 'Replied', 'How it arrived', 'Personal line'],
        rows: families.map((f) => [
          f.name,
          f.people.map((p) => p.name).join(', '),
          f.seats,
          f.sentAt ? `Sent ${day(f.sentAt, timeZone)}` : 'Not sent',
          STATUS_WORDS[statusOf(f)],
          f.reply ? f.reply.count : '',
          f.reply ? f.reply.names.join(', ') : '',
          f.reply ? day(f.reply.at, timeZone) : '',
          f.reply ? (f.reply.source === 'admin' ? `Entered by ${f.reply.by}` : 'From the invitation') : '',
          f.note || '',
        ]),
        total: ['Total', '', totals.seats, '', '', totals.attending, '', '', '', ''],
      };
    },
  },
  pins: {
    title: 'PIN list',
    file: 'pin-list',
    ownerOnly: true,
    build(families) {
      return {
        note: 'For printed invitations. Keep this page private.',
        columns: ['Family', 'Names', 'Seats', 'PIN'],
        rows: families.map((f) => [f.name, f.people.map((p) => p.name).join(', '), f.seats, formatPin(f.pin)]),
        total: null,
      };
    },
  },
};

export function listInfo(name) {
  return Object.hasOwn(LISTS, name) ? LISTS[name] : null;
}

export async function buildList(ctx, name) {
  const list = LISTS[name];
  const families = (await Family.find({ removedAt: null }).lean()).sort(byName);
  return { name, title: list.title, file: list.file, at: ctx.now(), ...list.build(families, ctx.config.timezone) };
}

// One spreadsheet cell. Text that a spreadsheet would run as a formula is made plain text first.
function cell(value) {
  if (typeof value === 'number') return String(value);
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(list) {
  const lines = [list.columns, ...list.rows];
  if (list.total) lines.push(list.total);
  // The leading mark tells Excel the file is UTF-8, so accented names open correctly.
  return `﻿${lines.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
