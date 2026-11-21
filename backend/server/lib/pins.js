import { randomInt } from 'node:crypto';

export function normalizePin(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const digits = String(value).replace(/\D/g, '');
  return digits.length === 6 ? digits : '';
}

// "204 816": two groups of three are easier to read out and to type.
export function formatPin(pin) {
  return `${pin.slice(0, 3)} ${pin.slice(3)}`;
}

// The ways a date is commonly written in six digits.
export function datePins(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return [];
  const [yyyy, mm, dd] = day.split('-');
  const yy = yyyy.slice(2);
  return [dd + mm + yy, mm + dd + yy, yy + mm + dd, yy + dd + mm, yyyy + mm, mm + yyyy];
}

// PINs somebody might guess: a repeat (111111, 121212, 123123), a run (123456, 987654) or the wedding date.
export function isGuessable(pin, weddingDate = '') {
  for (const size of [1, 2, 3]) {
    if (pin === pin.slice(0, size).repeat(6 / size)) return true;
  }
  for (const step of [1, 9]) {
    let run = true;
    for (let i = 1; i < 6; i++) {
      if ((Number(pin[i - 1]) + step) % 10 !== Number(pin[i])) run = false;
    }
    if (run) return true;
  }
  if (new Set(pin).size < 3) return true;
  return datePins(weddingDate).includes(pin);
}

// One digit different, or two neighbouring digits swapped: what a slip of the thumb produces.
export function isNear(a, b) {
  if (a === b) return false;
  const differ = [];
  for (let i = 0; i < 6; i++) if (a[i] !== b[i]) differ.push(i);
  if (differ.length === 1) return true;
  return differ.length === 2 && differ[1] === differ[0] + 1 && a[differ[0]] === b[differ[1]] && a[differ[1]] === b[differ[0]];
}

// A new PIN is random, not guessable, not in use, and not one slip away from another family's PIN,
// so a mistyped PIN can never open somebody else's card.
// It never starts with 0, because spreadsheets drop leading zeros and the printed PIN list would be wrong.
export function makePin(taken, weddingDate = '') {
  const used = [...taken];
  for (let attempt = 0; attempt < 5000; attempt++) {
    const pin = String(randomInt(100_000, 1_000_000));
    if (isGuessable(pin, weddingDate)) continue;
    if (used.some((other) => other === pin || isNear(pin, other))) continue;
    return pin;
  }
  throw new Error('Could not make a new PIN. The list may be too large for 6 digits.');
}
