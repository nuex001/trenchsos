import { randomInt, randomUUID } from 'node:crypto';

/**
 * Squads: private groups. You get in only with the invite code.
 * A member "calls" a token: every other member's phone rings with the token's
 * safety snapshot. Squad alerts (alerts.js, alert.squad) ring every member.
 *
 * squad: { id, name, code, ownerId, createdAt,
 *          members: [{ userId, joinedAt }],
 *          posts:   [{ id, authorId, mint, token, price, stats, note, ts }] }  newest first
 *
 * Never send userIds to other users: the app identifies people by username only.
 */
const squads = new Map(); // id -> squad

export const SQUAD_LIMITS = { name: 32, note: 140, perUser: 10, members: 50, posts: 100, callCooldownMs: 30_000 };
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const CODE_RE = /^[A-Z2-9]{8}$/;

export function squadsSnapshot() {
  return [...squads.values()];
}
export function restoreSquads(list) {
  for (const s of list ?? []) squads.set(s.id, s);
}

function newCode() {
  for (;;) {
    const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    if (![...squads.values()].some((s) => s.code === code)) return code;
  }
}

export class SquadError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const getSquad = (id) => squads.get(id) ?? null;
export const isMember = (squad, userId) => squad.members.some((m) => m.userId === userId);
export const memberIds = (squad) => squad.members.map((m) => m.userId);
export const squadsFor = (userId) =>
  [...squads.values()].filter((s) => isMember(s, userId)).sort((a, b) => lastActivity(b) - lastActivity(a));

const lastActivity = (s) => s.posts[0]?.ts ?? s.createdAt;

/** The squad, if `userId` belongs to it; otherwise a 404 (don't reveal it exists). */
export function memberSquad(id, userId) {
  const squad = squads.get(id);
  if (!squad || !isMember(squad, userId)) throw new SquadError(404, 'squad not found');
  return squad;
}

function cleanName(name) {
  const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (n.length < 2 || n.length > SQUAD_LIMITS.name) throw new SquadError(400, `name must be 2-${SQUAD_LIMITS.name} characters`);
  return n;
}

export function createSquad(user, name) {
  if (squadsFor(user.userId).length >= SQUAD_LIMITS.perUser) {
    throw new SquadError(409, `you can be in up to ${SQUAD_LIMITS.perUser} squads`);
  }
  const now = Date.now();
  const squad = {
    id: randomUUID(),
    name: cleanName(name),
    code: newCode(),
    ownerId: user.userId,
    createdAt: now,
    members: [{ userId: user.userId, joinedAt: now }],
    posts: [],
  };
  squads.set(squad.id, squad);
  return squad;
}

export function joinByCode(user, rawCode) {
  const code = String(rawCode ?? '').trim().toUpperCase();
  const squad = CODE_RE.test(code) ? [...squads.values()].find((s) => s.code === code) : null;
  if (!squad) throw new SquadError(404, 'invite code not found');
  if (isMember(squad, user.userId)) return squad;
  if (squad.members.length >= SQUAD_LIMITS.members) throw new SquadError(409, 'squad is full');
  if (squadsFor(user.userId).length >= SQUAD_LIMITS.perUser) {
    throw new SquadError(409, `you can be in up to ${SQUAD_LIMITS.perUser} squads`);
  }
  squad.members.push({ userId: user.userId, joinedAt: Date.now() });
  return squad;
}

/** Leave. The owner leaving hands the squad to the longest-standing member; the last one out deletes it. */
export function leaveSquad(squad, userId) {
  squad.members = squad.members.filter((m) => m.userId !== userId);
  if (!squad.members.length) {
    squads.delete(squad.id);
    return null;
  }
  if (squad.ownerId === userId) squad.ownerId = squad.members[0].userId;
  return squad;
}

export function removeMember(squad, ownerId, targetUserId) {
  if (squad.ownerId !== ownerId) throw new SquadError(403, 'only the squad owner can remove members');
  if (targetUserId === ownerId) throw new SquadError(400, 'use leave to remove yourself');
  squad.members = squad.members.filter((m) => m.userId !== targetUserId);
}

export function renameSquad(squad, ownerId, name) {
  if (squad.ownerId !== ownerId) throw new SquadError(403, 'only the squad owner can rename it');
  squad.name = cleanName(name);
}

/** New invite code; the old one stops working. */
export function resetCode(squad, ownerId) {
  if (squad.ownerId !== ownerId) throw new SquadError(403, 'only the squad owner can reset the code');
  squad.code = newCode();
}

export function deleteSquad(squad, ownerId) {
  if (squad.ownerId !== ownerId) throw new SquadError(403, 'only the squad owner can delete it');
  squads.delete(squad.id);
}

/** Throws if this member called in this squad too recently. */
export function checkCallCooldown(squad, userId) {
  const last = squad.posts.find((p) => p.authorId === userId);
  const wait = last ? SQUAD_LIMITS.callCooldownMs - (Date.now() - last.ts) : 0;
  if (wait > 0) throw new SquadError(429, `wait ${Math.ceil(wait / 1000)}s before calling again`);
}

export function addPost(squad, post) {
  const note = typeof post.note === 'string' ? post.note.trim().slice(0, SQUAD_LIMITS.note) : '';
  const full = { id: randomUUID(), ts: Date.now(), ...post, note };
  squad.posts.unshift(full);
  squad.posts.length = Math.min(squad.posts.length, SQUAD_LIMITS.posts);
  return full;
}

/** What a member sees. `nameOf(userId)` → username. */
export function publicSquad(squad, viewerId, nameOf, { posts = true } = {}) {
  const shape = {
    id: squad.id,
    name: squad.name,
    code: squad.code,
    createdAt: squad.createdAt,
    isOwner: squad.ownerId === viewerId,
    memberCount: squad.members.length,
    members: squad.members.map((m) => ({
      username: nameOf(m.userId),
      isOwner: m.userId === squad.ownerId,
      you: m.userId === viewerId,
      joinedAt: m.joinedAt,
    })),
    lastPost: squad.posts[0] ? publicPost(squad.posts[0], viewerId, nameOf) : null,
  };
  if (posts) shape.posts = squad.posts.map((p) => publicPost(p, viewerId, nameOf));
  return shape;
}

export function publicPost(p, viewerId, nameOf) {
  const { authorId, ...rest } = p;
  return { ...rest, author: nameOf(authorId), you: authorId === viewerId };
}
