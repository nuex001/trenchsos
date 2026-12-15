import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';

// user: { userId, wallet, verifiedAt, username, credits, history: [{ id, label, amount, at }],
//         devices: [{ token, platform, sound, caps, updatedAt }] }
const users = new Map();
const usedSignatures = new Set(); // replay protection

export const APP_DOMAIN = process.env.APP_DOMAIN ?? 'trenchsos.app';
const MAX_MESSAGE_AGE_MS = 10 * 60_000;

export const PACKS = {
  starter: { credits: 10, price: '0.05 SOL' },
  trader: { credits: 50, price: '0.2 SOL' },
};

export function usersSnapshot() {
  return [...users.values()];
}
export function restoreUsers(list) {
  for (const u of list) users.set(u.userId, { devices: [], username: null, ...u });
}

/** A fresh account for a wallet signing in for the first time. */
export function newUser() {
  return getUser(randomUUID());
}

export function getUser(userId) {
  let u = users.get(userId);
  if (!u) {
    u = { userId, wallet: null, verifiedAt: 0, username: null, credits: 0, history: [], devices: [] };
    users.set(userId, u);
  }
  return u;
}

// ── sessions ──────────────────────────────────────────────
// Issued after a verified wallet signature; the app sends it as
// `Authorization: Bearer <token>`. Only a SHA-256 of each token is stored, so
// the data file can't be used to log in.
const sessions = new Map(); // sha256(token) -> { userId, createdAt, lastUsed }
const SESSION_TTL_MS = 90 * 24 * 60 * 60_000; // sliding: each use extends it
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export function createSession(user) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  sessions.set(hashToken(token), { userId: user.userId, createdAt: now, lastUsed: now });
  return token;
}

/** The user a bearer token belongs to, or null if missing/expired/unknown. */
export function userForToken(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const key = hashToken(token);
  const s = sessions.get(key);
  if (!s) return null;
  const now = Date.now();
  if (now - s.lastUsed > SESSION_TTL_MS || !users.has(s.userId)) {
    sessions.delete(key);
    return null;
  }
  s.lastUsed = now;
  return users.get(s.userId);
}

export const endSession = (token) => sessions.delete(hashToken(String(token ?? '')));

/** Sign-in moved one account into another: its sessions follow. */
function moveSessions(fromId, toId) {
  for (const s of sessions.values()) if (s.userId === fromId) s.userId = toId;
}

export const sessionsSnapshot = () => [...sessions.entries()];
export function restoreSessions(list) {
  for (const [key, s] of list ?? []) sessions.set(key, s);
}

export const findUser = (userId) => users.get(userId) ?? null;
export const findByWallet = (wallet) => [...users.values()].find((u) => u.wallet === wallet && u.verifiedAt) ?? null;
export const usernameOf = (userId) => users.get(userId)?.username ?? 'unknown';

/**
 * Wallet sign-in on a fresh install (new anonymous userId) for a wallet that
 * already has an account: fold the new record into the existing one and drop
 * it. The caller moves alerts/squads and the app switches to `into.userId`.
 */
export function mergeUser(from, into) {
  into.credits += from.credits;
  into.history = [...from.history, ...into.history].sort((a, b) => b.at - a.at).slice(0, 100);
  for (const d of from.devices) addDevice(into, d.token, d.platform, d.sound, d.caps);
  moveSessions(from.userId, into.userId);
  users.delete(from.userId);
}

// ── usernames ─────────────────────────────────────────────
// 3-20 chars, a-z 0-9 _, unique ignoring case. Stored lowercase.
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const RESERVED = new Set(['admin', 'administrator', 'trenchsos', 'support', 'moderator', 'mod', 'system', 'official', 'team', 'help', 'root', 'null', 'undefined', 'you']);

/** Why `raw` can't be `user`'s username, or null if it can. */
export function usernameProblem(raw, user = null) {
  const name = String(raw ?? '').trim().toLowerCase();
  if (!USERNAME_RE.test(name)) return 'use 3-20 letters, numbers or _';
  if (RESERVED.has(name)) return 'that name is reserved';
  const owner = [...users.values()].find((u) => u.username === name);
  if (owner && owner !== user) return 'that username is taken';
  return null;
}

export function setUsername(user, raw) {
  const problem = usernameProblem(raw, user);
  if (problem) throw Object.assign(new Error(problem), { status: problem.includes('taken') ? 409 : 400 });
  user.username = String(raw).trim().toLowerCase();
}

export function addCredits(user, amount, label) {
  user.credits += amount;
  user.history.unshift({ id: randomUUID(), label, amount, at: Date.now() });
  user.history = user.history.slice(0, 100);
}

// ── push devices ──────────────────────────────────────────
const MAX_DEVICES = 5;

/** Register (or refresh) a push token. A token belongs to one user only. */
export function addDevice(user, token, platform, sound = 'default', caps = []) {
  for (const other of users.values()) {
    if (other !== user) other.devices = other.devices.filter((d) => d.token !== token);
  }
  user.devices = [
    { token, platform, sound, caps, updatedAt: Date.now() },
    ...user.devices.filter((d) => d.token !== token),
  ].slice(0, MAX_DEVICES);
}

export function removeDevices(user, tokens) {
  user.devices = user.devices.filter((d) => !tokens.includes(d.token));
}

// ── signature verification ────────────────────────────────
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Decode(s) {
  let n = 0n;
  for (const c of s) {
    const v = B58.indexOf(c);
    if (v < 0) throw new Error('bad base58');
    n = n * 58n + BigInt(v);
  }
  const bytes = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of s) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Buffer.from(bytes);
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/**
 * Checks that `signatureB64` is `address`'s ed25519 signature over `messageB64`,
 * and that the message is ours, names this wallet, is recent and unused.
 * Returns the decoded message text. Throws with a user-facing reason.
 */
export function verifyWalletMessage({ address, messageB64, signatureB64 }) {
  if (typeof address !== 'string' || typeof messageB64 !== 'string' || typeof signatureB64 !== 'string') {
    throw new Error('missing address, message or signature');
  }
  const pub = base58Decode(address);
  if (pub.length !== 32) throw new Error('bad wallet address');
  const message = Buffer.from(messageB64, 'base64');
  const signature = Buffer.from(signatureB64, 'base64');
  if (signature.length !== 64) throw new Error('bad signature');

  const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, pub]), format: 'der', type: 'spki' });
  if (!verify(null, message, key, signature)) throw new Error('signature does not match wallet');

  const text = message.toString('utf8');
  if (!text.startsWith(`${APP_DOMAIN} wants you to`)) throw new Error('message is not for this app');
  if (!text.includes(address)) throw new Error('message does not name this wallet');
  const issued = Date.parse(text.match(/Issued At: (\S+)/)?.[1] ?? '');
  if (!Number.isFinite(issued) || Math.abs(Date.now() - issued) > MAX_MESSAGE_AGE_MS) {
    throw new Error('message expired, sign again');
  }
  if (usedSignatures.has(signatureB64)) throw new Error('signature already used');
  usedSignatures.add(signatureB64);
  return text;
}
