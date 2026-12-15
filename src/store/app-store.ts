import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ApiError, auth, server } from '../services/server'
import { type AlertSoundId, DEFAULT_SOUND } from '../services/sounds'
import type {
  AlertDirection,
  AlertEvent,
  LookupError,
  Me,
  PriceAlert,
  SquadDetail,
  SquadPost,
  SquadSummary,
  TokenInfo,
} from '../types/trench'
import { randomId, toBase64 } from '../utils/app-identity'
import { isSolanaAddress } from '../utils/format'

type Result = { ok: true } | { ok: false; error: string; code?: string }

interface AppState {
  // persisted
  userId: string
  watchlist: TokenInfo[]
  lastEventTs: number
  /** Which sound price-alert pushes play on this device. */
  alertSound: AlertSoundId
  /** From wallet sign-in; proves who we are to the server. */
  sessionToken: string | null
  /** Signed in with a wallet and picked a username. Cached so the app opens offline. */
  profile: { username: string; wallet: string } | null
  // session
  hydrated: boolean
  query: string
  token: TokenInfo | null
  lookupStatus: 'idle' | 'loading' | 'ready' | 'error'
  lookupError: LookupError
  alerts: PriceAlert[]
  me: Me | null
  serverError: string | null
  firedEvent: AlertEvent | null
  /** Live socket to the server (prices + alert firings). */
  connection: 'connecting' | 'live' | 'offline'
  /** Push notification status on this device. */
  push: { state: 'unknown' | 'on' | 'denied' | 'unavailable'; detail?: string }
  squads: SquadSummary[]
  /** The squad open on screen. */
  squad: SquadDetail | null

  setQuery: (query: string) => void
  setAlertSound: (id: AlertSoundId) => void
  lookup: (raw: string) => Promise<void>
  clearLookup: () => void
  showToken: (token: TokenInfo) => void
  toggleWatch: (token: TokenInfo) => void
  refreshWatchlist: () => Promise<void>
  sync: () => Promise<void>
  createAlert: (direction: AlertDirection, thresholdPct: number, squadId?: string | null) => Promise<Result>
  deleteAlert: (id: string) => Promise<void>
  testAlert: (id: string) => Promise<Result>
  pollEvents: () => Promise<void>
  openEvent: (event: AlertEvent) => void
  dismissFired: () => void
  verifyWallet: (address: string, message: Uint8Array, signature: Uint8Array) => Promise<Result>
  purchase: (packId: string, address: string, message: Uint8Array, signature: Uint8Array) => Promise<Result>
  setUsername: (username: string) => Promise<Result>
  /** Forget this account on this phone and go back to onboarding. */
  signOut: () => void

  loadSquads: () => Promise<void>
  openSquad: (id: string) => Promise<Result>
  closeSquad: () => void
  createSquad: (name: string) => Promise<Result>
  joinSquad: (code: string) => Promise<Result>
  leaveSquad: (id: string) => Promise<Result>
  deleteSquad: (id: string) => Promise<Result>
  resetSquadCode: (id: string) => Promise<Result>
  removeSquadMember: (id: string, username: string) => Promise<Result>
  callToken: (squadId: string, mint: string, note: string) => Promise<Result>
  /** From the live socket. */
  receiveSquadPost: (squadId: string, post: SquadPost) => void
}

let lookupSeq = 0

const isAuthError = (e: unknown) => e instanceof ApiError && e.status === 401 && e.code === 'auth'

const profileOf = (me: Me) =>
  me.verified && me.wallet && me.username ? { username: me.username, wallet: me.wallet } : null

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.')
const fail = (e: unknown): Result => ({
  ok: false,
  error: errorText(e),
  code: e instanceof ApiError ? e.code : undefined,
})

