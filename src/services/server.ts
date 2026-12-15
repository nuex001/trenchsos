import Constants from 'expo-constants'
import { AppState } from 'react-native'
import { resetConnections } from './alarm'
import type {
  AlertDirection,
  AlertEvent,
  Me,
  PriceAlert,
  PriceQuote,
  SquadDetail,
  SquadPost,
  SquadSummary,
  TokenInfo,
} from '../types/trench'

/**
 * Where the trenchSOS server lives.
 * 1. EXPO_PUBLIC_API_URL if set (deployed server, or to override detection).
 * 2. Otherwise the machine running Metro, on port 5000: a phone on the same
 *    Wi-Fi reaches the server that way with no config.
 *    If Metro reports localhost (USB + `adb reverse`), also run
 *    `adb reverse tcp:5000 tcp:5000` so the phone's localhost:5000 reaches it.
 * 3. Android emulator fallback: 10.0.2.2 is the host machine.
 */
function resolveBaseUrl() {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL
  // The app adds /api itself, so accept the base with or without it.
  if (fromEnv) return fromEnv.replace(/\/+$/, '').replace(/\/api$/, '')
  const hostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as unknown as { expoGoConfig?: { debuggerHost?: string } }).expoGoConfig?.debuggerHost
  const host = hostUri?.split(':')[0]
  if (host) return `http://${host}:5000`
  return 'http://10.0.2.2:5000'
}

export const API_BASE = resolveBaseUrl()
/** App socket: live prices and alert firings. */
export const WS_BASE = `${API_BASE.replace(/^http/, 'ws')}/ws`

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message)
  }
}

/** Shown to users when the server can't be reached. */
export const OFFLINE_MESSAGE = "Can't connect to trenchSOS. Check your internet connection and try again."

/** Session token from wallet sign-in; set by the store, sent on every request. */
export const auth: { token: string | null } = { token: null }

type RawResponse = { status: number; text: string }

/** One HTTP call (XMLHttpRequest: plain, with a built-in timeout). */
function send(method: string, url: string, headers: Record<string, string>, body?: string) {
  return new Promise<RawResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
    xhr.timeout = 20_000
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText })
    xhr.onerror = () => reject(new Error('network error'))
    xhr.ontimeout = () => reject(new Error('timed out'))
    xhr.send(body ?? null)
  })
}

type ErrorBody = { error?: string; code?: string } | null
const parseJson = (text: string): ErrorBody => {
  try {
    return JSON.parse(text) as ErrorBody
  } catch {
    return null // not JSON (e.g. a proxy error page)
  }
}

/**
 * Android cuts off a backgrounded app's network. After the wallet signs, the
 * result reaches us just before the app is back in front, so the request sent
 * right then is dropped. Track when we were last not in front, and retry such
 * requests once the app is active again.
 */
let lastAwayAt = 0
let lastBackAt = 0
AppState.addEventListener('change', (state) => {
  if (state === 'active') lastBackAt = Date.now()
  else lastAwayAt = Date.now()
})
// Returning to the foreground also cancels requests still on old connections
// (native TrenchNetwork), so a request that failed around then is retried.
const recentlyAway = () =>
  AppState.currentState !== 'active' || Date.now() - Math.max(lastAwayAt, lastBackAt) < 5_000

