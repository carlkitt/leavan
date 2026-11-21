import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isFullName, nameKey, resembles } from '../server/lib/names.js';
import { datePins, isGuessable, isNear, makePin, normalizePin } from '../server/lib/pins.js';
import { daysBetween, endOfDay, isDay, today } from '../server/lib/time.js';
import { parseCsv } from '../server/services/importer.js';

test('a PIN is never a run, a repeat or the wedding date', () => {
  for (const pin of ['123456', '654321', '890123', '111111', '121212', '123123', '112211']) {
    assert.equal(isGuessable(pin), true, pin);
  }
  for (const pin of ['204816', '371905', '560142']) assert.equal(isGuessable(pin), false, pin);
  assert.deepEqual(datePins('2027-02-14').slice(0, 4), ['140227', '021427', '270214', '271402']);
  assert.equal(isGuessable('140227', '2027-02-14'), true);
  assert.equal(isGuessable('140227', ''), false);
});

test('a new PIN is six digits, unused, and never one slip away from another family', () => {
  assert.equal(isNear('204816', '204817'), true); // one digit
  assert.equal(isNear('204816', '208416'), true); // neighbours swapped
  assert.equal(isNear('204816', '204861'), true);
  assert.equal(isNear('204816', '214817'), false); // two digits
  assert.equal(isNear('204816', '204816'), false);

  const taken = [];
  for (let i = 0; i < 300; i++) {
    const pin = makePin(taken, '2027-02-14');
    assert.match(pin, /^[1-9]\d{5}$/);
    assert.equal(isGuessable(pin, '2027-02-14'), false);
    assert.ok(!taken.some((other) => other === pin || isNear(pin, other)), `${pin} is too close to another PIN`);
    taken.push(pin);
  }
});

test('a typed PIN is tidied before it is checked, and anything else is refused', () => {
  assert.equal(normalizePin('204 816'), '204816');
  assert.equal(normalizePin(' 204816 '), '204816');
  assert.equal(normalizePin('20481'), '');
  assert.equal(normalizePin('2048167'), '');
  assert.equal(normalizePin({ $ne: null }), '');
  assert.equal(normalizePin(['204816']), '');
  assert.equal(normalizePin(undefined), '');
});

test('names compare without case, accents or punctuation', () => {
  assert.equal(nameKey('  José   Reyes-Santos '), 'jose reyes santos');
  assert.equal(isFullName('Maria Reyes'), true);
  assert.equal(isFullName('Maria'), false);
  assert.equal(isFullName('Maria  '), false);
  assert.equal(isFullName('- -'), false);
});

test('a typed name resembles a listed one only when it is the same person', () => {
  assert.equal(resembles('maria reyes', 'Maria Reyes'), true);
  assert.equal(resembles('Maria Reyez', 'Maria Reyes'), true); // a slipped letter
  assert.equal(resembles('Dan Tan', 'Daniel Tan'), true); // a short form
  assert.equal(resembles('Maria', 'Maria Reyes'), true);
  assert.equal(resembles('Ana Reyes', 'Maria Reyes'), false); // a relative who was not listed
  assert.equal(resembles('Carlo Mendoza', 'Maria Reyes'), false);
});

test('the deadline day ends at midnight in the wedding’s own time zone', () => {
  assert.equal(endOfDay('2026-12-08', 'Asia/Manila').toISOString(), '2026-12-08T16:00:00.000Z');
  assert.equal(endOfDay('2026-12-08', 'UTC').toISOString(), '2026-12-09T00:00:00.000Z');
  assert.equal(endOfDay('2027-03-13', 'America/New_York').toISOString(), '2027-03-14T05:00:00.000Z'); // the night clocks change
  assert.equal(today('Asia/Manila', new Date('2026-11-20T17:00:00Z')), '2026-11-21');
  assert.equal(daysBetween('2026-11-20', '2026-12-08'), 18);
  assert.equal(daysBetween('2026-12-08', '2026-11-20'), -18);
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay('2026-12-08'), true);
});

test('an uploaded spreadsheet is read with quoted cells and either separator', () => {
  assert.deepEqual(parseCsv('﻿Family,Names,Seats\r\nReyes,"Maria Reyes, Jose Reyes",2\r\n\r\nCruz,Paolo Cruz,\r\n'), [
    ['Family', 'Names', 'Seats'],
    ['Reyes', 'Maria Reyes, Jose Reyes', '2'],
    ['Cruz', 'Paolo Cruz', ''],
  ]);
  assert.deepEqual(parseCsv('Family;Names;Seats\nTan;"Daniel ""Dan"" Tan";1'), [
    ['Family', 'Names', 'Seats'],
    ['Tan', 'Daniel "Dan" Tan', '1'],
  ]);
});
