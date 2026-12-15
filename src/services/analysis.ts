import type { Signal, TokenInfo, Verdict } from '../types/trench'
import { formatCompactUsd, formatPct } from '../utils/format'

export function largestPoolLiquidity(token: TokenInfo) {
  return token.pairs.reduce((max, pair) => Math.max(max, pair.liquidityUsd ?? 0), 0) || token.liquidityUsd || 0
}

/** Constant-product price impact of selling `sizeUsd` into the deepest pool. */
export function exitImpactPct(token: TokenInfo, sizeUsd = 1000) {
  const depth = largestPoolLiquidity(token)
  if (!depth) return null
  return (sizeUsd / (depth / 2 + sizeUsd)) * 100
}

/** Top-10 holder share: CoinGecko's distribution figure, else summed from the holder list. */
export function topHolderShare(token: TokenInfo) {
  if (typeof token.top10Pct === 'number') return token.top10Pct
  if (!token.holders?.length) return null
  return token.holders.slice(0, 10).reduce((sum, h) => sum + h.pct, 0)
}

const authority = (value: boolean | null | undefined, what: string): Pick<Signal, 'value' | 'status' | 'detail'> =>
  value === false
    ? { value: 'Revoked', status: 'pass', detail: `No one can ${what}.` }
    : value === true
      ? { value: 'Active', status: 'fail', detail: `The issuer can still ${what}.` }
      : { value: 'n/a', status: 'unknown', detail: 'Not reported for this token.' }

/**
 * Signals in priority order. The card shows the first six; details shows all.
 */
export function buildSignals(token: TokenInfo): Signal[] {
  const liq = token.liquidityUsd
  const pools = token.pairs.length
  const move = Math.abs(token.change24hPct)
  const turnover = token.volume24hUsd && liq ? token.volume24hUsd / liq : null
  const top10 = topHolderShare(token)
  const sec = token.security
  const score = sec?.gtScore ?? null

  return [
    {
      id: 'liquidity',
      label: 'Liquidity',
      value: formatCompactUsd(liq),
      status: liq === null ? 'fail' : liq >= 100_000 ? 'pass' : liq >= 10_000 ? 'warn' : 'fail',
      detail: liq === null ? 'No pool liquidity was found.' : 'Total USD depth across pools.',
    },
    { id: 'mint', label: 'Mint authority', ...authority(sec?.mintAuthority, 'mint new supply') },
    { id: 'freeze', label: 'Freeze authority', ...authority(sec?.freezeAuthority, 'freeze your tokens') },
    {
      id: 'holders',
      label: 'Top 10 hold',
      value: top10 === null ? 'n/a' : `${top10.toFixed(1)}%`,
      status: top10 === null ? 'unknown' : top10 < 30 ? 'pass' : top10 < 50 ? 'warn' : 'fail',
      detail: top10 === null ? 'Holder data not available.' : 'Share of supply in the 10 largest wallets.',
    },
    {
      id: 'volume',
      label: '24h volume',
      value: formatCompactUsd(token.volume24hUsd),
      status:
        token.volume24hUsd === null
          ? 'unknown'
          : turnover !== null && turnover > 20
            ? 'warn'
            : token.volume24hUsd >= 10_000
              ? 'pass'
              : 'warn',
      detail:
        turnover !== null && turnover > 20 ? 'Volume is very high relative to liquidity.' : 'Traded value, last 24h.',
    },
    {
      id: 'move',
      label: '24h move',
      value: formatPct(token.change24hPct, 1),
      status: move < 20 ? 'pass' : move < 40 ? 'warn' : 'fail',
      detail: move >= 40 ? 'Extreme swing in the last day.' : 'Price change over the last day.',
    },
    {
      id: 'score',
      label: 'Trust score',
      value: sec?.honeypot ? 'Honeypot' : score === null ? 'n/a' : `${Math.round(score)}/100`,
      status: sec?.honeypot
        ? 'fail'
        : score === null
          ? 'unknown'
          : score >= 60
            ? 'pass'
            : score >= 35
              ? 'warn'
              : 'fail',
      detail: sec?.honeypot
        ? 'Flagged as a honeypot: you may not be able to sell.'
        : 'GeckoTerminal score for pools, trading and holders.',
    },
    {
      id: 'pools',
      label: 'Pools',
      value: `${pools}`,
      status: pools >= 2 ? 'pass' : pools === 1 ? 'warn' : 'fail',
      detail: pools === 1 ? 'A single pool is a single point of failure.' : 'Trading venues found on-chain.',
    },
  ]
}

export function verdictFor(token: TokenInfo): Verdict {
  if (token.security?.honeypot) return 'DANGER'
  const signals = buildSignals(token)
  const fails = signals.filter((s) => s.status === 'fail').length
  const warns = signals.filter((s) => s.status === 'warn').length
  if (fails >= 2 || (token.liquidityUsd ?? 0) < 10_000) return 'DANGER'
  if (fails === 1 || warns >= 2) return 'CAUTION'
  return 'CLEAR'
}

export function actionLineFor(verdict: Verdict) {
  if (verdict === 'DANGER') return 'Serious red flags. Avoid, or exit while there is liquidity.'
  if (verdict === 'CAUTION') return 'Size small and set a downside alert before entering.'
  return 'Signals look healthy. Still verify the mint before trading.'
}
