import { randomUUID } from 'node:crypto';
import { load, scheduleSave } from './store.js';
import { restoreSessions, restoreUsers, sessionsSnapshot, usersSnapshot } from './users.js';
import { restoreSquads, squadsSnapshot } from './squads.js';

// alert: { id, userId, mint, thresholdPct, direction, refPrice, deviceToken, token,
//          state: 'armed' | 'fired', firedAt, fireCount, lastPrice, paid, createdAt,
//          squad?: { id, name, by } }   squad alerts ring every member
const alerts = new Map();    // id -> alert
const byMint = new Map();    // mint -> Set of alert ids
const sentEvents = new Set(); // delivered eventIds (dedupe)
const events = new Map();    // userId -> recent fire events, newest last

const COOLDOWN_MS = 5 * 60_000;
const REARM_RATIO = 0.5;      // must recover to half the threshold before re-arming
const MAX_EVENTS = 100;

// ── persistence ────────────────────────────────────────────
export function snapshot() {
  return { alerts: [...alerts.values()], events: [...events.entries()], users: usersSnapshot(), squads: squadsSnapshot(), sessions: sessionsSnapshot() };
}
export const save = () => scheduleSave(snapshot);

export async function restore() {
  const data = await load();
  if (!data) return [];
  for (const a of data.alerts ?? []) index(a);
  for (const [userId, list] of data.events ?? []) {
    events.set(userId, list);
    for (const e of list) sentEvents.add(e.eventId);
  }
  restoreUsers(data.users ?? []);
  restoreSquads(data.squads ?? []);
  restoreSessions(data.sessions ?? []);
  return [...alerts.values()];
}

function index(alert) {
  alerts.set(alert.id, alert);
  if (!byMint.has(alert.mint)) byMint.set(alert.mint, new Set());
  byMint.get(alert.mint).add(alert.id);
}

// ── CRUD ───────────────────────────────────────────────────
export function addAlert(input) {
  const alert = {
    id: randomUUID(),
    state: 'armed',
    firedAt: 0,
    fireCount: 0,
    createdAt: Date.now(),
    lastPrice: input.refPrice,
    ...input,
  };
  index(alert);
  save();
  return alert;
}

export function getAlert(id) {
  return alerts.get(id) ?? null;
}

export function removeAlert(id) {
  const alert = alerts.get(id);
  if (!alert) return null;
  alerts.delete(id);
  // Its firings go too: catch-up must never replay an alarm for a deleted alert.
  for (const [userId, list] of events) {
    const kept = list.filter((e) => e.alertId !== id);
    if (kept.length !== list.length) events.set(userId, kept);
  }
  byMint.get(alert.mint)?.delete(id);
  if (byMint.get(alert.mint)?.size === 0) byMint.delete(alert.mint);
  save();
  return alert;
}

export function alertsFor(userId) {
  return [...alerts.values()].filter((a) => a.userId === userId).sort((a, b) => b.createdAt - a.createdAt);
}

export function findDuplicate({ userId, mint, thresholdPct, direction, squadId = null }) {
  return alertsFor(userId).find(
    (a) =>
      a.mint === mint && a.thresholdPct === thresholdPct && a.direction === direction && (a.squad?.id ?? null) === squadId,
  );
}

export function alertsForSquad(squadId) {
  return [...alerts.values()].filter((a) => a.squad?.id === squadId).sort((a, b) => b.createdAt - a.createdAt);
}

/** Account merge: move alerts and fire history from one userId to another. */
export function reassignUser(fromId, toId) {
  for (const a of alerts.values()) if (a.userId === fromId) a.userId = toId;
  const moved = events.get(fromId);
  if (moved) {
    events.set(toId, [...(events.get(toId) ?? []), ...moved].sort((a, b) => a.ts - b.ts).slice(-MAX_EVENTS));
    events.delete(fromId);
  }
}

// Catch-up only replays recent firings: an alarm from hours ago is noise.
const CATCH_UP_MS = 15 * 60_000;

export function eventsFor(userId, since = 0) {
  const from = Math.max(since, Date.now() - CATCH_UP_MS);
  return (events.get(userId) ?? []).filter((e) => e.ts > from && alerts.has(e.alertId));
}

/** Public shape sent to the app (no device token). */
export function publicAlert(a) {
  const { deviceToken, ...rest } = a;
  return rest;
}

// ── price handling ────────────────────────────────────────
/** Keep a firing in `userId`'s history so the app can catch up after being offline. */
export function recordEventFor(userId, evt) {
  const list = events.get(userId) ?? [];
  if (list.some((e) => e.eventId === evt.eventId)) return;
  list.push(evt);
  if (list.length > MAX_EVENTS) list.splice(0, list.length - MAX_EVENTS);
  events.set(userId, list);
}
const recordEvent = (alert, evt) => recordEventFor(alert.userId, evt);

export function onPrice(mint, price, ts, notify) {
  const now = Date.now();
  let changed = false;
  for (const id of byMint.get(mint) ?? []) {
    const a = alerts.get(id);
    a.lastPrice = price;
    const movePct = ((price - a.refPrice) / a.refPrice) * 100;

    const hit =
      a.direction === 'up' ? movePct >= a.thresholdPct
      : a.direction === 'down' ? movePct <= -a.thresholdPct
      : Math.abs(movePct) >= a.thresholdPct;

    if (a.state === 'armed' && hit) {
      a.state = 'fired';
      a.firedAt = now;
      a.fireCount += 1;
      changed = true;

      // Each firing gets its own ID, so a retried or repeated update can't send twice.
      const eventId = `${a.id}:${a.fireCount}`;
      if (!sentEvents.has(eventId)) {
        sentEvents.add(eventId);
        const evt = {
          eventId,
          alertId: a.id,
          mint,
          token: a.token,
          direction: a.direction,
          thresholdPct: a.thresholdPct,
          refPrice: a.refPrice,
          price,
          movePct,
          ts: now,
          ...(a.squad ? { squad: a.squad } : {}),
        };
        recordEvent(a, evt);
        notify(a, evt);
      }
    } else if (
      a.state === 'fired' &&
      Math.abs(movePct) < a.thresholdPct * REARM_RATIO &&
      now - a.firedAt >= COOLDOWN_MS
    ) {
      a.state = 'armed';
      a.refPrice = price; // the settled price becomes the new baseline
      changed = true;
    }
  }
  if (changed) save();
}

/**
 * Demo/QA helper: fire one alert as if the price had crossed its level,
 * without touching other users' alerts on the same mint.
 */
export function testFire(id, notify) {
  const a = alerts.get(id);
  if (!a || a.state !== 'armed') return null;
  const sign = a.direction === 'down' ? -1 : 1;
  const price = a.refPrice * (1 + (sign * (a.thresholdPct + 0.5)) / 100);
  const now = Date.now();
  a.state = 'fired';
  a.firedAt = now;
  a.fireCount += 1;
  a.lastPrice = price;
  const evt = {
    eventId: `${a.id}:${a.fireCount}`,
    alertId: a.id,
    mint: a.mint,
    token: a.token,
    direction: a.direction,
    thresholdPct: a.thresholdPct,
    refPrice: a.refPrice,
    price,
    movePct: ((price - a.refPrice) / a.refPrice) * 100,
    ts: now,
    test: true,
    ...(a.squad ? { squad: a.squad } : {}),
  };
  sentEvents.add(evt.eventId);
  recordEvent(a, evt);
  notify(a, evt);
  save();
  return evt;
}

export function watchedMints() {
  return [...byMint.keys()];
}
