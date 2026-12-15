import WebSocket from 'ws';

const URL = 'wss://stream.coingecko.com/v1';
const CHANNEL = JSON.stringify({ channel: 'OnchainSimpleTokenPrice' });
const NET = 'solana';
const STALE_MS = 60_000; // no traffic for this long = dead socket, reconnect

/**
 * One CoinGecko WebSocket for the whole server, one token subscription per
 * mint, refcounted across alerts and connected apps.
 *
 * Protocol (confirmed against the live stream):
 *   → { command: 'subscribe', identifier: '{"channel":"OnchainSimpleTokenPrice"}' }
 *   ← { type: 'confirm_subscription' }
 *   → { command: 'message', identifier, data: '{"network_id:token_addresses":["solana:<mint>"],"action":"set_tokens"}' }
 *   ← { code: 2000, message: 'Subscription successful for solana:<mint>' }
 *   ← { c: 'G1', n: 'solana', ta: <mint>, p: price, pp: 24h %, t: unix s, m: mcap, v: 24h vol, tr: reserve }
 * Unsubscribe is the same message with action 'unset_tokens'.
 */
export class PriceFeed {
  constructor(onUpdate) {
    this.onUpdate = onUpdate; // (mint, price, ts, quote) => void
    this.refs = new Map(); // mint -> refcount
    this.quotes = new Map(); // mint -> { price, change24h, marketCap, volume24h, liquidity, ts, at }
    this.ws = null;
    this.subscribed = false;
    this.backoff = 1000;
    this.lastMessageAt = 0;
    this.watchdog = null;
  }

  get healthy() {
    return this.subscribed && Date.now() - this.lastMessageAt < STALE_MS;
  }

  connect() {
    this.ws = new WebSocket(URL, { headers: { 'x-cg-pro-api-key': process.env.CG_API_KEY } }); // header, not URL: keeps the key out of logs
    this.ws.on('open', () => {
      this.backoff = 1000;
      this.lastMessageAt = Date.now();
      this.ws.send(JSON.stringify({ command: 'subscribe', identifier: CHANNEL }));
    });
    this.ws.on('message', (raw) => this.handle(raw));
    this.ws.on('unexpected-response', (_req, res) => {
      console.error(`price stream rejected: HTTP ${res.statusCode}`);
    });
    this.ws.on('close', () => this.reconnect());
    this.ws.on('error', (e) => {
      console.error('price stream error:', e.message);
      this.ws.terminate();
    });

    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN && Date.now() - this.lastMessageAt > STALE_MS) {
        console.error('price stream went quiet, reconnecting');
        this.ws.terminate();
      }
    }, STALE_MS / 2);
  }

  reconnect() {
    if (this.subscribed) console.error('price stream closed, reconnecting');
    this.subscribed = false;
    setTimeout(() => this.connect(), this.backoff);
    this.backoff = Math.min(this.backoff * 2, 30_000);
  }

  setTokens(mints, action) {
    if (!this.subscribed || !mints.length || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        command: 'message',
        identifier: CHANNEL,
        data: JSON.stringify({ 'network_id:token_addresses': mints.map((m) => `${NET}:${m}`), action }),
      }),
    );
  }

  retain(mint) {
    const n = (this.refs.get(mint) ?? 0) + 1;
    this.refs.set(mint, n);
    if (n === 1) this.setTokens([mint], 'set_tokens'); // first user of this mint opens the subscription
  }

  release(mint) {
    const n = (this.refs.get(mint) ?? 1) - 1;
    if (n > 0) return this.refs.set(mint, n);
    this.refs.delete(mint);
    this.setTokens([mint], 'unset_tokens'); // last user gone: close the subscription
  }

  /**
   * Wait for the first streamed quote of a mint (the stream sends a snapshot
   * right after set_tokens). Resolves null on timeout. Using this as an alert's
   * reference price keeps the baseline and the trigger on the same price source.
   */
  waitForQuote(mint, timeoutMs = 4000) {
    const now = this.quote(mint);
    if (now) return Promise.resolve(now);
    return new Promise((resolve) => {
      const started = Date.now();
      const check = setInterval(() => {
        const q = this.quote(mint);
        if (q || Date.now() - started > timeoutMs) {
          clearInterval(check);
          resolve(q);
        }
      }, 100);
    });
  }

  /** Latest streamed quote, if fresh enough to trust. */
  quote(mint, maxAgeMs = 120_000) {
    const q = this.quotes.get(mint);
    return q && Date.now() - q.at < maxAgeMs ? q : null;
  }

  handle(raw) {
    this.lastMessageAt = Date.now();
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === 'confirm_subscription') {
      this.subscribed = true;
      console.log(`price stream live, watching ${this.refs.size} tokens`);
      this.setTokens([...this.refs.keys()], 'set_tokens'); // (re)subscribe everything after a reconnect
      return;
    }
    if (msg.type === 'reject_subscription') {
      console.error('price stream subscription rejected (does this API plan include WebSocket?)');
      return;
    }
    if (msg.c !== 'G1' || msg.n !== NET) return; // welcome, ping, code 2000 acks, other channels

    const mint = msg.ta;
    const price = Number(msg.p);
    if (!mint || !Number.isFinite(price)) return;

    const prev = this.quotes.get(mint);
    const quote = {
      price,
      change24h: Number.isFinite(Number(msg.pp)) ? Number(msg.pp) : null,
      marketCap: Number(msg.m) || null,
      volume24h: Number(msg.v) || null,
      liquidity: Number(msg.tr) || null,
      ts: msg.t ?? Math.floor(Date.now() / 1000),
      at: Date.now(),
    };
    this.quotes.set(mint, quote);

    // Dedupe: skip ticks where the price hasn't changed.
    if (prev?.price === price) return;
    this.onUpdate(mint, price, quote.ts, quote);
  }
}
