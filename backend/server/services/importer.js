import { Family } from '../models.js';
import { NAME_MAX, cleanName, nameKey } from '../lib/names.js';
import { Refusal, createFamily } from './guestlist.js';

const MAX_ROWS = 500;

// Reads a spreadsheet saved as CSV: quoted cells, commas or semicolons or tabs between cells.
export function parseCsv(text) {
  const source = String(text).replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0];
  const delimiter = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        value += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else value += ch;
    } else if (ch === '"' && value === '') quoted = true;
    else if (ch === delimiter) {
      row.push(value);
      value = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(value);
      rows.push(row);
      row = [];
      value = '';
    } else value += ch;
  }
  if (value !== '' || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((c) => c.trim() !== ''));
}

/*
 * Look at an uploaded list without saving anything.
 * Each row comes back with what it would add, and anything wrong with it.
 * `problems` stop that row being added; `warnings` are only worth a second look.
 */
export async function previewImport(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw new Refusal(422, 'empty', 'The list is empty. Choose a file or paste the rows first.');
  const table = parseCsv(csv);
  const header = (table.shift() || []).map((h) => h.trim().toLowerCase());
  const col = {
    family: header.findIndex((h) => h === 'family' || h === 'family name'),
    names: header.findIndex((h) => h === 'names' || h === 'name'),
    seats: header.indexOf('seats'),
  };
  if (col.family < 0 || col.names < 0) {
    throw new Refusal(422, 'columns', 'The first row must name the columns: Family, Names and Seats.');
  }
  if (table.length > MAX_ROWS) throw new Refusal(422, 'too_many', `That is more than ${MAX_ROWS} rows. Upload the list in parts.`);

  const existing = await Family.find({ removedAt: null }, { name: 1, people: 1 }).lean();
  const whoIsWhere = new Map();
  for (const family of existing) for (const person of family.people) whoIsWhere.set(person.key, `the ${family.name} family`);
  const familyNames = new Set(existing.map((family) => nameKey(family.name)));

  const rows = table.map((cells, index) => {
    const family = cleanName(cells[col.family] || '');
    const names = String(cells[col.names] || '').split(/[\n;,]+/).map(cleanName).filter(Boolean);
    const seatsText = col.seats >= 0 ? String(cells[col.seats] || '').trim() : '';
    const seats = seatsText === '' ? names.length : /^\d+$/.test(seatsText) ? Number(seatsText) : NaN;
    const problems = [];
    const warnings = [];

    if (!family) problems.push('No family name.');
    else if (family.length > 80) problems.push('The family name is longer than 80 characters.');
    if (!names.length) problems.push('No names.');
    if (!Number.isInteger(seats) || seats < 1 || seats > 50) problems.push(`Seats “${seatsText}” is not a whole number from 1 to 50.`);

    const inRow = new Set();
    for (const name of names) {
      const key = nameKey(name);
      if (!key || name.length > NAME_MAX) problems.push(`“${name.slice(0, 40)}” is not a name that can be saved.`);
      else if (inRow.has(key)) problems.push(`${name} is listed twice in this row.`);
      else if (whoIsWhere.has(key)) problems.push(`${name} is already listed in ${whoIsWhere.get(key)}.`);
      inRow.add(key);
    }
    if (!problems.length) {
      for (const key of inRow) whoIsWhere.set(key, `row ${index + 2}, ${family}`);
      if (familyNames.has(nameKey(family))) warnings.push('A family with this name is already on the list.');
      familyNames.add(nameKey(family));
      if (names.length > seats) warnings.push('More names than seats.');
    }
    return { line: index + 2, family, names, seats: Number.isInteger(seats) ? seats : null, problems, warnings };
  });

  return { rows, ready: rows.filter((row) => !row.problems.length).length, flagged: rows.filter((row) => row.problems.length).length };
}

// Adds every row that has no problems, each with its own new PIN.
export async function commitImport(ctx, csv, admin) {
  const preview = await previewImport(csv);
  let added = 0;
  for (const row of preview.rows) {
    if (row.problems.length) continue;
    await createFamily(ctx, { name: row.family, people: row.names, seats: row.seats, note: '' }, admin, { how: ', from an uploaded list' });
    added++;
  }
  return { added, skipped: preview.flagged };
}
