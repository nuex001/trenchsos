import type { AlertDirection } from '../types/trench'

export function isSolanaAddress(value: string) {
  return value.length >= 32 && value.length <= 44 && /^[1-9A-HJ-NP-Za-km-z]+$/.test(value)
}

export function formatPrice(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value > 0 && value < 0.0001) return `$${value.toPrecision(3)}`
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: value < 1 ? 4 : 2,
    maximumFractionDigits: value < 1 ? 6 : 2,
  }).format(value)
}

export function formatCompactUsd(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value)
}

export function formatPct(value: number, digits = 2) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}%`
}

export function shortAddress(value: string) {
  return `${value.slice(0, 4)}…${value.slice(-4)}`
}

export function formatThreshold(pct: number) {
  return pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(1)
}

export function ruleLabel(direction: AlertDirection, pct: number) {
  const amount = `${formatThreshold(pct)}%`
  if (direction === 'up') return `Rises ${amount}`
  if (direction === 'down') return `Falls ${amount}`
  return `Moves ${amount} either way`
}

export function targetPrices(reference: number, pct: number, direction: AlertDirection) {
  const high = direction === 'down' ? null : reference * (1 + pct / 100)
  const low = direction === 'up' ? null : reference * (1 - pct / 100)
  return { high, low }
}

export function targetLabel(reference: number, pct: number, direction: AlertDirection) {
  const { high, low } = targetPrices(reference, pct, direction)
  if (high !== null && low !== null) return `${formatPrice(low)} or ${formatPrice(high)}`
  return formatPrice(high ?? low)
}

export function timeAgo(at: number) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 45) return 'Just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}
