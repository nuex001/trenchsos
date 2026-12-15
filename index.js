import 'dotenv/config';
import express from 'express';
import { getTokenCard, getPriceOnce, getPrices, UpstreamError } from './coingecko.js';
import { PriceFeed } from './priceFeed.js';
import { createLive } from './live.js';
import {
  addAlert,
  alertsFor,
  alertsForSquad,
  eventsFor,
  findDuplicate,
  getAlert,
  onPrice,
  publicAlert,
  recordEventFor,
  removeAlert,
  restore,
  save,
  testFire,
} from './alerts.js';
import {
  addCredits,
  addDevice,
  APP_DOMAIN,
  createSession,
  endSession,
  findByWallet,
  findUser,
  newUser,
  PACKS,
  removeDevices,
  setUsername,
  usernameOf,
  usernameProblem,
  userForToken,
  verifyWalletMessage,
} from './users.js';
import { ALERT_SOUNDS, pushLastError, pushStatus, sendAlertPush, sendSquadCallPush } from './push.js';
import { closeStore, storeKind } from './store.js';
import {
  addPost,
  checkCallCooldown,
  createSquad,
  deleteSquad,
  getSquad,
  joinByCode,
  leaveSquad,
  memberIds,
  memberSquad,
  publicPost,
  publicSquad,
  removeMember,
  renameSquad,
  resetCode,
  SquadError,
  squadsFor,
} from './squads.js';

const FREE_LIMIT = 5;
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/; // base58
const ALLOW_TEST_FIRE = process.env.ALLOW_TEST_FIRE !== 'false';

if (!process.env.CG_API_KEY) {
  console.error('CG_API_KEY is missing from server/.env');
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => {
  // The app is native, but this keeps Expo web / local tools working.
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// Deliver a firing on every channel at once:
//  - FCM push: reaches the phone even when the app is closed or asleep.
//  - live socket: opens the alarm instantly if the app is on screen.
//  - /api/events: kept so the app catches up on anything it missed.
// The app dedupes by event timestamp, so getting it twice is harmless.
// A squad alert rings every current member of the squad.
function deliver(alert, evt) {
  const squad = alert.squad ? getSquad(alert.squad.id) : null;
  const recipients = new Set([alert.userId, ...(squad ? memberIds(squad) : [])]);
  let sockets = 0;
  for (const userId of recipients) {
    if (userId !== alert.userId) recordEventFor(userId, evt); // the owner's copy is recorded by alerts.js
    sockets += live.sendToUser(userId, { type: 'alert_fired', event: evt });
  }
  void pushTo([...recipients], (devices) => sendAlertPush(devices, evt)).then(({ sent, total }) =>
    console.log(
      'FIRE',
      evt.token?.symbol ?? evt.mint,
      `${evt.movePct.toFixed(2)}%`,
      squad ? `(squad ${squad.name}, ${recipients.size} members)` : '',
      `→ push ${sent}/${total}, socket ${sockets}`,
    ),
  );
}

/** Push to several users' devices; forget tokens FCM says are dead. */
async function pushTo(userIds, send) {
  let sent = 0;
  let total = 0;
  let pruned = false;
  await Promise.all(
    userIds.map(async (userId) => {
      const user = findUser(userId);
      if (!user?.devices.length) return;
      total += user.devices.length;
      const r = await send(user.devices);
      sent += r.sent;
      if (r.dead.length) {
        removeDevices(user, r.dead);
        pruned = true;
      }
    }),
  );
  if (pruned) save();
  return { sent, total };
}

// Live prices: one CoinGecko WebSocket. Every tick checks alerts and is
// forwarded to apps watching that mint.
const feed = new PriceFeed((mint, price, ts, quote) => {
  onPrice(mint, price, ts, deliver);
  live.broadcastPrice(mint, quote);
});
const live = createLive(feed, (token) => userForToken(token)?.userId ?? null);
for (const a of await restore()) feed.retain(a.mint);
feed.connect();

/**
 * Reference price for a new alert, from the same stream that will trigger it.
 * Mixing sources (REST aggregate vs one pool on the stream) can fire an alert
 * on the gap between them, which is common on thin pump.fun tokens.
 * Caller must have retained the mint so the stream is subscribed.
 */
async function referencePrice(mint) {
  const now = feed.quote(mint);
  if (now) return now.price;
  // A token the stream just subscribed to can take seconds to tick: ask REST at
  // the same time and use whichever answers first.
  const stream = feed.waitForQuote(mint).then((q) => q?.price ?? null);
  const rest = getPriceOnce(mint).catch(() => null);
  const first = await Promise.race([stream, rest]);
  if (first != null) return first;
  return (await stream) ?? (await rest) ?? getPriceOnce(mint); // last call surfaces the real error
}

// ── helpers ────────────────────────────────────────────────
function upstream(res, e) {
  if (e instanceof UpstreamError && e.status === 404) return res.status(404).json({ error: 'token not found' });
  if (e instanceof UpstreamError && e.status === 429) return res.status(503).json({ error: 'rate limited, retry shortly' });
  console.error(e);
  return res.status(502).json({ error: 'market data unavailable' });
}

const bearer = (req) => req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? null;

/** The signed-in user, from the session token. Any userId in the request is ignored. */
function requireUser(req, res) {
  const user = userForToken(bearer(req));
  if (!user) {
    // A token that was sent but isn't known signs the app out: log it (never the token).
    if (bearer(req)) console.log(`AUTH rejected ${req.method} ${req.path}: session unknown or expired`);
    res.status(401).json({ error: 'sign in with your wallet', code: 'auth' });
    return null;
  }
  return user;
}

/** Squad features need a verified wallet and a username. */
function requireProfile(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (!user.wallet || !user.verifiedAt || !user.username) {
    res.status(403).json({ error: 'sign in with your wallet and pick a username first', code: 'profile' });
    return null;
  }
  return user;
}

/** Wrap a handler so SquadError / thrown statuses become JSON errors. */
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof SquadError || e.status) return res.status(e.status).json({ error: e.message });
    if (e instanceof UpstreamError) return upstream(res, e);
    console.error(e);
    res.status(500).json({ error: 'something went wrong' });
  }
};

