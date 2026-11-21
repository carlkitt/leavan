// Fills an empty guest list with made-up families, for trying everything out before the real list is loaded.
//   npm run seed
// It refuses to run when the list already has families, so it can never touch real data.
import mongoose from 'mongoose';
import { loadConfig } from '../server/config.js';
import { nameKey } from '../server/lib/names.js';
import { Activity, Family, connect } from '../server/models.js';

const EXAMPLES = [
  { name: 'Reyes', people: ['Maria Reyes', 'Jose Reyes'], seats: 2, pin: '204816', sent: true },
  { name: 'Tan', people: ['Daniel Tan', 'Grace Tan', 'Lola Nena'], seats: 3, pin: '371905', sent: true, note: 'Thank you for travelling so far to be with us.' },
  { name: 'Cruz', people: ['Paolo Cruz'], seats: 1, pin: '560142', sent: true },
  { name: 'Santos', people: ['Ana Santos', 'Luis Santos'], seats: 2, pin: '918427', sent: true },
  { name: 'Garcia', people: ['Elena Garcia', 'Marco Garcia'], seats: 2, pin: '735096', sent: true },
  { name: 'Ramos', people: ['Mariel Ramos', 'Marco Ramos'], seats: 2, pin: '482613', sent: false },
];

const config = loadConfig();
await connect(config.mongoUri);

if (await Family.countDocuments()) {
  console.log('The guest list already has families, so nothing was added.');
} else {
  const now = new Date();
  for (const example of EXAMPLES) {
    const family = await Family.create({
      name: example.name,
      people: example.people.map((name) => ({ name, key: nameKey(name) })),
      seats: example.seats,
      note: example.note || '',
      pin: example.pin,
      sentAt: example.sent ? now : null,
      lastActivityAt: now,
    });
    await Activity.create({ at: now, who: 'Example data', type: 'family_added', text: `Family added with ${family.seats} ${family.seats === 1 ? 'seat' : 'seats'}`, family: family._id, familyName: family.name });
  }
  console.log(`Added ${EXAMPLES.length} example families. Try these PINs on the invitation:`);
  for (const example of EXAMPLES) console.log(`  ${example.pin.slice(0, 3)} ${example.pin.slice(3)}  ${example.name}, ${example.seats} ${example.seats === 1 ? 'seat' : 'seats'}`);
}

await mongoose.disconnect();
