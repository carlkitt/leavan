import mongoose from 'mongoose';

const { Schema } = mongoose;

/* A person on a family's list. `key` is the name flattened for comparing. */
const personSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    key: { type: String, required: true },
  },
  { _id: false }
);

/* The reply that counts for a family: its newest one. Every reply is also kept in Reply. */
const currentReplySchema = new Schema(
  {
    count: { type: Number, required: true, min: 0 },
    names: { type: [String], default: [] },
    at: { type: Date, required: true },
    source: { type: String, enum: ['invitation', 'admin'], required: true },
    by: { type: String, default: null }, // the admin who entered it
    reviewed: { type: Boolean, default: false }, // an admin has looked at an unfamiliar name
  },
  { _id: false }
);

const familySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    people: { type: [personSchema], validate: [(v) => v.length > 0, 'A family needs at least one name.'] },
    seats: { type: Number, required: true, min: 1, max: 50, validate: [Number.isInteger, 'Seats must be a whole number.'] },
    note: { type: String, default: '', maxlength: 120 }, // the personal line on their card
    // Kept readable because admins must be able to send it again. It is never sent to the invitation page.
    pin: { type: String, required: true, match: /^\d{6}$/ },
    sentAt: { type: Date, default: null },
    pinFirstUsedAt: { type: Date, default: null },
    pinLastUsedAt: { type: Date, default: null },
    locked: { type: Boolean, default: false },
    lockedAt: { type: Date, default: null },
    unlockedAt: { type: Date, default: null },
    reply: { type: currentReplySchema, default: null },
    needsReply: { type: Boolean, default: false }, // seats were lowered below their reply, so it was cleared
    removedAt: { type: Date, default: null },
    removedBy: { type: String, default: null },
    lastActivityAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true }
);
// A PIN belongs to exactly one family. Removed families keep theirs so that restoring brings it back.
familySchema.index({ pin: 1 }, { unique: true });
familySchema.index({ removedAt: 1 });

const replySchema = new Schema({
  family: { type: Schema.Types.ObjectId, ref: 'Family', required: true, index: true },
  count: { type: Number, required: true, min: 0 },
  names: { type: [String], default: [] },
  seats: { type: Number, required: true }, // the family's seats when they replied
  at: { type: Date, required: true },
  source: { type: String, enum: ['invitation', 'admin'], required: true },
  by: { type: String, default: null },
});
replySchema.index({ at: -1 });

const activitySchema = new Schema({
  at: { type: Date, required: true },
  who: { type: String, required: true }, // an admin's name, "Guest", "From the invitation" or "System"
  type: { type: String, required: true },
  text: { type: String, required: true },
  family: { type: Schema.Types.ObjectId, ref: 'Family', default: null },
  familyName: { type: String, default: '' },
});
activitySchema.index({ family: 1, at: -1 });
activitySchema.index({ at: -1 });

/* One line per PIN typed. Used only to limit wrong tries, and cleared after 30 days. */
const pinTrySchema = new Schema({
  at: { type: Date, required: true },
  device: { type: String, required: true }, // a scrambled mark of the device, never its address
  ok: { type: Boolean, required: true },
  family: { type: Schema.Types.ObjectId, default: null }, // the PIN's family, if it matched one
  near: { type: Schema.Types.ObjectId, default: null }, // the family whose PIN a wrong try was one slip away from
});
pinTrySchema.index({ at: 1 }, { expireAfterSeconds: 30 * 86_400 });
pinTrySchema.index({ near: 1, at: 1 });

/* How many wrong tries a device has made, and until when it must wait. */
const pinDeviceSchema = new Schema({
  _id: { type: String },
  misses: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  expiresAt: { type: Date, required: true },
});
pinDeviceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/* One set for the whole wedding. */
const settingsSchema = new Schema(
  {
    _id: { type: String, default: 'wedding' },
    deadline: { type: String, default: null }, // YYYY-MM-DD; replies close at the end of this day
    repliesOpen: { type: Boolean, default: true },
    contactName: { type: String, default: '', maxlength: 80 },
    contactNumber: { type: String, default: '', maxlength: 40 },
    messageTemplate: { type: String, default: '', maxlength: 600 },
    reminderDate: { type: String, default: null }, // when to remind the Owners to download and delete the data
    reminderSentAt: { type: Date, default: null },
    lastEveningRun: { type: String, default: null },
    lastSummaryAt: { type: Date, default: null },
    lastAlertAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const adminSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 200 },
    name: { type: String, default: '', trim: true, maxlength: 80 },
    role: { type: String, enum: ['owner', 'helper'], default: 'helper' },
    notify: { type: String, enum: ['every', 'daily', 'never'], default: 'daily' },
  },
  { timestamps: true }
);
adminSchema.index({ email: 1 }, { unique: true });

const sessionSchema = new Schema({
  _id: { type: String }, // a hash of the cookie, so the cookie itself is never stored
  admin: { type: Schema.Types.ObjectId, ref: 'Admin', required: true, index: true },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/* One backup per day, named by its date and kept for 30 days. Stored here because a host's own disk is wiped on every restart. */
const backupSchema = new Schema({
  _id: { type: String }, // YYYY-MM-DD
  madeAt: { type: Date, required: true },
  data: { type: Buffer, required: true }, // the guest list as compressed JSON
});

export const Family = mongoose.model('Family', familySchema);
export const Reply = mongoose.model('Reply', replySchema);
export const Activity = mongoose.model('Activity', activitySchema);
export const PinTry = mongoose.model('PinTry', pinTrySchema);
export const PinDevice = mongoose.model('PinDevice', pinDeviceSchema);
export const Settings = mongoose.model('Settings', settingsSchema);
export const Admin = mongoose.model('Admin', adminSchema);
export const Session = mongoose.model('Session', sessionSchema);
export const Backup = mongoose.model('Backup', backupSchema);

// What a backup holds: the guest list and everything said about it. Sign-ins and PIN tries are left out.
export const BACKED_UP = { families: Family, replies: Reply, activities: Activity, settings: Settings, admins: Admin };

export async function connect(uri) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  // Build the indexes before the first request: the PIN and admin rules depend on them.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  return mongoose.connection;
}

export async function getSettings() {
  return Settings.findOneAndUpdate({ _id: 'wedding' }, {}, { upsert: true, returnDocument: 'after' }).lean();
}