/** Run a squad call that returns the squad, show it and refresh the list. */
async function squadAction(run: () => Promise<SquadDetail>): Promise<Result> {
  try {
    const squad = await run()
    useAppStore.setState({ squad })
    void useAppStore.getState().loadSquads()
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      userId: randomId(),
      watchlist: [],
      lastEventTs: 0,
      alertSound: DEFAULT_SOUND,
      sessionToken: null,
      profile: null,
      hydrated: false,
      query: '',
      token: null,
      lookupStatus: 'idle',
      lookupError: null,
      alerts: [],
      me: null,
      serverError: null,
      firedEvent: null,
      connection: 'offline',
      push: { state: 'unknown' },
      squads: [],
      squad: null,

      setQuery: (query) => set({ query, lookupError: null }),
      setAlertSound: (alertSound) => set({ alertSound }),

      lookup: async (raw) => {
        const address = raw.trim()
        set({ query: address, lookupError: null })
        if (!address) return
        if (!isSolanaAddress(address)) {
          set({ token: null, lookupStatus: 'error', lookupError: 'invalid' })
          return
        }
        const seq = ++lookupSeq
        set({ lookupStatus: 'loading', token: null })
        try {
          const token = await server.getCard(address)
          if (seq !== lookupSeq) return
          set({ token, lookupStatus: 'ready', serverError: null })
          // Keep the watchlist snapshot fresh when a watched token is viewed.
          if (get().watchlist.some((t) => t.address === address)) {
            set({ watchlist: get().watchlist.map((t) => (t.address === address ? token : t)) })
          }
        } catch (e) {
          if (seq !== lookupSeq) return
          const notFound = e instanceof ApiError && (e.status === 404 || e.status === 400)
          set({ lookupStatus: 'error', lookupError: notFound ? 'not-found' : 'unavailable' })
        }
      },

      clearLookup: () => {
        lookupSeq++
        set({ query: '', token: null, lookupStatus: 'idle', lookupError: null })
      },

      showToken: (token) => set({ token, query: token.address, lookupStatus: 'ready', lookupError: null }),

      toggleWatch: (token) => {
        const list = get().watchlist
        set({
          watchlist: list.some((t) => t.address === token.address)
            ? list.filter((t) => t.address !== token.address)
            : [token, ...list],
        })
      },

      refreshWatchlist: async () => {
        const list = get().watchlist
        if (!list.length) return
        try {
          const quotes = await server.getPrices(list.map((t) => t.address))
          set({
            watchlist: get().watchlist.map((t) =>
              quotes[t.address]
                ? {
                    ...t,
                    priceUsd: quotes[t.address].price,
                    change24hPct: quotes[t.address].change24h ?? t.change24hPct,
                    updatedAt: Date.now(),
                  }
                : t,
            ),
          })
        } catch {
          // Keep the last snapshot; the Alerts banner reports server problems.
        }
      },

      sync: async () => {
        const { userId } = get()
        if (!auth.token) return
        try {
          const [me, alerts] = await Promise.all([server.getMe(userId), server.listAlerts(userId)])
          set({ me, alerts, serverError: null, profile: profileOf(me) })
          if (profileOf(me)) void get().loadSquads()
        } catch (e) {
          if (isAuthError(e)) return get().signOut()
          set({ serverError: errorText(e) })
        }
      },

      createAlert: async (direction, thresholdPct, squadId = null) => {
        const { token, userId } = get()
        if (!token) return { ok: false, error: 'No token selected.' }
        try {
          const { alert, me } = await server.createAlert({
            userId,
            mint: token.address,
            direction,
            thresholdPct,
            squadId,
          })
          set({ me, alerts: [alert, ...get().alerts.filter((a) => a.id !== alert.id)] })
          if (squadId && get().squad?.id === squadId) void get().openSquad(squadId)
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },

      deleteAlert: async (id) => {
        const before = get().alerts
        set({ alerts: before.filter((a) => a.id !== id) }) // optimistic
        try {
          await server.deleteAlert(get().userId, id)
          void get().sync()
        } catch (e) {
          set({ alerts: before, serverError: errorText(e) })
        }
      },

      testAlert: async (id) => {
        try {
          await server.testAlert(get().userId, id)
          await get().pollEvents()
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },

      pollEvents: async () => {
        const { userId, lastEventTs } = get()
        if (!auth.token) return
        try {
          const events = await server.getEvents(userId, lastEventTs)
          set({ serverError: null })
          // Only ring for firings of alerts that still exist and are recent.
          // ...and not already rung by the native full-screen alarm while the app was closed.
          const { nativeHandledTs } = await import('../services/alarm')
          const rung = nativeHandledTs()
          const fresh = events.filter((e) => Date.now() - e.ts < 15 * 60_000 && e.ts > rung)
          if (!fresh.length) return
          const newest = fresh[fresh.length - 1]
          set({ lastEventTs: newest.ts, firedEvent: newest })
          void get().sync()
        } catch (e) {
          set({ serverError: errorText(e) })
        }
      },

      openEvent: (event) => set({ firedEvent: event, lastEventTs: Math.max(get().lastEventTs, event.ts) }),
      dismissFired: () => set({ firedEvent: null }),

      verifyWallet: async (address, message, signature) => {
        try {
          const { sessionToken, ...me } = await server.verifyWallet({
            address,
            message: toBase64(message),
            signature: toBase64(signature),
          })
          auth.token = sessionToken
          // A wallet that already had an account (reinstall / new phone) gets it back.
          const switched = me.userId !== get().userId
          set({
            sessionToken,
            me,
            profile: profileOf(me),
            userId: me.userId,
            ...(switched ? { alerts: [], squads: [], squad: null, lastEventTs: 0 } : {}),
          })
          const { reconnectLive } = await import('./live')
          reconnectLive()
          const { enablePush } = await import('../services/push')
          void enablePush()
          void get().sync()
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },

      setUsername: async (username) => {
        try {
          const me = await server.setUsername(get().userId, username)
          set({ me, profile: profileOf(me) })
          void get().loadSquads()
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },

      signOut: () => {
        if (auth.token) void server.logout().catch(() => undefined)
        auth.token = null
        set({
          sessionToken: null,
          userId: randomId(),
          profile: null,
          me: null,
          alerts: [],
          squads: [],
          squad: null,
          watchlist: [],
          lastEventTs: 0,
          firedEvent: null,
        })
        void import('./live').then(({ reconnectLive }) => reconnectLive())
      },

      loadSquads: async () => {
        try {
          set({ squads: await server.listSquads(get().userId) })
        } catch {
          // Keep the last list; the screen shows serverError from sync.
        }
      },

      openSquad: async (id) => {
        try {
          const squad = await server.getSquad(get().userId, id)
          set({ squad })
          return { ok: true }
        } catch (e) {
          // Removed from the squad, or it was deleted.
          if (e instanceof ApiError && e.status === 404) {
            set({ squad: null, squads: get().squads.filter((x) => x.id !== id) })
          }
          return fail(e)
        }
      },

      closeSquad: () => set({ squad: null }),

      createSquad: async (name) => squadAction(() => server.createSquad(get().userId, name)),
      joinSquad: async (code) => squadAction(() => server.joinSquad(get().userId, code)),
      resetSquadCode: async (id) => squadAction(() => server.resetSquadCode(get().userId, id)),
      removeSquadMember: async (id, username) =>
        squadAction(() => server.removeSquadMember(get().userId, id, username)),

      leaveSquad: async (id) => {
        try {
          await server.leaveSquad(get().userId, id)
          set({ squad: null, squads: get().squads.filter((x) => x.id !== id) })
          void get().sync()
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },

      deleteSquad: async (id) => {
        try {
          await server.deleteSquad(get().userId, id)
          set({ squad: null, squads: get().squads.filter((x) => x.id !== id) })
          void get().sync()
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },

      callToken: async (squadId, mint, note) => {
        try {
          const post = await server.callToken(get().userId, squadId, mint, note)
          get().receiveSquadPost(squadId, post)
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },

      receiveSquadPost: (squadId, post) => {
        const { squad, squads } = get()
        set({
          squads: squads.map((x) => (x.id === squadId ? { ...x, lastPost: post } : x)),
          ...(squad?.id === squadId && !squad.posts.some((p) => p.id === post.id)
            ? { squad: { ...squad, posts: [post, ...squad.posts], lastPost: post } }
            : {}),
        })
      },

      purchase: async (packId, address, message, signature) => {
        try {
          const me = await server.purchase({
            userId: get().userId,
            packId,
            address,
            message: toBase64(message),
            signature: toBase64(signature),
          })
          set({ me })
          return { ok: true }
        } catch (e) {
          return fail(e)
        }
      },
    }),
    {
      name: 'trenchsos-store',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        userId: s.userId,
        watchlist: s.watchlist,
        lastEventTs: s.lastEventTs,
        alertSound: s.alertSound,
        profile: s.profile,
        sessionToken: s.sessionToken,
      }),
      onRehydrateStorage: () => (state) => {
        auth.token = state?.sessionToken ?? null
        // Signed in before sessions existed: sign in again (the wallet recovers the account).
        useAppStore.setState({ hydrated: true, ...(auth.token ? {} : { profile: null }) })
      },
    },
  ),
)