function me(user) {
  const active = alertsFor(user.userId).length;
  return {
    userId: user.userId,
    wallet: user.wallet,
    username: user.username,
    verified: Boolean(user.wallet && user.verifiedAt),
    credits: user.credits,
    freeLimit: FREE_LIMIT,
    freeLeft: Math.max(0, FREE_LIMIT - active),
    history: user.history,
    domain: APP_DOMAIN,
    pushDevices: user.devices.length,
    pushEnabled: pushStatus.startsWith('on'),
  };
}

// ── routes ────────────────────────────────────────────────
app.get('/api', (req, res) => {
  res.send('HOLA TRENCH SOS');
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    priceStream: feed.healthy ? 'live' : 'reconnecting',
    push: pushStatus,
    pushError: pushLastError,
    store: storeKind,
    watching: feed.refs.size,
    appConnections: live.connections,
  });
});

// Card: one call, cached and deduplicated.
app.get('/api/cards', async (req, res) => {
  const { mint } = req.query;
  if (typeof mint !== 'string' || !MINT_RE.test(mint)) {
    return res.status(400).json({ error: 'invalid mint' });
  }
  try {
    res.json(await getTokenCard(mint));
  } catch (e) {
    upstream(res, e);
  }
});

// Batch quotes: /api/prices?mints=a,b,c
app.get('/api/prices', async (req, res) => {
  const mints = String(req.query.mints ?? '')
    .split(',')
    .filter((m) => MINT_RE.test(m))
    .slice(0, 60);
  try {
    // Serve from the live stream where we can; REST only for mints it doesn't cover yet.
    const out = {};
    const missing = [];
    for (const m of mints) {
      const q = feed.quote(m);
      if (q) out[m] = { price: q.price, change24h: q.change24h };
      else missing.push(m);
    }
    res.json({ ...out, ...(missing.length ? await getPrices(missing) : {}) });
  } catch (e) {
    upstream(res, e);
  }
});

app.get('/api/me', (req, res) => {
  const user = requireUser(req, res);
  if (user) res.json(me(user));
});

// Wallet sign-in: verify the ed25519 signature, then issue a session token.
// The account is found by wallet only (a new wallet gets a new account), so a
// signature can never attach a wallet to somebody else's account.
app.post('/api/auth/verify', (req, res) => {
  const { address, message, signature } = req.body ?? {};
  try {
    verifyWalletMessage({ address, messageB64: message, signatureB64: signature });
  } catch (e) {
    return res.status(401).json({ error: e.message });
  }
  const account = findByWallet(address) ?? newUser();
  account.wallet = address;
  account.verifiedAt = Date.now();
  const sessionToken = createSession(account);
  save();
  res.json({ ...me(account), sessionToken });
});

