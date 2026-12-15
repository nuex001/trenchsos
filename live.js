import { WebSocketServer, WebSocket } from 'ws';

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_WATCH = 50;

/**
 * App-facing WebSocket at /ws?token=<session token>.
 *
 * app → server  { type: 'watch', mints: string[] }   replace this connection's live-price set
 * server → app  { type: 'hello' }
 *               { type: 'price', mint, price, change24h, ts }
 *               { type: 'alert_fired', event }
 *               { type: 'squad_post', squadId, post }   a member called a token
 *               { type: 'squad_changed', squadId }      members/alerts/name changed: refetch
 *
 * Watched mints are retained on the CoinGecko feed while any app watches them.
 */
/** `authenticate(token)` → userId, or null to refuse the connection. */
export function createLive(feed, authenticate) {
  const wss = new WebSocketServer({ noServer: true });
  const byUser = new Map(); // userId -> Set<ws>
  const byMint = new Map(); // mint -> Set<ws>

  function unwatch(ws, mint) {
    byMint.get(mint)?.delete(ws);
    if (byMint.get(mint)?.size === 0) byMint.delete(mint);
    feed.release(mint);
  }

  function setWatch(ws, mints) {
    const next = new Set(mints.filter((m) => typeof m === 'string' && MINT_RE.test(m)).slice(0, MAX_WATCH));
    for (const mint of ws.watching) if (!next.has(mint)) unwatch(ws, mint);
    for (const mint of next) {
      if (ws.watching.has(mint)) continue;
      if (!byMint.has(mint)) byMint.set(mint, new Set());
      byMint.get(mint).add(ws);
      feed.retain(mint);
      // Send the last streamed price straight away so the app doesn't wait for the next tick.
      const q = feed.quote(mint);
      if (q) send(ws, { type: 'price', mint, price: q.price, change24h: q.change24h, ts: q.ts });
    }
    ws.watching = next;
  }

  function send(ws, msg) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  wss.on('connection', (ws, userId) => {
    ws.userId = userId;
    ws.watching = new Set();
    ws.alive = true;
    if (!byUser.has(userId)) byUser.set(userId, new Set());
    byUser.get(userId).add(ws);

    ws.on('pong', () => (ws.alive = true));
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.type === 'watch' && Array.isArray(msg.mints)) setWatch(ws, msg.mints);
    });
    ws.on('close', () => {
      for (const mint of ws.watching) unwatch(ws, mint);
      byUser.get(userId)?.delete(ws);
      if (byUser.get(userId)?.size === 0) byUser.delete(userId);
    });
    send(ws, { type: 'hello' });
  });

  // Drop connections that stopped answering pings (phone slept, network changed).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, 30_000);
  wss.on('close', () => clearInterval(heartbeat));

  return {
    attach(server) {
      server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url, 'http://local');
        const userId = url.pathname === '/ws' ? authenticate(url.searchParams.get('token')) : null;
        if (!userId) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, userId));
      });
    },
    broadcastPrice(mint, quote) {
      const msg = { type: 'price', mint, price: quote.price, change24h: quote.change24h, ts: quote.ts };
      for (const ws of byMint.get(mint) ?? []) send(ws, msg);
    },
    sendToUsers(userIds, msg) {
      let n = 0;
      for (const id of userIds) n += this.sendToUser(id, msg);
      return n;
    },
    sendToUser(userId, msg) {
      const sockets = byUser.get(userId);
      for (const ws of sockets ?? []) send(ws, msg);
      return sockets?.size ?? 0;
    },
    get connections() {
      return wss.clients.size;
    },
  };
}
