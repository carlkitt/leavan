import { existsSync } from 'node:fs';
import mongoose from 'mongoose';
import { createApp, createContext } from './app.js';
import { loadConfig } from './config.js';
import { Admin, connect, getSettings } from './models.js';
import { ensureOwners } from './services/auth.js';
import { startJobs } from './services/jobs.js';

const config = loadConfig();

try {
  await connect(config.mongoUri);
} catch (err) {
  console.error(`Could not reach MongoDB at ${config.mongoUri.replace(/\/\/[^@/]*@/, '//***@')}\n${err.message}`);
  console.error('Start MongoDB, or set MONGODB_URI to a database you can reach.');
  process.exit(1);
}

await getSettings();
await ensureOwners(config.ownerEmails);

const ctx = createContext(config);
const app = createApp(ctx);
const stopJobs = startJobs(ctx);

const server = app.listen(config.port, async () => {
  const admins = await Admin.countDocuments();
  if (config.serveFrontend && existsSync(config.frontendDir)) {
    console.log(`Invitation  ${config.publicUrl}`);
    console.log(`Dashboard   ${config.publicUrl}/admin`);
  } else {
    console.log(`Guest list service listening on port ${config.port}. The front end is at ${config.publicUrl}`);
  }
  if (!admins) console.log('No admins yet. Put your Google email in OWNER_EMAILS and restart, or run: npm run add-admin -- you@gmail.com "Your name" owner');
  if (!config.googleSignIn) {
    console.log(
      config.devLogin
        ? 'Google sign-in is not set up. Local sign-in is on (ALLOW_DEV_LOGIN): fine on your own computer, never on the public site.'
        : 'Google sign-in is not set up, so nobody can sign in to the dashboard. See README.md.'
    );
  }
});

async function stop() {
  stopJobs();
  server.close();
  await mongoose.disconnect();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