app.post('/api/auth/logout', (req, res) => {
  endSession(bearer(req));
  save();
  res.status(204).end();
});

// ── profile ────────────────────────────────────────────────
app.get('/api/usernames/check', (req, res) => {
  const user = userForToken(bearer(req));
  const problem = usernameProblem(req.query.name, user);
  res.json({ available: !problem, reason: problem });
});

app.post(
  '/api/profile/username',
  handle((req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!user.wallet || !user.verifiedAt) {
      return res.status(403).json({ error: 'sign in with your wallet first', code: 'profile' });
    }
    setUsername(user, req.body.username);
    save();
    res.json(me(user));
  }),
);

// Credit pack: the wallet signs the purchase message; we verify it and add credits.
// NOTE: no SOL moves yet. Replace with a signed transfer + on-chain check for production.
app.post('/api/credits/purchase', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const { packId, address, message, signature } = req.body;
  const pack = PACKS[packId];
  if (!pack) return res.status(400).json({ error: 'unknown pack' });
  let text;
  try {
    text = verifyWalletMessage({ address, messageB64: message, signatureB64: signature });
  } catch (e) {
    return res.status(401).json({ error: e.message });
  }
  if (!text.includes(`buy ${pack.credits} alert credits`)) {
    return res.status(400).json({ error: 'signed message does not match this pack' });
  }
  if (!user.wallet) {
    user.wallet = address;
    user.verifiedAt = Date.now();
  }
  addCredits(user, pack.credits, `${pack.credits} credit pack`);
  save();
  res.json(me(user));
});

// What an app build can do natively (sent by the app; unknown values are dropped).
const DEVICE_CAPS = new Set(['fullscreen_alarm']);

// Push registration: the app sends its FCM device token after the user allows notifications.
app.post('/api/devices', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const { token, platform, sound, caps } = req.body;
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) {
    return res.status(400).json({ error: 'invalid push token' });
  }
  addDevice(
    user,
    token,
    platform === 'ios' ? 'ios' : 'android',
    ALERT_SOUNDS.has(sound) ? sound : 'default',
    Array.isArray(caps) ? caps.filter((c) => DEVICE_CAPS.has(c)) : [],
  );
  save();
  res.json(me(user));
});

app.delete('/api/devices', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const token = req.body?.token ?? req.query.token;
  removeDevices(user, token ? [token] : user.devices.map((d) => d.token));
  save();
  res.json(me(user));
});

app.get('/api/alerts', (req, res) => {
  const user = requireUser(req, res);
  if (user) res.json(alertsFor(user.userId).map(publicAlert));
});

// Create a % move alert.
app.post('/api/alerts', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const { mint, direction = 'either', deviceToken, squadId = null } = req.body;
  const thresholdPct = Number(req.body.thresholdPct);

  if (typeof mint !== 'string' || !MINT_RE.test(mint)) return res.status(400).json({ error: 'invalid mint' });
  if (!(thresholdPct > 0 && thresholdPct <= 100)) return res.status(400).json({ error: 'thresholdPct must be 0-100' });
  if (!['up', 'down', 'either'].includes(direction)) return res.status(400).json({ error: 'bad direction' });

  let squad = null;
  if (squadId) {
    if (!user.username) return res.status(403).json({ error: 'pick a username first', code: 'profile' });
    squad = getSquad(squadId);
    if (!squad || !memberIds(squad).includes(user.userId)) return res.status(404).json({ error: 'squad not found' });
  }

  // Dedupe: a repeated tap returns the existing alert.
  const dup = findDuplicate({ userId: user.userId, mint, thresholdPct, direction, squadId });
  if (dup) return res.status(200).json({ alert: publicAlert(dup), me: me(user) });

  const needsCredit = alertsFor(user.userId).length >= FREE_LIMIT;
  if (needsCredit && user.credits < 1) {
    return res.status(402).json({ error: `Free plan allows ${FREE_LIMIT} alerts. Add credits for more.`, code: 'quota' });
  }

  feed.retain(mint); // subscribe first so the stream can give us the reference price
  try {
    const [refPrice, card] = await Promise.all([referencePrice(mint), getTokenCard(mint).catch(() => null)]);
    const token = card
      ? { address: mint, name: card.name, symbol: card.symbol, imageUrl: card.imageUrl }
      : { address: mint, name: mint.slice(0, 6), symbol: mint.slice(0, 4) };
    if (needsCredit) addCredits(user, -1, `Alert armed · ${token.symbol}`);
    const alert = addAlert({
      userId: user.userId,
      mint,
      thresholdPct,
      direction,
      deviceToken,
      refPrice,
      token,
      paid: needsCredit,
      ...(squad ? { squad: { id: squad.id, name: squad.name, by: user.username } } : {}),
    });
    if (squad) live.sendToUsers(memberIds(squad), { type: 'squad_changed', squadId: squad.id });
    res.status(201).json({ alert: publicAlert(alert), me: me(user) });
  } catch (e) {
    feed.release(mint);
    upstream(res, e);
  }
});

