// Takes a backup of the guest list now and saves a copy as a file on this computer.
//   npm run backup
// The server also takes one by itself every evening and keeps 30 days of them in the database.
// Point MONGODB_URI at the live database to pull a copy down from the host.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { ROOT, loadConfig } from '../server/config.js';
import { connect } from '../server/models.js';
import { readBackup, writeBackup } from '../server/services/jobs.js';

const config = loadConfig();
await connect(config.mongoUri);
const { day } = await writeBackup({ config, now: () => new Date() });
const folder = path.join(ROOT, 'backups');
const file = path.join(folder, `guest-list-${day}.json.gz`);
await mkdir(folder, { recursive: true });
await writeFile(file, await readBackup(day));
console.log(`Backup for ${day} kept in the database, and a copy written to ${file}`);
await mongoose.disconnect();
