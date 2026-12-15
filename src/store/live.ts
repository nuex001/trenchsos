import { auth, WS_BASE } from '../services/server'
import type { AlertEvent, SquadPost } from '../types/trench'
import { useAppStore } from './app-store'

/**
 * One WebSocket to the trenchSOS server while the app is in the foreground.
 * Server pushes live prices for the mints we watch and alert firings for this
 * user. Anything missed while disconnected is caught up from /api/events on
 * every (re)connect, so no polling is needed.
 */

type ServerMessage =
  | { type: 'hello' }
  | { type: 'price'; mint: string; price: number; change24h: number | null; ts: number }
  | { type: 'alert_fired'; event: AlertEvent }
  | { type: 'squad_post'; squadId: string; post: SquadPost }
  | { type: 'squad_changed'; squadId: string }

let socket: WebSocket | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let backoff = 1000
let wanted = false
let unsubscribeStore: (() => void) | null = null
let lastWatchKey = ''

function setStatus(connection: 'connecting' | 'live' | 'offline') {
  if (useAppStore.getState().connection !== connection) useAppStore.setState({ connection })
}

/** Mints the UI shows right now: open card, watchlist, armed alerts. */
function watchedMints() {
  const s = useAppStore.getState()
  const mints = new Set<string>()
  if (s.token) mints.add(s.token.address)
  for (const t of s.watchlist) mints.add(t.address)
  for (const a of s.alerts) mints.add(a.mint)
  for (const a of s.squad?.alerts ?? []) mints.add(a.mint)
  return [...mints].sort()
}

function sendWatch(force = false) {
  if (socket?.readyState !== WebSocket.OPEN) return
  const mints = watchedMints()
  const key = mints.join(',')
  if (!force && key === lastWatchKey) return
  lastWatchKey = key
  socket.send(JSON.stringify({ type: 'watch', mints }))
}

function applyPrice(mint: string, price: number, change24h: number | null) {
  const s = useAppStore.getState()
  const patch: Partial<typeof s> = {}
  if (s.token?.address === mint && s.token.priceUsd !== price) {
    patch.token = {
      ...s.token,
      priceUsd: price,
      change24hPct: change24h ?? s.token.change24hPct,
      updatedAt: Date.now(),
    }
  }
  if (s.watchlist.some((t) => t.address === mint)) {
    patch.watchlist = s.watchlist.map((t) =>
      t.address === mint
        ? { ...t, priceUsd: price, change24hPct: change24h ?? t.change24hPct, updatedAt: Date.now() }
        : t,
    )
  }
  if (s.alerts.some((a) => a.mint === mint)) {
    patch.alerts = s.alerts.map((a) => (a.mint === mint ? { ...a, lastPrice: price } : a))
  }
  if (s.squad?.alerts.some((a) => a.mint === mint)) {
    patch.squad = { ...s.squad, alerts: s.squad.alerts.map((a) => (a.mint === mint ? { ...a, lastPrice: price } : a)) }
  }
  if (Object.keys(patch).length) useAppStore.setState(patch)
}

function open() {
  if (!wanted || socket) return
  if (!auth.token) return setStatus('offline') // not signed in yet
  setStatus('connecting')
  const ws = new WebSocket(`${WS_BASE}?token=${encodeURIComponent(auth.token)}`)
  socket = ws

  ws.onopen = () => {
    backoff = 1000
    setStatus('live')
    useAppStore.setState({ serverError: null })
    sendWatch(true)
    // Catch up on anything that fired while we were away, and refresh account state.
    const { sync, pollEvents } = useAppStore.getState()
    void sync()
    void pollEvents()
  }

  ws.onmessage = (ev) => {
    let msg: ServerMessage
    try {
      msg = JSON.parse(String(ev.data))
    } catch {
      return
    }
    if (msg.type === 'price') applyPrice(msg.mint, msg.price, msg.change24h)
    else if (msg.type === 'alert_fired') {
      const s = useAppStore.getState()
      if (msg.event.ts > s.lastEventTs) {
        useAppStore.setState({ firedEvent: msg.event, lastEventTs: msg.event.ts })
        void s.sync()
      }
    } else if (msg.type === 'squad_post') {
      useAppStore.getState().receiveSquadPost(msg.squadId, msg.post)
    } else if (msg.type === 'squad_changed') {
      const s = useAppStore.getState()
      void s.loadSquads()
      if (s.squad?.id === msg.squadId) void s.openSquad(msg.squadId)
    }
  }

  ws.onclose = () => {
    if (socket === ws) socket = null
    lastWatchKey = ''
    if (!wanted) return setStatus('offline')
    setStatus('offline')
    retryTimer = setTimeout(open, backoff)
    backoff = Math.min(backoff * 2, 30_000)
  }

  ws.onerror = () => {
    // onclose follows and schedules the retry.
  }
}

/** Start (or resume) the live connection. Safe to call repeatedly. */
export function startLive() {
  wanted = true
  if (!unsubscribeStore) {
    // Re-send the watch set whenever what's on screen changes.
    unsubscribeStore = useAppStore.subscribe((s, prev) => {
      if (
        s.token !== prev.token ||
        s.watchlist !== prev.watchlist ||
        s.alerts !== prev.alerts ||
        s.squad !== prev.squad
      ) {
        sendWatch()
      }
    })
  }
  if (retryTimer) clearTimeout(retryTimer)
  backoff = 1000
  open()
}

/** Close when backgrounded; the server keeps watching alerts on its own. */
export function stopLive() {
  wanted = false
  if (retryTimer) clearTimeout(retryTimer)
  socket?.close()
  socket = null
  setStatus('offline')
}

/** Reconnect now (e.g. user tapped "retry"). */
export function reconnectLive() {
  socket?.close()
  socket = null
  startLive()
}