app.delete('/api/alerts/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const existing = getAlert(req.params.id);
  // The creator, or the owner of the squad it rings, can remove it.
  const squad = existing?.squad ? getSquad(existing.squad.id) : null;
  const allowed = existing && (existing.userId === user.userId || squad?.ownerId === user.userId);
  if (existing && !allowed) return res.status(404).end();
  const alert = removeAlert(req.params.id);
  if (alert) feed.release(alert.mint);
  if (squad) live.sendToUsers(memberIds(squad), { type: 'squad_changed', squadId: squad.id });
  res.status(204).end();
});

// Demo helper: fire an alert now. Disable with ALLOW_TEST_FIRE=false.
app.post('/api/alerts/:id/test', (req, res) => {
  if (!ALLOW_TEST_FIRE) return res.status(404).end();
  const user = requireUser(req, res);
  if (!user) return;
  const alert = getAlert(req.params.id);
  if (!alert || alert.userId !== user.userId) return res.status(404).json({ error: 'alert not found' });
  const evt = testFire(alert.id, deliver);
  if (!evt) return res.status(409).json({ error: 'alert is not armed' });
  res.json(evt);
});

// Fired alerts since a timestamp. The app reads this once on (re)connect to catch up;
// live firings arrive over the /ws socket.
app.get('/api/events', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  res.json(eventsFor(user.userId, Number(req.query.since) || 0));
});

// ── squads ─────────────────────────────────────────────────
// Private groups joined by invite code. Members are shown by username only.

/** Drop alerts that ring `squadId`, optionally only those `userId` created. */
function dropSquadAlerts(squadId, userId = null) {
  for (const a of alertsForSquad(squadId)) {
    if (userId && a.userId !== userId) continue;
    removeAlert(a.id);
    feed.release(a.mint);
  }
}

function squadDetail(squad, viewer) {
  return {
    ...publicSquad(squad, viewer.userId, usernameOf),
    alerts: alertsForSquad(squad.id).map((a) => ({
      ...publicAlert(a),
      userId: undefined,
      by: usernameOf(a.userId),
      mine: a.userId === viewer.userId,
    })),
  };
}

const notifySquad = (squad, msg) => live.sendToUsers(memberIds(squad), msg);

app.get(
  '/api/squads',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    res.json(squadsFor(user.userId).map((s) => publicSquad(s, user.userId, usernameOf, { posts: false })));
  }),
);

app.post(
  '/api/squads',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = createSquad(user, req.body.name);
    save();
    res.status(201).json(squadDetail(squad, user));
  }),
);

app.post(
  '/api/squads/join',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = joinByCode(user, req.body.code);
    save();
    notifySquad(squad, { type: 'squad_changed', squadId: squad.id });
    res.json(squadDetail(squad, user));
  }),
);

app.get(
  '/api/squads/:id',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    res.json(squadDetail(memberSquad(req.params.id, user.userId), user));
  }),
);

app.post(
  '/api/squads/:id/rename',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = memberSquad(req.params.id, user.userId);
    renameSquad(squad, user.userId, req.body.name);
    save();
    notifySquad(squad, { type: 'squad_changed', squadId: squad.id });
    res.json(squadDetail(squad, user));
  }),
);

app.post(
  '/api/squads/:id/code',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = memberSquad(req.params.id, user.userId);
    resetCode(squad, user.userId);
    save();
    res.json(squadDetail(squad, user));
  }),
);

