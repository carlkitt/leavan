// Approves a Google account for the dashboard.
//   npm run add-admin -- lea@gmail.com "Lea" owner
//   npm run add-admin -- coordinator@gmail.com "Bea" helper
import mongoose from 'mongoose';
import { loadConfig } from '../server/config.js';
import { Admin, connect } from '../server/models.js';

const [email = '', name = '', role = 'helper'] = process.argv.slice(2);

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name.trim() || !['owner', 'helper'].includes(role)) {
  console.error('Usage: npm run add-admin -- <google email> "<name>" <owner|helper>');
  process.exit(1);
}

await connect(loadConfig().mongoUri);
await Admin.updateOne({ email: email.toLowerCase() }, { $set: { name: name.trim(), role }, $setOnInsert: { notify: 'daily' } }, { upsert: true });
console.log(`${name.trim()} <${email.toLowerCase()}> can now sign in as ${role === 'owner' ? 'an Owner' : 'a Helper'}.`);
await mongoose.disconnect();
