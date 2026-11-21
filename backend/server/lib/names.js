// Names as people type them: tidied for storing, flattened for comparing.

export const NAME_MAX = 80;

export function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

// Lower case, no accents, no punctuation: "José  Reyes-Santos" and "jose reyes santos" compare equal.
export function nameKey(value) {
  return cleanName(value)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function firstName(value) {
  return cleanName(value).split(' ')[0] || '';
}

// A guest's reply needs a first and a last name for each person.
export function isFullName(value) {
  const name = cleanName(value);
  return name.length <= NAME_MAX && name.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length >= 2;
}

// "Maria, Jose and Ana" for sentences; the card itself uses an ampersand.
export function listInWords(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function distance(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

function wordsAlike(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 3 && long.startsWith(short)) return true; // Dan and Daniel
  return short.length >= 4 && distance(a, b) <= 1; // one slipped letter
}

// Does a name typed in a reply look like a name on the family's list?
// The same person spelled a little differently does; a relative with only the surname in common does not.
export function resembles(typed, listed) {
  const a = nameKey(typed);
  const b = nameKey(listed);
  if (!a || !b) return false;
  if (a === b) return true;
  if (distance(a, b) <= Math.max(1, Math.floor(Math.min(a.length, b.length) / 6))) return true;
  const wa = a.split(' ');
  const wb = b.split(' ');
  if (!wordsAlike(wa[0], wb[0])) return false;
  if (wa.length === 1 || wb.length === 1) return true;
  return wordsAlike(wa[wa.length - 1], wb[wb.length - 1]);
}
