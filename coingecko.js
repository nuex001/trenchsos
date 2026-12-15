import { cached } from './cache.js';

const BASE = 'https://pro-api.coingecko.com/api/v3';
const NET = 'solana';

export class UpstreamError extends Error {
  constructor(status, path) {
    super(status === 404 ? 'not found' : `CoinGecko ${status} on ${path.split('?')[0]}`);
    this.status = status;
  }
}

async function cgGet(path) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { 'x-cg-pro-api-key': process.env.CG_API_KEY }, // key stays on the server
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new UpstreamError(503, path);
  }
  if (!res.ok) throw new UpstreamError(res.status, path);
  return res.json();
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// 'yes' | 'no' | 'unknown' -> true | false | null
const flag = (v) => (v === 'yes' ? true : v === 'no' ? false : null);

/**
 * Token card, normalized to the shape the app renders. Cached 60s and
 * deduplicated, so a burst of lookups for the same mint costs one upstream round.
 */
export function getTokenCard(mint) {
  return cached(`card:${mint}`, 60_000, async () => {
    const [token, info, holders, quote] = await Promise.all([
      cgGet(`/onchain/networks/${NET}/tokens/${mint}?include=top_pools`), // price, liquidity, pools
      cgGet(`/onchain/networks/${NET}/tokens/${mint}/info`).catch(() => null), // logo, security, holders summary
      cgGet(`/onchain/networks/${NET}/tokens/${mint}/top_holders`).catch(() => null), // plan-dependent
      getPrices([mint]).catch(() => ({})), // 24h change
    ]);

    const t = token.data.attributes;
    const i = info?.data?.attributes ?? {};
    const dexOf = (pool) => pool.relationships?.dex?.data?.id ?? 'unknown';

    const pairs = (token.included ?? [])
      .filter((x) => x.type === 'pool')
      .map((p) => ({
        dex: dexOf(p),
        pairAddress: p.attributes.address,
        label: p.attributes.name,
        priceUsd: num(p.attributes.token_price_usd),
        liquidityUsd: num(p.attributes.reserve_in_usd),
        volume24hUsd: num(p.attributes.volume_usd?.h24),
      }))
      .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));

    const top = holders?.data?.attributes?.holders ?? [];
    const priceUsd = num(t.price_usd) ?? quote[mint]?.price ?? null;
    if (priceUsd === null) throw new UpstreamError(404, `/tokens/${mint}`);

    return {
      address: t.address,
      name: t.name,
      symbol: (t.symbol ?? '').toUpperCase(),
      imageUrl: i.image?.small ?? (t.image_url && t.image_url !== 'missing.png' ? t.image_url : undefined),
      priceUsd,
      change24hPct: quote[mint]?.change24h ?? num(token.included?.[0]?.attributes?.price_change_percentage?.h24) ?? 0,
      marketCapUsd: num(t.market_cap_usd) ?? num(t.fdv_usd),
      volume24hUsd: num(t.volume_usd?.h24),
      liquidityUsd: num(t.total_reserve_in_usd),
      pairs,
      holders: top.slice(0, 10).map((h) => ({
        address: h.address,
        pct: num(h.percentage) ?? 0,
        tag: h.label ?? undefined,
      })),
      holderCount: i.holders?.count ?? null,
      top10Pct: num(i.holders?.distribution_percentage?.top_10),
      security: {
        mintAuthority: flag(i.mint_authority),
        freezeAuthority: flag(i.freeze_authority),
        honeypot: flag(i.is_honeypot),
        gtScore: num(i.gt_score),
        verified: i.gt_verified ?? null,
      },
      updatedAt: Date.now(),
    };
  });
}

/**
 * Batch prices for many mints in as few calls as possible. Cached briefly so the
 * alert monitor and app polls share results.
 * Returns { [mint]: { price, change24h } }.
 */
export async function getPrices(mints) {
  const unique = [...new Set(mints)].sort();
  if (!unique.length) return {};
  const out = {};
  for (let i = 0; i < unique.length; i += 30) {
    const chunk = unique.slice(i, i + 30);
    const body = await cached(`price:${chunk.join(',')}`, 10_000, () =>
      cgGet(`/onchain/simple/networks/${NET}/token_price/${chunk.join(',')}?include_24hr_price_change=true`),
    );
    const prices = body.data?.attributes?.token_prices ?? {};
    const changes = body.data?.attributes?.h24_price_change_percentage ?? {};
    for (const mint of chunk) {
      const price = num(prices[mint]);
      if (price !== null) out[mint] = { price, change24h: num(changes[mint]) };
    }
  }
  return out;
}

// One-off price, used as the reference price when an alert is created.
export async function getPriceOnce(mint) {
  const prices = await getPrices([mint]);
  if (!prices[mint]) throw new UpstreamError(404, `/token_price/${mint}`);
  return prices[mint].price;
}