app.post(
  '/api/squads/:id/leave',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = memberSquad(req.params.id, user.userId);
    dropSquadAlerts(squad.id, user.userId);
    const remaining = leaveSquad(squad, user.userId);
    if (!remaining) dropSquadAlerts(squad.id);
    save();
    if (remaining) notifySquad(remaining, { type: 'squad_changed', squadId: squad.id });
    res.status(204).end();
  }),
);

app.delete(
  '/api/squads/:id/members/:username',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = memberSquad(req.params.id, user.userId);
    const target = squad.members.find((m) => usernameOf(m.userId) === String(req.params.username).toLowerCase());
    if (!target) return res.status(404).json({ error: 'not a member' });
    removeMember(squad, user.userId, target.userId);
    dropSquadAlerts(squad.id, target.userId);
    save();
    notifySquad(squad, { type: 'squad_changed', squadId: squad.id });
    live.sendToUser(target.userId, { type: 'squad_changed', squadId: squad.id });
    res.json(squadDetail(squad, user));
  }),
);

app.delete(
  '/api/squads/:id',
  handle((req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = memberSquad(req.params.id, user.userId);
    const members = memberIds(squad);
    deleteSquad(squad, user.userId);
    dropSquadAlerts(squad.id);
    save();
    live.sendToUsers(members, { type: 'squad_changed', squadId: squad.id });
    res.status(204).end();
  }),
);

// Call a token: post its safety snapshot to the squad and ring everyone else.
app.post(
  '/api/squads/:id/calls',
  handle(async (req, res) => {
    const user = requireProfile(req, res);
    if (!user) return;
    const squad = memberSquad(req.params.id, user.userId);
    const { mint, note } = req.body;
    if (typeof mint !== 'string' || !MINT_RE.test(mint)) return res.status(400).json({ error: 'invalid mint' });
    checkCallCooldown(squad, user.userId);

    const card = await getTokenCard(mint);
    const post = addPost(squad, {
      authorId: user.userId,
      mint,
      note,
      token: { address: mint, name: card.name, symbol: card.symbol, imageUrl: card.imageUrl },
      price: feed.quote(mint)?.price ?? card.priceUsd,
      stats: {
        liquidityUsd: card.liquidityUsd,
        marketCapUsd: card.marketCapUsd,
        change24hPct: card.change24hPct,
        top10Pct: card.top10Pct,
        holderCount: card.holderCount,
        mintAuthority: card.security?.mintAuthority ?? null,
        freezeAuthority: card.security?.freezeAuthority ?? null,
        honeypot: card.security?.honeypot ?? null,
      },
    });
    save();

    const others = memberIds(squad).filter((id) => id !== user.userId);
    for (const id of memberIds(squad)) {
      live.sendToUser(id, { type: 'squad_post', squadId: squad.id, post: publicPost(post, id, usernameOf) });
    }
    const shown = publicPost(post, null, usernameOf);
    void pushTo(others, (devices) => sendSquadCallPush(devices, squad, shown)).then(({ sent, total }) =>
      console.log('CALL', squad.name, card.symbol, `by @${user.username} → push ${sent}/${total}`),
    );
    res.status(201).json(publicPost(post, user.userId, usernameOf));
  }),
);

// Errors from body parsing. A phone that drops off a slow network mid-request
// ('request.aborted') is routine: one quiet line, not a stack trace.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err?.type === 'request.aborted') {
    console.log(`ABORTED ${req.method} ${req.path} (client disconnected after ${err.received}/${err.expected} bytes)`);
    return;
  }
  const status = err?.status ?? err?.statusCode ?? 500;
  if (status >= 500) console.error(err);
  if (!res.headersSent) res.status(status).json({ error: status >= 500 ? 'server error' : 'bad request' });
});

const PORT = Number(process.env.PORT ?? 5000);
// 0.0.0.0 so a phone on the same Wi-Fi can reach it.
const httpServer = app.listen(PORT, '0.0.0.0', () =>
  console.log(
    `trenchSOS server on :${PORT} (domain ${APP_DOMAIN}), app socket at /ws, push ${pushStatus}, store ${storeKind}`,
  ),
);
live.attach(httpServer);

// Hosts send SIGTERM on deploy/restart: write pending changes before exiting.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    console.log(`${signal}: saving and shutting down`);
    httpServer.close();
    void closeStore().finally(() => process.exit(0));
    setTimeout(() => process.exit(1), 8000).unref();
  });
}
