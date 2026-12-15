export type AlertDirection = 'up' | 'down' | 'either'
export type Verdict = 'CLEAR' | 'CAUTION' | 'DANGER'
export type SignalStatus = 'pass' | 'warn' | 'fail' | 'unknown'
export type LookupError = 'invalid' | 'not-found' | 'unavailable' | null

export interface PairSummary {
  dex: string
  pairAddress: string
  label: string
  priceUsd: number | null
  liquidityUsd: number | null
  volume24hUsd: number | null
}

export interface Holder {
  address: string
  pct: number
  tag?: string
}

export interface TokenSecurity {
  /** true = the mint can still print supply. */
  mintAuthority: boolean | null
  /** true = the issuer can freeze holders' tokens. */
  freezeAuthority: boolean | null
  honeypot: boolean | null
  /** GeckoTerminal trust score, 0–100. */
  gtScore: number | null
  verified: boolean | null
}

/** Card payload from GET /api/cards. */
export interface TokenInfo {
  address: string
  name: string
  symbol: string
  imageUrl?: string
  brandColor?: string
  priceUsd: number
  change24hPct: number
  marketCapUsd: number | null
  volume24hUsd: number | null
  liquidityUsd: number | null
  pairs: PairSummary[]
  holders?: Holder[]
  holderCount?: number | null
  top10Pct?: number | null
  security?: TokenSecurity
  updatedAt: number
}

export interface TokenSummary {
  address: string
  name: string
  symbol: string
  imageUrl?: string
}

export interface Signal {
  id: string
  label: string
  value: string
  status: SignalStatus
  detail: string
}

/** Alert as stored on the server. */
export interface PriceAlert {
  id: string
  userId: string
  mint: string
  token: TokenSummary
  direction: AlertDirection
  thresholdPct: number
  refPrice: number
  lastPrice: number
  state: 'armed' | 'fired'
  firedAt: number
  fireCount: number
  createdAt: number
  paid: boolean
  /** Set when the alert rings a whole squad. */
  squad?: SquadRef
}

/** Which squad an alert rings, and who armed it. */
export interface SquadRef {
  id: string
  name: string
  by: string
}

/** A firing, from GET /api/events. */
export interface AlertEvent {
  eventId: string
  alertId: string
  mint: string
  token: TokenSummary
  direction: AlertDirection
  thresholdPct: number
  refPrice: number
  price: number
  movePct: number
  ts: number
  test?: boolean
  squad?: SquadRef
}

// ── squads ─────────────────────────────────────────────────
export interface SquadMember {
  username: string
  isOwner: boolean
  you: boolean
  joinedAt: number
}

/** A member called a token: its safety snapshot at that moment. */
export interface SquadPost {
  id: string
  mint: string
  token: TokenSummary
  price: number
  note: string
  ts: number
  author: string
  you: boolean
  stats: {
    liquidityUsd: number | null
    marketCapUsd: number | null
    change24hPct: number | null
    top10Pct: number | null
    holderCount: number | null
    mintAuthority: boolean | null
    freezeAuthority: boolean | null
    honeypot: boolean | null
  }
}

export interface SquadSummary {
  id: string
  name: string
  code: string
  createdAt: number
  isOwner: boolean
  memberCount: number
  members: SquadMember[]
  lastPost: SquadPost | null
}

export interface SquadAlert extends Omit<PriceAlert, 'userId'> {
  by: string
  mine: boolean
}

export interface SquadDetail extends SquadSummary {
  posts: SquadPost[]
  alerts: SquadAlert[]
}

export interface CreditEntry {
  id: string
  label: string
  amount: number
  at: number
}

/** GET /api/me */
export interface Me {
  userId: string
  wallet: string | null
  username: string | null
  verified: boolean
  credits: number
  freeLimit: number
  freeLeft: number
  history: CreditEntry[]
  domain: string
  /** Devices registered for push on this account. */
  pushDevices: number
  /** Server has Firebase credentials. */
  pushEnabled: boolean
}

export interface PriceQuote {
  price: number
  change24h: number | null
}
