// Puts the guest list back as it was in a backup. Everything saved since that backup is replaced.
//   npm run restore                             lists the backups kept in the database
//   npm run restore -- 2026-11-20 --yes         restores the backup of that day
//   npm run restore -- backups/guest-list-2026-11-20.json.gz --yes    restores from a file
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { loadConfig } from '../server/config.js';
import { Backup, connect } from '../server/models.js';
import { readBackup, restoreBackup } from '../server/services/jobs.js';

const args = process.argv.slice(2);
const source = args.find((arg) => !arg.startsWith('--'));

await connect(loadConfig().mongoUri);
try {
  if (!source) {
    const kept = await Backup.find({}, { _id: 1, madeAt: 1 }).sort({ _id: -1 }).lean();
    console.log(kept.length ? `Backups kept in the database:\n${kept.map((b) => `  ${b._id}`).join('\n')}` : 'There are no backups in the database yet.');
    console.log('\nTo restore one: npm run restore -- <date or file> --yes');
  } else {
    const isDay = /^\d{4}-\d{2}-\d{2}$/.test(source);
    const packed = isDay ? await readBackup(source) : existsSync(source) ? await readFile(source) : null;
    if (!packed) {
      console.error(isDay ? `There is no backup for ${source}.` : `There is no file at ${source}.`);
      process.exitCode = 1;
    } else if (!args.includes('--yes')) {
      console.error(`This replaces the families, replies, history, settings and admins with the backup ${source}.`);
      console.error('Run the same command again with --yes at the end to go ahead.');
      process.exitCode = 1;
    } else {
      console.log(`Restored from ${source}:`, await restoreBackup(packed));
    }
  }
} finally {
  await mongoose.disconnect();
}