function whenActive(maxWaitMs = 10_000) {
  if (AppState.currentState === 'active') return Promise.resolve()
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      sub.remove()
      resolve()
    }
    const timer = setTimeout(done, maxWaitMs)
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') done()
    })
  })
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (init.body) headers['Content-Type'] = 'application/json'
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`
  const method = init.method ?? 'GET'
  const url = `${API_BASE}/api${path}`
  const payload = init.body ? JSON.stringify(init.body) : undefined
  const started = Date.now()
  let res: RawResponse
  try {
    res = await send(method, url, headers, payload).catch(async (e: unknown) => {
      // Reads retry once (server waking up, flaky network). Writes retry only
      // when the app was just in the background, so the request never left.
      if (method !== 'GET' && !recentlyAway()) throw e
      await whenActive()
      resetConnections() // the failed request may have used a connection that died in the background
      await sleep(500)
      return send(method, url, headers, payload)
    })
  } catch (e) {
    if (__DEV__) console.warn(`[api] ${method} ${path} failed (app ${AppState.currentState}):`, e)
    throw new ApiError(OFFLINE_MESSAGE, 0, 'offline')
  }
  if (__DEV__) console.log(`[api] ${method} ${path} → ${res.status} in ${Date.now() - started}ms`)
  if (res.status === 204) return undefined as T
  const body = parseJson(res.text)
  if (res.status < 200 || res.status >= 300) {
    throw new ApiError(body?.error ?? `Request failed (${res.status})`, res.status, body?.code)
  }
  return body as T
}

const q = encodeURIComponent

export const server = {
  health: () => request<{ ok: boolean; priceStream: string }>('/health'),
  getCard: (mint: string) => request<TokenInfo>(`/cards?mint=${q(mint)}`),
  getPrices: (mints: string[]) => request<Record<string, PriceQuote>>(`/prices?mints=${mints.map(q).join(',')}`),
  getMe: (userId: string) => request<Me>(`/me?userId=${q(userId)}`),
  listAlerts: (userId: string) => request<PriceAlert[]>(`/alerts?userId=${q(userId)}`),
  createAlert: (body: {
    userId: string
    mint: string
    direction: AlertDirection
    thresholdPct: number
    squadId?: string | null
  }) => request<{ alert: PriceAlert; me: Me }>('/alerts', { method: 'POST', body }),
  deleteAlert: (userId: string, id: string) =>
    request<void>(`/alerts/${q(id)}?userId=${q(userId)}`, { method: 'DELETE' }),
  testAlert: (userId: string, id: string) =>
    request<AlertEvent>(`/alerts/${q(id)}/test`, { method: 'POST', body: { userId } }),
  getEvents: (userId: string, since: number) => request<AlertEvent[]>(`/events?userId=${q(userId)}&since=${since}`),
  registerDevice: (body: { userId: string; token: string; platform: string; sound: string; caps: string[] }) =>
    request<Me>('/devices', { method: 'POST', body }),
  verifyWallet: (body: { address: string; message: string; signature: string }) =>
    request<Me & { sessionToken: string }>('/auth/verify', { method: 'POST', body }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  purchase: (body: { userId: string; packId: string; address: string; message: string; signature: string }) =>
    request<Me>('/credits/purchase', { method: 'POST', body }),
  checkUsername: (name: string, userId: string) =>
    request<{ available: boolean; reason: string | null }>(`/usernames/check?name=${q(name)}&userId=${q(userId)}`),
  setUsername: (userId: string, username: string) =>
    request<Me>('/profile/username', { method: 'POST', body: { userId, username } }),

  listSquads: (userId: string) => request<SquadSummary[]>(`/squads?userId=${q(userId)}`),
  getSquad: (userId: string, id: string) => request<SquadDetail>(`/squads/${q(id)}?userId=${q(userId)}`),
  createSquad: (userId: string, name: string) =>
    request<SquadDetail>('/squads', { method: 'POST', body: { userId, name } }),
  joinSquad: (userId: string, code: string) =>
    request<SquadDetail>('/squads/join', { method: 'POST', body: { userId, code } }),
  renameSquad: (userId: string, id: string, name: string) =>
    request<SquadDetail>(`/squads/${q(id)}/rename`, { method: 'POST', body: { userId, name } }),
  resetSquadCode: (userId: string, id: string) =>
    request<SquadDetail>(`/squads/${q(id)}/code`, { method: 'POST', body: { userId } }),
  leaveSquad: (userId: string, id: string) =>
    request<void>(`/squads/${q(id)}/leave`, { method: 'POST', body: { userId } }),
  removeSquadMember: (userId: string, id: string, username: string) =>
    request<SquadDetail>(`/squads/${q(id)}/members/${q(username)}?userId=${q(userId)}`, { method: 'DELETE' }),
  deleteSquad: (userId: string, id: string) =>
    request<void>(`/squads/${q(id)}?userId=${q(userId)}`, { method: 'DELETE' }),
  callToken: (userId: string, id: string, mint: string, note: string) =>
    request<SquadPost>(`/squads/${q(id)}/calls`, { method: 'POST', body: { userId, mint, note } }),
}
