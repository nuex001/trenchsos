import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Persistence for the in-memory state (users, sessions, alerts, events, squads).
 * The server keeps everything in memory for speed (price ticks check alerts
 * thousands of times a minute) and writes changes here, debounced.
 *
 *   MONGODB_URI set → MongoDB: one collection per kind, one document per item.
 *                     Only documents that changed since the last write are sent.
 *   otherwise       → data.json (local dev).
 *
 * Single process only: two servers on one database would overwrite each other.
 */

// snapshot key → collection, and how items get a stable _id.
const COLLECTIONS = {
  users: { id: (u) => u.userId },
  alerts: { id: (a) => a.id },
  squads: { id: (s) => s.id },
  sessions: { pair: true }, // [hash, session]
  events: { pair: true }, // [userId, list]
};

const FILE = process.env.DATA_FILE ?? fileURLToPath(new URL('./data.json', import.meta.url));
const URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB ?? 'trenchsos';

let db = null;
let client = null;
let timer = null;
let snapshotFn = null;
let writing = Promise.resolve();
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 60_000;
let retryDelay = RETRY_MIN_MS;
const saved = new Map(); // `${collection}:${_id}` → hash of what the database holds

export const storeKind = URI ? `mongodb (${DB_NAME})` : 'data.json';
// Hosted containers lose local files on every deploy/restart: everything would vanish.
if (!URI && process.env.NODE_ENV === 'production') {
  console.warn('WARNING: MONGODB_URI is not set; data.json does not survive restarts on a host.');
}

const hash = (doc) => createHash('sha1').update(JSON.stringify(doc)).digest('base64');

function toDocs(snapshot) {
  const out = {};
  for (const [name, spec] of Object.entries(COLLECTIONS)) {
    out[name] = (snapshot[name] ?? []).map((item) =>
      spec.pair ? { _id: item[0], value: item[1] } : { _id: spec.id(item), value: item },
    );
  }
  return out;
}

/** Read everything at startup. Returns the snapshot shape, or null when empty. */
export async function load() {
  if (!URI) {
    try {
      return JSON.parse(readFileSync(FILE, 'utf8'));
    } catch {
      return null;
    }
  }
  const { MongoClient } = await import('mongodb');
  client = new MongoClient(URI, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  db = client.db(DB_NAME);
  const data = {};
  for (const [name, spec] of Object.entries(COLLECTIONS)) {
    const docs = await db.collection(name).find().toArray();
    for (const d of docs) saved.set(`${name}:${d._id}`, hash(d.value));
    data[name] = docs.map((d) => (spec.pair ? [d._id, d.value] : d.value));
  }
  return data;
}

async function writeMongo(snapshot) {
  const next = toDocs(snapshot);
  const live = new Set();
  for (const [name, docs] of Object.entries(next)) {
    const ops = [];
    for (const doc of docs) {
      const key = `${name}:${doc._id}`;
      live.add(key);
      const h = hash(doc.value);
      if (saved.get(key) === h) continue;
      ops.push({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true }, key, h });
    }
    for (const key of saved.keys()) {
      if (key.startsWith(`${name}:`) && !live.has(key)) {
        ops.push({ deleteOne: { filter: { _id: key.slice(name.length + 1) } }, key, h: null });
      }
    }
    if (!ops.length) continue;
    await db.collection(name).bulkWrite(
      ops.map(({ key: _k, h: _h, ...op }) => op),
      { ordered: false },
    );
    for (const { key, h } of ops) (h ? saved.set(key, h) : saved.delete(key));
  }
}

function writeFile(snapshot) {
  const tmp = `${FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(snapshot));
  renameSync(tmp, FILE);
}

/** Write now (queued behind any write in progress). */
export function flush() {
  clearTimeout(timer);
  timer = null;
  if (!snapshotFn) return writing;
  const snapshot = snapshotFn();
  writing = writing
    .then(() => (db ? writeMongo(snapshot) : writeFile(snapshot)))
    .then(() => {
      if (retryDelay > RETRY_MIN_MS) console.log('save recovered');
      retryDelay = RETRY_MIN_MS;
    })
    .catch((e) => {
      // Network blip (DNS, Atlas failover): retry on our own, backing off, so a
      // change isn't stuck unsaved until something else changes.
      console.error(`save failed: ${e.message} (retrying in ${retryDelay / 1000}s)`);
      if (!timer) timer = setTimeout(flush, retryDelay);
      retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
    });
  return writing;
}

// Debounced: many changes in a burst become one write.
export function scheduleSave(snapshot) {
  snapshotFn = snapshot;
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}

/** Write anything pending and close (on shutdown). */
export async function closeStore() {
  await flush();
  await client?.close();
}
