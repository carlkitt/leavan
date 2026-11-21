// Calendar days in the wedding's own time zone, whatever zone the server runs in.

const formatters = new Map();

function formatter(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function partsIn(date, timeZone) {
  const out = {};
  for (const part of formatter(timeZone).formatToParts(date)) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return out;
}

function offsetMs(date, timeZone) {
  const p = partsIn(date, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(date.getTime() / 1000) * 1000;
}

// The instant at which a wall-clock time happens in a zone.
function zonedToUtc(year, month, day, timeZone) {
  const wall = Date.UTC(year, month - 1, day);
  const first = wall - offsetMs(new Date(wall), timeZone);
  return new Date(wall - offsetMs(new Date(first), timeZone)); // second pass settles daylight-saving edges
}

function split(day) {
  const [y, m, d] = day.split('-').map(Number);
  return { y, m, d };
}

export function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const { y, m, d } = split(value);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function today(timeZone, now = new Date()) {
  const p = partsIn(now, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function hourNow(timeZone, now = new Date()) {
  return partsIn(now, timeZone).hour;
}

export function startOfDay(day, timeZone) {
  const { y, m, d } = split(day);
  return zonedToUtc(y, m, d, timeZone);
}

// The first instant after a calendar day: replies close here on the deadline day.
export function endOfDay(day, timeZone) {
  const { y, m, d } = split(day);
  return zonedToUtc(y, m, d + 1, timeZone);
}

// The calendar day a number of days after (or, with a negative number, before) another.
export function addDays(day, count) {
  const { y, m, d } = split(day);
  return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10);
}

// Whole days from one calendar day to another. Negative when `to` is in the past.
export function daysBetween(from, to) {
  const a = split(from);
  const b = split(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}
