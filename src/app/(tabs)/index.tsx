import { useCallback, useEffect, useMemo, useState } from 'react'
import * as Clipboard from 'expo-clipboard'
import * as Linking from 'expo-linking'
import { StatusBar } from 'expo-status-bar'
import {
  ActivityIndicator,
  Animated,
  AppState,
  Image,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Onboarding } from '../../components/Onboarding'
import { SetAlertSheet } from '../../components/SetAlertSheet'
import { CallSheet, SquadsHome, SquadView } from '../../components/Squads'
import { SIGNAL_ICONS, TokenCardView } from '../../components/TokenCardView'
import {
  Attribution,
  Button,
  colors,
  EmptyState,
  font,
  Icon,
  IconButton,
  type IconName,
  LOGO,
  Pill,
  ScreenHeader,
  statusColor,
  tabular,
  TokenLogo,
  VerdictBadge,
} from '../../components/ui'
import { buildSignals, topHolderShare, verdictFor } from '../../services/analysis'
import { API_BASE, OFFLINE_MESSAGE } from '../../services/server'
import { useAlarmSound } from '../../hooks/use-alarm-sound'
import { friendlyWalletError, useWalletAuth } from '../../hooks/use-wallet-auth'
import { useAppStore } from '../../store/app-store'
import { reconnectLive, startLive, stopLive } from '../../store/live'
import {
  callFromNotification,
  configureForegroundHandling,
  enablePush,
  eventFromNotification,
  Notifications,
  customSoundsWork,
  openAlertSettings,
  previewSound,
} from '../../services/push'
import { canUseFullScreen, fullScreenAlarmSupported, openFullScreenSettings, showTestAlarm } from '../../services/alarm'
import { ALERT_SOUNDS, type AlertSoundId } from '../../services/sounds'
import type { AlertEvent, PriceAlert } from '../../types/trench'
import { makeSignableMessage } from '../../utils/app-identity'
import {
  formatCompactUsd,
  formatPct,
  formatPrice,
  isSolanaAddress,
  ruleLabel,
  shortAddress,
  targetLabel,
  timeAgo,
} from '../../utils/format'

type Tab = 'search' | 'alerts' | 'squads' | 'watchlist'
type Page = Tab | 'details' | 'credits' | 'wallet' | 'sound' | 'squad'
const isTabPage = (p: Page): p is Tab => p === 'search' || p === 'alerts' || p === 'squads' || p === 'watchlist'

const PACKS = [
  { id: 'starter', credits: 10, price: '0.05 SOL', icon: 'zap' as IconName },
  { id: 'trader', credits: 50, price: '0.2 SOL', icon: 'layers' as IconName, tag: 'Best value' },
]
const TABS: { key: Tab; label: string; icon: IconName }[] = [
  { key: 'search', label: 'Search', icon: 'search' },
  { key: 'alerts', label: 'Alerts', icon: 'bell' },
  { key: 'squads', label: 'Squads', icon: 'users' },
  { key: 'watchlist', label: 'Watchlist', icon: 'star' },
]
/** Quick picks on the empty search screen. Real mints, looked up live. */
const SUGGESTED = [
  { symbol: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { symbol: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  { symbol: 'WIF', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
  { symbol: 'POPCAT', mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr' },
]

export default function HomeScreen() {
  const wallet = useWalletAuth()
  const { account, walletAddress, signMessages } = wallet
  const walletBusy = wallet.busy
  const walletError = wallet.error
  const setWalletError = wallet.setError

  // Server-backed state lives in the zustand store.
  const hydrated = useAppStore((s) => s.hydrated)
  const query = useAppStore((s) => s.query)
  const token = useAppStore((s) => s.token)
  const lookupStatus = useAppStore((s) => s.lookupStatus)
  const lookupError = useAppStore((s) => s.lookupError)
  const watchlist = useAppStore((s) => s.watchlist)
  const alerts = useAppStore((s) => s.alerts)
  const me = useAppStore((s) => s.me)
  const serverError = useAppStore((s) => s.serverError)
  const connection = useAppStore((s) => s.connection)
  const push = useAppStore((s) => s.push)
  const alertSound = useAppStore((s) => s.alertSound)
  const [soundsBroken, setSoundsBroken] = useState(false)
  const [fullScreenOk, setFullScreenOk] = useState(() => canUseFullScreen())
  const firedEvent = useAppStore((s) => s.firedEvent)
  const profile = useAppStore((s) => s.profile)
  const squads = useAppStore((s) => s.squads)
  const squad = useAppStore((s) => s.squad)
  // The alarm screen rings with the chosen sound (only while signed in and showing).
  useAlarmSound(!!firedEvent && !!profile, alertSound)
  const {
    setQuery,
    lookup,
    clearLookup,
    showToken,
    toggleWatch,
    sync,
    createAlert,
    deleteAlert,
    testAlert,
    openEvent,
    dismissFired,
    purchase,
  } = useAppStore.getState()

  // Screen-local UI state.
  const [page, setPage] = useState<Page>('search')
  const [lastTab, setLastTab] = useState<Tab>('search')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [callSheet, setCallSheet] = useState<{ withToken: boolean; squadId: string | null } | null>(null)
  const [purchaseBusy, setPurchaseBusy] = useState<string | null>(null)
  const [testing, setTesting] = useState<string | null>(null)
  const [cardOffset] = useState(() => new Animated.Value(24))
  const [bellScale] = useState(() => new Animated.Value(1))

  const credits = me?.credits ?? 0
  const freeLimit = me?.freeLimit ?? 5
  const freeLeft = me?.freeLeft ?? freeLimit
  const verified = !!me?.verified && !!walletAddress && me.wallet === walletAddress
  const searching = lookupStatus === 'loading'

  const go = useCallback((next: Page) => {
    if (isTabPage(next)) setLastTab(next)
    setPage(next)
  }, [])

  // Sound page: check the custom-sound channels actually got their sounds.
  useEffect(() => {
    if (page !== 'sound' || Platform.OS !== 'android') return
    let live = true
    void customSoundsWork().then((ok) => live && setSoundsBroken(!ok))
    // Re-check the full-screen permission when coming back from system settings.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setFullScreenOk(canUseFullScreen())
    })
    return () => {
      live = false
      sub.remove()
    }
  }, [page])

  // ── Live connection ───────────────────────────────────────
  // Once the persisted userId is restored: load account + alerts, then keep one
  // WebSocket open while the app is in the foreground. Prices and alert firings
  // are pushed; nothing polls. Backgrounded, the server keeps watching alerts.
  useEffect(() => {
    if (!hydrated) return
    void sync()
    startLive()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') startLive()
      else if (state === 'background') stopLive()
    })
    return () => {
      sub.remove()
      stopLive()
    }
  }, [hydrated, sync])

  // ── Push notifications ─────────────────────────────────────
  // Register this device's FCM token so alerts reach the phone when the app is
  // closed. Tapping a notification (even from a cold start) opens the alarm.
  useEffect(() => {
    if (!hydrated) return
    configureForegroundHandling()
    void enablePush()

    const openFrom = (n: Notifications.Notification) => {
      const event = eventFromNotification(n)
      if (event) return openEvent(event)
      // A squad call: open the called token's safety check.
      const call = callFromNotification(n)
      if (call) {
        go('search')
        void lookup(call.mint)
        void useAppStore.getState().loadSquads()
      }
    }
    // App killed or backgrounded, user tapped the notification.
    void Notifications.getLastNotificationResponseAsync().then((r) => r && openFrom(r.notification))
    const tapSub = Notifications.addNotificationResponseReceivedListener((r) => openFrom(r.notification))
    // App on screen: open the alarm unless the socket already did.
    const recvSub = Notifications.addNotificationReceivedListener((n) => {
      const event = eventFromNotification(n)
      if (event && event.ts > useAppStore.getState().lastEventTs) openEvent(event)
    })
    // FCM can rotate tokens; keep the server's copy current.
    const tokenSub = Notifications.addPushTokenListener(() => void enablePush())
    return () => {
      tapSub.remove()
      recvSub.remove()
      tokenSub.remove()
    }
  }, [hydrated, openEvent, go, lookup])

  // Load the full card for a fired alert so the alarm shows a fresh verdict.
  const firedMint = firedEvent?.mint
  useEffect(() => {
    if (firedMint) void lookup(firedMint)
  }, [firedMint, lookup])

  // Share-to-app / deep link: <scheme>://token/<mint>
  useEffect(() => {
    const open = (url: string | null) => {
      // Squad invite: <scheme>://join/<CODE>
      const join = url?.match(/join\/([A-Za-z2-9]{8})/)
      if (join) {
        if (!useAppStore.getState().profile) return
        void useAppStore
          .getState()
          .joinSquad(join[1].toUpperCase())
          .then((res) => {
            if (res.ok) go('squad')
            else useAppStore.setState({ serverError: res.error })
          })
        return
      }
      const candidate = url?.split(/[/?#]/).filter(Boolean).at(-1) ?? ''
      if (isSolanaAddress(candidate)) {
        go('search')
        void lookup(candidate)
      }
    }
    void Linking.getInitialURL().then(open)
    const sub = Linking.addEventListener('url', ({ url }) => open(url))
    return () => sub.remove()
  }, [lookup, go])

  // Motion: card slides up once per new token.
  const tokenAddress = token?.address
  useEffect(() => {
    if (!tokenAddress) return
    cardOffset.setValue(24)
    Animated.timing(cardOffset, { toValue: 0, duration: 260, useNativeDriver: true }).start()
  }, [cardOffset, tokenAddress])

  // ── Actions ───────────────────────────────────────────────
  const isWatching = (address: string) => watchlist.some((t) => t.address === address)

  const confirmAlert = async (direction: PriceAlert['direction'], thresholdPct: number, squadId: string | null) => {
    const res = await createAlert(direction, thresholdPct, squadId)
    if (!res.ok) return res.error
    setSheetOpen(false)
    // Motion: single pulse on the bell when an alert arms.
    Animated.sequence([
      Animated.timing(bellScale, { toValue: 1.35, duration: 140, useNativeDriver: true }),
      Animated.spring(bellScale, { toValue: 1, friction: 4, useNativeDriver: true }),
    ]).start()
    return null
  }

  const handleTest = async (id: string) => {
    setTesting(id)
    const res = await testAlert(id)
    setTesting(null)
    if (!res.ok) useAppStore.setState({ serverError: res.error })
  }

  const openFiredAlert = (alert: PriceAlert) => {
    const event: AlertEvent = {
      eventId: `${alert.id}:${alert.fireCount}`,
      alertId: alert.id,
      mint: alert.mint,
      token: alert.token,
      direction: alert.direction,
      thresholdPct: alert.thresholdPct,
      refPrice: alert.refPrice,
      price: alert.lastPrice,
      movePct: ((alert.lastPrice - alert.refPrice) / alert.refPrice) * 100,
      ts: alert.firedAt,
    }
    openEvent(event)
  }

  const handleSignIn = () => void wallet.signIn()
  const handleVerify = () => void wallet.verify()
  const handleDisconnect = () => void wallet.disconnect()

  const buyPack = async (pack: (typeof PACKS)[number]) => {
    if (!walletAddress) {
      go('wallet')
      return
    }
    setWalletError(null)
    setPurchaseBusy(pack.id)
    try {
      const message = makeSignableMessage(`buy ${pack.credits} alert credits for ${pack.price}`, walletAddress)
      const [signature] = await signMessages([message])
      const res = await purchase(pack.id, walletAddress, message, signature)
      if (!res.ok) setWalletError(res.error)
    } catch (error) {
      setWalletError(friendlyWalletError(error))
    } finally {
      setPurchaseBusy(null)
    }
  }

  const openToken = showToken
  const featured = useMemo(() => SUGGESTED, [])

  // ── Screens ───────────────────────────────────────────────
  const renderLookupError = () => {
    if (!lookupError) return null
    const copy = {
      invalid: ['x-circle', 'That isn’t a token address', 'Solana addresses are 32–44 letters and numbers.'],
      'not-found': ['search', 'Token not found', 'No market data for this address yet. Check the mint and try again.'],
      unavailable: [
        'wifi-off',
        'CoinGecko is unreachable',
        'Market data is down right now. Check your connection and retry.',
      ],
    } as const
    const [icon, title, body] = copy[lookupError]
    return (
      <EmptyState
        tone="error"
        icon={icon}
        title={title}
        body={body}
        action={
          lookupError === 'invalid'
            ? undefined
            : { label: 'Try again', icon: 'refresh-cw', onPress: () => void lookup(query) }
        }
      />
    )
  }

  const idle = !token && !lookupError && !searching

  const renderSearch = () => (
    <ScrollView
      contentContainerStyle={[st.searchScroll, idle && st.searchIdle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={st.column}>
        <View style={st.searchField}>
          <Icon name="search" size={20} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={(text) => {
              setQuery(text)
              if (isSolanaAddress(text.trim())) void lookup(text)
            }}
            onSubmitEditing={() => void lookup(query)}
            placeholder="Paste token address"
            placeholderTextColor={colors.subtle}
            accessibilityLabel="Paste token address"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={st.searchInput}
          />
          {query ? (
            <IconButton name="x" label="Clear" tone="plain" size={40} color={colors.muted} onPress={clearLookup} />
          ) : (
            <IconButton
              name="clipboard"
              label="Paste from clipboard"
              size={40}
              onPress={async () => {
                const text = await Clipboard.getStringAsync()
                if (text) void lookup(text)
              }}
            />
          )}
        </View>
        <Text style={st.hint}>Paste a Solana mint, or share one to the app</Text>
        {connection === 'offline' && serverError ? (
          <Pressable onPress={reconnectLive} style={[st.banner, { marginTop: 20 }]} accessibilityRole="alert">
            <Icon name="wifi-off" size={16} color={colors.accent} />
            <Text style={st.bannerText}>
              {OFFLINE_MESSAGE} Tap to retry.{__DEV__ ? ` (${API_BASE})` : ''}
            </Text>
          </Pressable>
        ) : null}

        {idle && featured.length ? (
          <View style={st.demoBlock}>
            <Text style={st.demoLabel}>POPULAR TOKENS</Text>
            <View style={st.demoChips}>
              {featured.map((t) => (
                <Pressable
                  key={t.mint}
                  onPress={() => void lookup(t.mint)}
                  style={({ pressed }) => [st.demoChip, pressed && { backgroundColor: colors.border }]}
                >
                  <TokenLogo symbol={t.symbol} size={22} />
                  <Text style={st.demoChipText}>{t.symbol}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {searching ? (
          <View style={st.loading}>
            <ActivityIndicator color={colors.accent} />
            <Text style={st.loadingText}>Checking token…</Text>
          </View>
        ) : null}
        {renderLookupError()}

        {token ? (
          <View style={{ marginTop: 20 }}>
            <TokenCardView
              token={token}
              enterOffset={cardOffset}
              bellScale={bellScale}
              watching={isWatching(token.address)}
              alertCount={alerts.filter((a) => a.mint === token.address && a.state === 'armed').length}
              onToggleWatch={() => toggleWatch(token)}
              onSetAlert={() => setSheetOpen(true)}
              onViewDetails={() => go('details')}
            />
            <Button
              label="Call to squad"
              icon="radio"
              variant="secondary"
              onPress={() => (squads.length ? setCallSheet({ withToken: true, squadId: null }) : go('squads'))}
              style={{ marginTop: 10 }}
            />
            <Attribution />
          </View>
        ) : null}
      </View>
    </ScrollView>
  )

  const renderAlerts = () => (
    <ScrollView contentContainerStyle={st.page} showsVerticalScrollIndicator={false}>
      <View style={st.titleRow}>
        <Text style={st.pageTitle}>Alerts</Text>
        <WalletButton connected={verified} onPress={() => go('wallet')} />
      </View>

      <Pressable onPress={() => go('credits')} style={({ pressed }) => [st.balance, pressed && { opacity: 0.9 }]}>
        <View style={{ flex: 1 }}>
          <Text style={st.eyebrow}>CREDIT BALANCE</Text>
          <Text style={[st.balanceValue, tabular]}>{credits}</Text>
          <Text style={st.muted13}>{freeLeft > 0 ? `${freeLeft} free alerts left` : '1 credit per alert'}</Text>
        </View>
        <Button label="Buy" icon="plus" size="sm" onPress={() => go('credits')} />
      </Pressable>

      <Pressable
        onPress={() => (push.state === 'denied' ? void Linking.openSettings() : void enablePush())}
        disabled={push.state === 'on'}
        style={st.pushRow}
      >
        <View style={[st.rowIconWhite, push.state === 'on' && { backgroundColor: colors.greenWash }]}>
          <Icon
            name={push.state === 'on' ? 'bell' : 'bell-off'}
            size={18}
            color={push.state === 'on' ? colors.green : colors.muted}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={st.rowTitle}>
            {push.state === 'on'
              ? 'Push alerts on'
              : push.state === 'denied'
                ? 'Notifications are off'
                : 'Push alerts not active'}
          </Text>
          <Text style={st.muted13}>
            {push.state === 'on'
              ? me?.pushEnabled === false
                ? 'Device registered, but the server has no Firebase key yet.'
                : 'Alerts reach this phone even when the app is closed.'
              : push.state === 'denied'
                ? 'Tap to allow notifications in system settings.'
                : (push.detail ?? 'Tap to enable.')}
          </Text>
        </View>
        {push.state === 'on' ? null : <Icon name="chevron-right" size={18} color={colors.muted} />}
      </Pressable>

      <Pressable onPress={() => go('sound')} style={({ pressed }) => [st.pushRow, pressed && { opacity: 0.9 }]}>
        <View style={st.rowIconWhite}>
          <Icon name="volume-2" size={18} color={colors.ink} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={st.rowTitle}>Alert sound</Text>
          <Text style={st.muted13}>{ALERT_SOUNDS.find((x) => x.id === alertSound)?.label ?? 'Phone default'}</Text>
        </View>
        <Icon name="chevron-right" size={18} color={colors.muted} />
      </Pressable>

      {serverError ? (
        <Pressable onPress={() => void sync()} style={st.banner} accessibilityRole="alert">
          <Icon name="wifi-off" size={16} color={colors.accent} />
          <Text style={st.bannerText}>{serverError}. Tap to retry.</Text>
        </Pressable>
      ) : null}

      {alerts.length === 0 ? (
        <EmptyState
          icon="bell-off"
          title="No alerts yet"
          body="Search a token, tap the bell, and choose how far it has to move."
          action={{ label: 'Search a token', icon: 'search', onPress: () => go('search') }}
        />
      ) : (
        <View style={st.group}>
          {alerts.map((alert) => {
            const dirIcon: IconName =
              alert.direction === 'up' ? 'trending-up' : alert.direction === 'down' ? 'trending-down' : 'shuffle'
            return (
              <View key={alert.id} style={st.alertCard}>
                <View style={st.alertTop}>
                  <TokenLogo uri={alert.token.imageUrl} symbol={alert.token.symbol} size={40} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={st.inline}>
                      <Text style={st.rowTitle}>{alert.token.symbol}</Text>
                      <Pill
                        label={alert.state === 'armed' ? 'Armed' : 'Fired'}
                        icon={alert.state === 'armed' ? 'radio' : 'check'}
                        tone={alert.state === 'armed' ? 'green' : 'accent'}
                      />
                    </View>
                    <View style={[st.inline, { marginTop: 4 }]}>
                      <Icon name={dirIcon} size={14} color={colors.muted} />
                      <Text style={st.muted13}>{ruleLabel(alert.direction, alert.thresholdPct)}</Text>
                    </View>
                    {alert.squad ? (
                      <View style={[st.inline, { marginTop: 4 }]}>
                        <Icon name="users" size={13} color={colors.accent} />
                        <Text style={[st.muted13, { color: colors.accent }]} numberOfLines={1}>
                          Rings {alert.squad.name}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <IconButton
                    name="trash-2"
                    label={`Delete ${alert.token.symbol} alert`}
                    tone="plain"
                    size={40}
                    color={colors.muted}
                    onPress={() => void deleteAlert(alert.id)}
                  />
                </View>
                <View style={st.alertBottom}>
                  <Text style={[st.alertPrices, tabular]} numberOfLines={1}>
                    {formatPrice(alert.refPrice)}
                    <Text style={{ color: colors.subtle }}> → </Text>
                    {targetLabel(alert.refPrice, alert.thresholdPct, alert.direction)}
                  </Text>
                  {alert.state === 'armed' ? (
                    <Pressable
                      hitSlop={8}
                      disabled={testing === alert.id}
                      onPress={() => void handleTest(alert.id)}
                      style={st.inline}
                    >
                      <Icon name="zap" size={13} color={colors.accent} />
                      <Text style={st.link}>{testing === alert.id ? 'Firing…' : 'Test'}</Text>
                    </Pressable>
                  ) : (
                    <Pressable hitSlop={8} onPress={() => openFiredAlert(alert)} style={st.inline}>
                      <Text style={st.link}>{alert.firedAt ? timeAgo(alert.firedAt) : 'Open'}</Text>
                      <Icon name="chevron-right" size={14} color={colors.accent} />
                    </Pressable>
                  )}
                </View>
              </View>
            )
          })}
        </View>
      )}
      {alerts.length > 0 ? <Attribution /> : null}
    </ScrollView>
  )

  const renderWatchlist = () => (
    <ScrollView contentContainerStyle={st.page} showsVerticalScrollIndicator={false}>
      <View style={st.titleRow}>
        <Text style={st.pageTitle}>Watchlist</Text>
      </View>
      {watchlist.length === 0 ? (
        <EmptyState
          icon="star"
          title="Nothing watched yet"
          body="Tap Watch on a token card to keep it here."
          action={{ label: 'Search a token', icon: 'search', onPress: () => go('search') }}
        />
      ) : (
        <View style={st.group}>
          {watchlist.map((t) => (
            <Pressable
              key={t.address}
              onPress={() => {
                openToken(t)
                go('details')
                void lookup(t.address)
              }}
              style={({ pressed }) => [st.watchRow, pressed && { opacity: 0.85 }]}
            >
              <TokenLogo uri={t.imageUrl} symbol={t.symbol} size={40} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.rowTitle} numberOfLines={1}>
                  {t.name}
                </Text>
                <Text style={st.muted13}>{t.symbol}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[st.priceSmall, tabular]}>{formatPrice(t.priceUsd)}</Text>
                <Text style={[st.muted13, tabular, { color: t.change24hPct >= 0 ? colors.green : colors.accent }]}>
                  {formatPct(t.change24hPct)}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
      {watchlist.length > 0 ? <Attribution /> : null}
    </ScrollView>
  )

  const renderDetails = () => {
    if (!token) return null
    const signals = buildSignals(token)
    const top10 = topHolderShare(token)
    const up = token.change24hPct >= 0
    return (
      <View style={{ flex: 1 }}>
        <ScreenHeader
          onBack={() => go(lastTab)}
          center={
            <View style={st.inline}>
              <TokenLogo uri={token.imageUrl} symbol={token.symbol} size={26} />
              <Text style={st.headerSymbol}>{token.symbol}</Text>
            </View>
          }
          right={
            <IconButton
              name="bell"
              label="Set price alert"
              tone="plain"
              color={colors.accent}
              onPress={() => setSheetOpen(true)}
            />
          }
        />
        <ScrollView contentContainerStyle={st.detailsScroll} showsVerticalScrollIndicator={false}>
          {/* Hero */}
          <View style={st.hero}>
            <View style={st.heroTop}>
              <Text style={st.heroName}>{token.name.toUpperCase()}</Text>
              <VerdictBadge verdict={verdictFor(token)} />
            </View>
            <View style={st.heroCenter}>
              <Text style={[st.heroPrice, tabular]} numberOfLines={1} adjustsFontSizeToFit>
                {formatPrice(token.priceUsd)}
              </Text>
              <Text style={st.heroUnit}>USD</Text>
            </View>
            <View style={st.heroBottom}>
              <Pressable onPress={() => void Clipboard.setStringAsync(token.address)} hitSlop={6} style={st.inline}>
                <Icon name="copy" size={13} color={colors.muted} />
                <Text style={st.muted13}>{shortAddress(token.address)}</Text>
              </Pressable>
              <Text style={[st.muted13, tabular]}>
                <Text style={{ color: up ? colors.green : colors.accent }}>{formatPct(token.change24hPct)}</Text>
                {'  '}MCap {formatCompactUsd(token.marketCapUsd)}
              </Text>
            </View>
          </View>

          {/* Stat tiles */}
          <View style={st.tiles}>
            <StatTile label="LIQUIDITY" value={formatCompactUsd(token.liquidityUsd)} icon="droplet" />
            <StatTile label="VOLUME" value={formatCompactUsd(token.volume24hUsd)} icon="bar-chart-2" />
            <StatTile
              label="HOLDERS"
              value={token.holderCount ? compactNumber(token.holderCount) : 'n/a'}
              icon="users"
            />
          </View>

          {/* Signals */}
          <SectionTitle
            title="Signals"
            detail={`${signals.filter((x) => x.status === 'pass').length}/${signals.length} passed`}
          />
          <View style={st.listCard}>
            {signals.map((signal, i) => (
              <View key={signal.id} style={[st.listRow, i > 0 && st.listDivider]}>
                <View style={st.rowIcon}>
                  <Icon name={SIGNAL_ICONS[signal.id] ?? 'circle'} size={16} color={colors.ink} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.rowTitle}>{signal.label}</Text>
                  <Text style={st.muted13}>{signal.detail}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={[st.rowValue, tabular]}>{signal.value}</Text>
                  <View style={[st.dot, { backgroundColor: statusColor(signal.status) }]} />
                </View>
              </View>
            ))}
          </View>

          {/* Holders */}
          <SectionTitle title="Top holders" detail={top10 === null ? undefined : `Top 10 hold ${top10.toFixed(1)}%`} />
          {token.holders?.length ? (
            <View style={st.listCard}>
              {token.holders.map((h, i) => (
                <View key={h.address} style={[st.holderRow, i > 0 && st.listDivider]}>
                  <Text style={[st.holderRank, tabular]}>{i + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <View style={st.inline}>
                      <Text style={[st.rowTitle, tabular]}>{shortAddress(h.address)}</Text>
                      {h.tag ? <Pill label={h.tag} /> : null}
                    </View>
                    <View style={st.barTrack}>
                      <View
                        style={[
                          st.barFill,
                          {
                            width: `${Math.min(100, h.pct * 2)}%`,
                            backgroundColor: h.pct >= 20 ? colors.accent : h.pct >= 8 ? colors.amber : colors.ink,
                          },
                        ]}
                      />
                    </View>
                  </View>
                  <Text style={[st.rowValue, tabular]}>{h.pct.toFixed(1)}%</Text>
                </View>
              ))}
            </View>
          ) : (
            <View style={st.notice}>
              <Text style={st.muted13}>This source doesn’t provide holder data.</Text>
              <Pressable
                onPress={() => void Linking.openURL(`https://solscan.io/token/${token.address}#holders`)}
                style={[st.inline, { marginTop: 8 }]}
              >
                <Text style={st.link}>Open on Solscan</Text>
                <Icon name="external-link" size={13} color={colors.accent} />
              </Pressable>
            </View>
          )}

          {/* Pools */}
          <SectionTitle title="Pools & liquidity" detail={`${token.pairs.length} found`} />
          {token.pairs.length === 0 ? (
            <View style={st.notice}>
              <Text style={st.muted13}>No pools were returned for this token.</Text>
            </View>
          ) : (
            <View style={st.listCard}>
              {token.pairs.map((pair, i) => (
                <View key={pair.pairAddress} style={[st.listRow, i > 0 && st.listDivider]}>
                  <View style={st.rowIcon}>
                    <Icon name="repeat" size={16} color={colors.ink} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={st.rowTitle}>{pair.label}</Text>
                    <Text style={st.muted13}>{pair.dex}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[st.rowValue, tabular]}>{formatCompactUsd(pair.liquidityUsd)}</Text>
                    <Text style={[st.muted13, tabular]}>Vol {formatCompactUsd(pair.volume24hUsd)}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}

          <Attribution />
        </ScrollView>
        <SafeAreaView edges={['bottom']} style={st.footerBar}>
          <IconButton
            name="share-2"
            label="Share token"
            size={52}
            onPress={() =>
              void Share.share({
                message: `${token.name} (${token.symbol}) on trenchSOS\n${Linking.createURL(`token/${token.address}`)}`,
              })
            }
          />
          <Button
            label={isWatching(token.address) ? 'Watching' : 'Watch'}
            icon={isWatching(token.address) ? 'check' : 'star'}
            variant="secondary"
            onPress={() => toggleWatch(token)}
            style={{ flex: 1 }}
          />
          <Button label="Set alert" icon="bell" onPress={() => setSheetOpen(true)} style={{ flex: 1 }} />
        </SafeAreaView>
      </View>
    )
  }

  const renderAlarm = (ev: AlertEvent) => {
    const t = ev.token
    const up = ev.movePct >= 0
    const card = token?.address === ev.mint ? token : null
    const close = () => {
      dismissFired()
      go('alerts')
    }
    return (
      <SafeAreaView style={st.alarm} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
        <SlideToDismiss label="Slide to dismiss" onDismiss={close} />

        <Text style={st.alarmTitle}>{t.symbol}</Text>
        <Text style={st.alarmSub}>
          {ev.test ? 'Test alert' : 'Price alert'} · {ruleLabel(ev.direction, ev.thresholdPct).toLowerCase()}
          {ev.ts ? ` · ${timeAgo(ev.ts).toLowerCase()}` : ''}
        </Text>
        {ev.squad ? (
          <View style={{ alignSelf: 'center', marginTop: 8 }}>
            <Pill label={`${ev.squad.name} · set by @${ev.squad.by}`} icon="users" tone="accent" />
          </View>
        ) : null}

        <View style={st.rings}>
          <View style={[st.ring, { width: 300, height: 300, borderRadius: 150, opacity: 0.35 }]} />
          <View style={[st.ring, { width: 230, height: 230, borderRadius: 115, opacity: 0.6 }]} />
          <View style={[st.ring, { width: 160, height: 160, borderRadius: 80, opacity: 1 }]} />
          <View style={st.ringCore}>
            <Icon name="bell" size={34} color={colors.accent} />
          </View>
        </View>

        <Text style={[st.alarmMove, tabular, { color: up ? colors.green : colors.accent }]}>
          {formatPct(ev.movePct, 1)}
        </Text>
        <Text style={st.alarmCaption}>{ev.squad ? 'SINCE IT WAS SET' : 'SINCE YOU SET IT'}</Text>

        <View style={st.alarmCard}>
          <TokenLogo uri={t.imageUrl} symbol={t.symbol} size={40} />
          <View style={{ flex: 1 }}>
            <Text style={st.rowTitle}>{t.name}</Text>
            <Text style={[st.muted13, tabular]}>
              {formatPrice(ev.refPrice)} → {formatPrice(card?.priceUsd ?? ev.price)}
              {card ? ' now' : ''}
            </Text>
          </View>
          {card ? <VerdictBadge verdict={verdictFor(card)} /> : <ActivityIndicator color={colors.muted} />}
        </View>

        <View style={st.alarmActions}>
          <Button label="Dismiss" variant="secondary" onPress={close} style={{ flex: 1 }} />
          <Button
            label="View token"
            variant="dark"
            icon="arrow-right"
            onPress={() => {
              dismissFired()
              go('details')
              if (!card) void lookup(ev.mint)
            }}
            style={{ flex: 1.4 }}
          />
        </View>
        <Attribution style={{ marginTop: 8 }} />
      </SafeAreaView>
    )
  }

  const renderCredits = () => (
    <View style={{ flex: 1 }}>
      <ScreenHeader center="Credits" onBack={() => go('alerts')} />
      <ScrollView contentContainerStyle={st.detailsScroll} showsVerticalScrollIndicator={false}>
        <View style={st.creditHero}>
          <Text style={st.eyebrow}>BALANCE</Text>
          <Text style={[st.creditBig, tabular]}>{credits}</Text>
          <Pill label={freeLeft > 0 ? `+ ${freeLeft} free alerts` : '1 credit arms 1 alert'} icon="gift" />
        </View>

        <SectionTitle title="Buy a pack" />
        {!walletAddress ? (
          <Pressable onPress={() => go('wallet')} style={st.banner}>
            <Icon name="credit-card" size={16} color={colors.accent} />
            <Text style={st.bannerText}>Connect a wallet to buy credits</Text>
            <Icon name="chevron-right" size={16} color={colors.accent} />
          </Pressable>
        ) : null}
        <View style={st.packs}>
          {PACKS.map((pack) => (
            <View key={pack.id} style={st.pack}>
              <View style={st.packTop}>
                <View style={st.rowIconWhite}>
                  <Icon name={pack.icon} size={18} color={colors.accent} />
                </View>
                {pack.tag ? <Pill label={pack.tag} tone="accent" /> : null}
              </View>
              <Text style={[st.packCredits, tabular]}>{pack.credits}</Text>
              <Text style={st.muted13}>credits · {pack.price}</Text>
              <Button
                label={purchaseBusy === pack.id ? 'Signing…' : 'Buy'}
                size="sm"
                variant="dark"
                disabled={purchaseBusy !== null}
                onPress={() => void buyPack(pack)}
                style={{ marginTop: 14 }}
              />
            </View>
          ))}
        </View>
        {walletError ? <Text style={st.inlineError}>{walletError}</Text> : null}
        <Text style={st.fine}>
          Your wallet signs the purchase on Solana mainnet and the server verifies it. No SOL is charged yet.
        </Text>

        <SectionTitle title="History" />
        {(me?.history.length ?? 0) === 0 ? (
          <View style={st.notice}>
            <Text style={st.muted13}>No activity yet.</Text>
          </View>
        ) : (
          <View style={st.listCard}>
            {me?.history.map((entry, i) => (
              <View key={entry.id} style={[st.listRow, i > 0 && st.listDivider]}>
                <View style={st.rowIcon}>
                  <Icon name={entry.amount > 0 ? 'plus' : 'bell'} size={16} color={colors.ink} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.rowTitle}>{entry.label}</Text>
                  <Text style={st.muted13}>{timeAgo(entry.at)}</Text>
                </View>
                <Text style={[st.rowValue, tabular, { color: entry.amount > 0 ? colors.green : colors.ink }]}>
                  {entry.amount > 0 ? '+' : ''}
                  {entry.amount}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  )

  const renderWallet = () => (
    <View style={{ flex: 1 }}>
      <ScreenHeader center="Wallet" onBack={() => go(lastTab)} />
      <ScrollView contentContainerStyle={st.detailsScroll}>
        <View style={st.walletHero}>
          <View style={st.walletIcon}>
            <Icon name="credit-card" size={28} color={verified ? colors.green : colors.ink} />
          </View>
          <Text style={st.walletTitle}>
            {verified ? 'Signed in' : account ? 'Wallet connected' : 'Sign in with your wallet'}
          </Text>
          <Text style={[st.muted13, { textAlign: 'center' }]} numberOfLines={1}>
            {walletAddress ? shortAddress(walletAddress) : 'Mobile Wallet Adapter · Solana mainnet'}
          </Text>
          {verified ? <Pill label="Verified by server" icon="check" tone="green" /> : null}
          {profile ? <Pill label={`@${profile.username}`} icon="user" /> : null}
        </View>

        <View style={st.listCard}>
          <Step
            n={1}
            done={!!account}
            title="Connect wallet"
            body="Your wallet asks to connect trenchSOS on Solana mainnet."
          />
          <View style={st.listDivider} />
          <Step
            n={2}
            done={verified}
            title="Sign to verify"
            body="Sign a short message (no transaction, no fee). The server checks it and links credits to this wallet."
          />
        </View>

        {walletError ? (
          <View style={st.banner} accessibilityRole="alert">
            <Icon name="alert-circle" size={16} color={colors.accent} />
            <Text style={st.bannerText}>{walletError}</Text>
          </View>
        ) : null}

        <View style={{ gap: 10, marginTop: 20 }}>
          {!account ? (
            <Button
              label={walletBusy ? 'Check your wallet…' : 'Connect wallet'}
              icon="link"
              disabled={walletBusy}
              onPress={() => void handleSignIn()}
            />
          ) : !verified ? (
            <Button
              label={walletBusy ? 'Check your wallet…' : 'Sign message to verify'}
              icon="edit-3"
              disabled={walletBusy}
              onPress={() => void handleVerify()}
            />
          ) : null}
          {account ? (
            <Button
              label="Disconnect"
              icon="log-out"
              variant="secondary"
              disabled={walletBusy}
              onPress={() => void handleDisconnect()}
            />
          ) : null}
          <Button
            label="Sign out of this phone"
            icon="user-x"
            variant="ghost"
            disabled={walletBusy}
            onPress={() => {
              void handleDisconnect()
              useAppStore.getState().signOut()
            }}
          />
        </View>
        <Text style={[st.fine, { textAlign: 'center', marginTop: 24 }]}>
          Signing out keeps your account on the server. Sign in with the same wallet to get it back.
        </Text>
        {__DEV__ ? (
          <Text style={[st.fine, { textAlign: 'center', marginTop: 8 }]}>Server: {API_BASE}</Text>
        ) : null}
      </ScrollView>
    </View>
  )

  const pickSound = (id: AlertSoundId) => {
    useAppStore.getState().setAlertSound(id)
    void previewSound(id).catch(() => undefined)
    // Re-register so the server sends future pushes on this sound's channel.
    if (push.state === 'on') void enablePush()
  }

  const renderSound = () => (
    <View style={{ flex: 1 }}>
      <ScreenHeader center="Alert sound" onBack={() => go('alerts')} />
      <ScrollView contentContainerStyle={st.detailsScroll}>
        <Text style={[st.muted13, { marginBottom: 12 }]}>
          Plays when a price alert fires, even with the app closed. Tap to hear it.
        </Text>
        <View style={st.listCard}>
          {ALERT_SOUNDS.map((sound, i) => {
            const selected = sound.id === alertSound
            return (
              <View key={sound.id}>
                {i > 0 ? <View style={st.listDivider} /> : null}
                <Pressable
                  onPress={() => pickSound(sound.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [st.soundRow, pressed && { opacity: 0.7 }]}
                >
                  <View style={[st.rowIconWhite, selected && { backgroundColor: colors.accent }]}>
                    <Icon
                      name={sound.id === 'default' ? 'smartphone' : 'music'}
                      size={16}
                      color={selected ? '#FFFFFF' : colors.ink}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={st.rowTitle}>{sound.label}</Text>
                    <Text style={st.muted13}>{sound.hint}</Text>
                  </View>
                  {selected ? <Icon name="check" size={18} color={colors.accent} /> : null}
                </Pressable>
              </View>
            )
          })}
        </View>
        {soundsBroken ? (
          <View style={[st.banner, { marginTop: 16 }]} accessibilityRole="alert">
            <Icon name="alert-circle" size={16} color={colors.accent} />
            <Text style={st.bannerText}>
              Custom sounds were set up by an older build and will play the phone default. Uninstall and reinstall the
              app to fix it.
            </Text>
          </View>
        ) : null}
        {push.state !== 'on' ? (
          <Text style={[st.fine, { marginTop: 16 }]}>
            Push alerts aren&apos;t active on this phone yet, so the sound only applies once they are.
          </Text>
        ) : null}

        {fullScreenAlarmSupported ? (
          <>
            <Text style={[st.eyebrow, { marginTop: 20 }]}>FULL-SCREEN ALARM</Text>
            <Pressable
              onPress={() => (fullScreenOk ? undefined : openFullScreenSettings())}
              disabled={fullScreenOk}
              style={({ pressed }) => [st.pushRow, { marginTop: 8 }, pressed && { opacity: 0.9 }]}
            >
              <View style={[st.rowIconWhite, fullScreenOk && { backgroundColor: colors.greenWash }]}>
                <Icon name="maximize" size={18} color={fullScreenOk ? colors.green : colors.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={st.rowTitle}>{fullScreenOk ? 'Full-screen alarm on' : 'Allow full-screen alarm'}</Text>
                <Text style={st.muted13}>
                  {fullScreenOk
                    ? 'With the app closed, a firing wakes the screen and rings until you dismiss it. Plays on silent.'
                    : 'Tap and turn on “Allow full screen notifications” so alarms can take over the lock screen.'}
                </Text>
              </View>
              {fullScreenOk ? null : <Icon name="external-link" size={16} color={colors.muted} />}
            </Pressable>
            <Button
              label="Test full-screen alarm"
              icon="bell"
              variant="secondary"
              onPress={() => showTestAlarm(alertSound)}
              style={{ marginTop: 10 }}
            />
            <Text style={[st.fine, { marginTop: 8 }]}>
              Tip: press the test, then lock the phone within 5 seconds to see the lock-screen version. Alarms stop
              after a minute.
            </Text>
          </>
        ) : null}

        <Pressable
          onPress={() => void openAlertSettings()}
          style={({ pressed }) => [st.pushRow, { marginTop: 16 }, pressed && { opacity: 0.9 }]}
        >
          <View style={st.rowIconWhite}>
            <Icon name="moon" size={18} color={colors.ink} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={st.rowTitle}>Ring during Do Not Disturb</Text>
            <Text style={st.muted13}>
              {Platform.OS === 'android'
                ? 'Open notification settings, pick the price-alert channel you use and turn on “Override Do Not Disturb”.'
                : 'Allow Time Sensitive notifications for trenchSOS in Settings → Focus.'}
            </Text>
          </View>
          <Icon name="external-link" size={16} color={colors.muted} />
        </Pressable>
        <Text style={[st.fine, { marginTop: 16 }]}>
          Each sound is its own notification channel, so you can also fine-tune volume or vibration per sound in Android
          settings.
        </Text>
      </ScrollView>
    </View>
  )

  const renderSquad = () =>
    squad ? (
      <SquadView
        squad={squad}
        onBack={() => {
          useAppStore.getState().closeSquad()
          go('squads')
        }}
        onOpenToken={(mint) => {
          go('search')
          void lookup(mint)
        }}
        onCall={() => setCallSheet({ withToken: false, squadId: squad.id })}
      />
    ) : (
      <View style={{ flex: 1 }}>
        <ScreenHeader center="Squad" onBack={() => go('squads')} />
        <View style={st.loading}>
          <ActivityIndicator color={colors.accent} />
        </View>
      </View>
    )

  const openSquad = (id: string) => {
    go('squad')
    void useAppStore
      .getState()
      .openSquad(id)
      .then((res) => {
        if (!res.ok) go('squads')
      })
  }

  // Wallet + username come first; the app opens once the server has both.
  if (!hydrated) return <View style={{ flex: 1, backgroundColor: colors.bg }} />
  if (!profile) return <Onboarding />
  if (firedEvent) return renderAlarm(firedEvent)

  const isTab = isTabPage(page)
  const armedCount = alerts.filter((a) => a.state === 'armed').length
  const screens: Record<Page, () => React.ReactNode> = {
    search: renderSearch,
    alerts: renderAlerts,
    watchlist: renderWatchlist,
    details: renderDetails,
    credits: renderCredits,
    wallet: renderWallet,
    sound: renderSound,
    squads: () => <SquadsHome onOpen={openSquad} />,
    squad: renderSquad,
  }

  return (
    <SafeAreaView style={st.safe} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {page === 'search' ? (
          <View style={st.topBar}>
            <View style={st.inline}>
              <Image source={LOGO} style={st.brandMark} resizeMode="contain" />
              <Text style={st.brand}>trenchSOS</Text>
              <LiveBadge status={connection} onPress={reconnectLive} />
            </View>
            <WalletButton connected={verified} onPress={() => go('wallet')} />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>{screens[page]()}</View>
        {isTab ? (
          <SafeAreaView edges={['bottom']} style={st.navWrap}>
            <View style={st.nav}>
              {TABS.map((tab) => {
                const active = page === tab.key
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => go(tab.key)}
                    accessibilityRole="tab"
                    accessibilityLabel={tab.label}
                    accessibilityState={{ selected: active }}
                    style={[st.navItem, active && st.navItemActive]}
                  >
                    <View>
                      <Icon name={tab.icon} size={21} color={active ? colors.accent : colors.ink} />
                      {tab.key === 'alerts' && armedCount > 0 ? (
                        <View style={st.navBadge}>
                          <Text style={st.navBadgeText}>{armedCount}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[st.navText, active && { color: colors.accent }]}>{tab.label}</Text>
                  </Pressable>
                )
              })}
            </View>
          </SafeAreaView>
        ) : null}
      </KeyboardAvoidingView>

      <SetAlertSheet
        visible={sheetOpen}
        token={token}
        freeAlertsUsed={freeLimit - freeLeft}
        freeAlertLimit={freeLimit}
        creditBalance={credits}
        onClose={() => setSheetOpen(false)}
        squads={squads.map((x) => ({ id: x.id, name: x.name }))}
        onConfirm={confirmAlert}
        onOpenCredits={() => {
          setSheetOpen(false)
          go('credits')
        }}
      />
      <CallSheet
        visible={!!callSheet}
        token={callSheet?.withToken ? token : null}
        squadId={callSheet?.squadId ?? null}
        onClose={() => setCallSheet(null)}
        onDone={(id) => {
          setCallSheet(null)
          openSquad(id)
        }}
      />
    </SafeAreaView>
  )
}

// ── Small pieces ────────────────────────────────────────────
function compactNumber(n: number) {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

function LiveBadge({ status, onPress }: { status: 'connecting' | 'live' | 'offline'; onPress: () => void }) {
  const tone =
    status === 'live'
      ? { fg: colors.green, bg: colors.greenWash, label: 'Live' }
      : status === 'connecting'
        ? { fg: colors.amber, bg: colors.amberWash, label: 'Connecting' }
        : { fg: colors.accent, bg: colors.accentWash, label: 'Offline' }
  return (
    <Pressable
      onPress={onPress}
      disabled={status === 'live'}
      accessibilityRole="button"
      accessibilityLabel={`Server connection: ${tone.label}`}
      style={[st.liveBadge, { backgroundColor: tone.bg }]}
    >
      <View style={[st.liveDot, { backgroundColor: tone.fg }]} />
      <Text style={[st.liveText, { color: tone.fg }]}>{tone.label}</Text>
    </Pressable>
  )
}

function WalletButton({ connected, onPress }: { connected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={connected ? 'Wallet connected' : 'Connect wallet'}
      style={({ pressed }) => [st.walletBtn, pressed && { backgroundColor: colors.surface }]}
    >
      <Icon name="credit-card" size={16} color={colors.ink} />
      <Text style={st.walletBtnText}>{connected ? 'Wallet' : 'Connect'}</Text>
      <View style={[st.walletDot, { backgroundColor: connected ? colors.green : colors.subtle }]} />
    </Pressable>
  )
}

function StatTile({ label, value, icon }: { label: string; value: string; icon: IconName }) {
  return (
    <View style={st.tile}>
      <Text style={st.tileLabel}>{label}</Text>
      <Text style={[st.tileValue, tabular]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <View style={{ alignSelf: 'flex-end' }}>
        <Icon name={icon} size={20} color={colors.muted} />
      </View>
    </View>
  )
}

function SectionTitle({ title, detail }: { title: string; detail?: string }) {
  return (
    <View style={st.section}>
      <Text style={st.sectionTitle}>{title}</Text>
      {detail ? <Text style={st.muted13}>{detail}</Text> : null}
    </View>
  )
}

function Step({ n, done, title, body }: { n: number; done: boolean; title: string; body: string }) {
  return (
    <View style={st.listRow}>
      <View style={[st.stepNum, done && { backgroundColor: colors.green, borderColor: colors.green }]}>
        {done ? <Icon name="check" size={14} color={colors.bg} /> : <Text style={st.stepNumText}>{n}</Text>}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={st.rowTitle}>{title}</Text>
        <Text style={st.muted13}>{body}</Text>
      </View>
    </View>
  )
}

/** "Slide to exit" pill from the reference: drag the knob to the end to dismiss. */
function SlideToDismiss({ label, onDismiss }: { label: string; onDismiss: () => void }) {
  const [x] = useState(() => new Animated.Value(0))
  const [max, setMax] = useState(0)
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderMove: (_, g) => x.setValue(Math.max(0, Math.min(max, g.dx))),
        onPanResponderRelease: (_, g) => {
          if (g.dx > max * 0.7) {
            Animated.timing(x, { toValue: max, duration: 120, useNativeDriver: false }).start(() => onDismiss())
          } else {
            Animated.spring(x, { toValue: 0, useNativeDriver: false }).start()
          }
        },
      }),
    [x, max, onDismiss],
  )
  return (
    <View
      style={st.slider}
      onLayout={(e) => setMax(e.nativeEvent.layout.width - 64)}
      accessibilityRole="button"
      accessibilityLabel="Dismiss alarm"
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={onDismiss}
    >
      <Animated.Text
        style={[
          st.sliderText,
          { opacity: x.interpolate({ inputRange: [0, 120], outputRange: [1, 0], extrapolate: 'clamp' }) },
        ]}
      >
        {label}
      </Animated.Text>
      <Animated.View style={[st.sliderKnob, { transform: [{ translateX: x }] }]} {...responder.panHandlers}>
        <Icon name="chevron-right" size={22} color={colors.bg} />
      </Animated.View>
    </View>
  )
}

const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  column: { width: '100%', maxWidth: 520, alignSelf: 'center' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  topBar: {
    height: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  brandMark: { width: 30, height: 30 },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 8,
    height: 22,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  liveText: { fontSize: 11, fontFamily: font.semibold },
  brand: { color: colors.ink, fontFamily: font.display, fontSize: 19, letterSpacing: -0.3, marginRight: 4 },

  // Search
  searchScroll: { flexGrow: 1, paddingHorizontal: 16, paddingBottom: 32, paddingTop: 4 },
  searchIdle: { justifyContent: 'center', paddingBottom: 120 },
  searchField: {
    height: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: 31,
    paddingLeft: 20,
    paddingRight: 11,
  },
  searchInput: { flex: 1, minWidth: 0, height: '100%', color: colors.ink, fontSize: 16, fontFamily: font.regular },
  hint: { color: colors.muted, fontSize: 13, fontFamily: font.regular, textAlign: 'center', marginTop: 12 },
  demoBlock: { marginTop: 40, alignItems: 'center' },
  demoLabel: { color: colors.subtle, fontFamily: font.semibold, fontSize: 11, letterSpacing: 1.4, marginBottom: 12 },
  demoChips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  demoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingLeft: 5,
    paddingRight: 13,
    height: 34,
  },
  demoChipText: { color: colors.ink, fontFamily: font.semibold, fontSize: 13 },
  loading: { alignItems: 'center', gap: 10, marginTop: 40 },
  loadingText: { color: colors.muted, fontFamily: font.medium, fontSize: 13 },

  // Generic page
  page: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 32,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  detailsScroll: { paddingHorizontal: 16, paddingBottom: 32, width: '100%', maxWidth: 560, alignSelf: 'center' },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    marginBottom: 16,
  },
  pageTitle: { color: colors.ink, fontSize: 34, fontFamily: font.bold, letterSpacing: -1 },
  eyebrow: { color: colors.muted, fontFamily: font.display, fontSize: 12, letterSpacing: 1.5 },
  rowTitle: { color: colors.ink, fontSize: 15, fontFamily: font.semibold },
  rowValue: { color: colors.ink, fontSize: 15, fontFamily: font.display },
  muted13: { color: colors.muted, fontSize: 13, fontFamily: font.regular, marginTop: 1 },
  priceSmall: { color: colors.ink, fontSize: 16, fontFamily: font.display },
  link: { color: colors.accent, fontSize: 13, fontFamily: font.semibold },
  headerSymbol: { color: colors.ink, fontFamily: font.display, fontSize: 17, letterSpacing: 0.5 },
  section: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 28,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  sectionTitle: { color: colors.ink, fontSize: 19, fontFamily: font.bold, letterSpacing: -0.3 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.accentWash,
    borderRadius: 18,
    padding: 14,
    marginTop: 12,
  },
  bannerText: { flex: 1, color: colors.accent, fontSize: 13, fontFamily: font.semibold, lineHeight: 18 },
  inlineError: { color: colors.accent, fontSize: 13, fontFamily: font.medium, marginTop: 12 },
  fine: {
    color: colors.muted,
    fontSize: 12,
    fontFamily: font.regular,
    lineHeight: 17,
    marginTop: 10,
    paddingHorizontal: 4,
  },
  notice: { backgroundColor: colors.surface, borderRadius: 20, padding: 16 },
  dot: { width: 8, height: 8, borderRadius: 4 },

  // Wallet button
  walletBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 38,
    paddingHorizontal: 13,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.border,
  },
  walletBtnText: { color: colors.ink, fontSize: 13, fontFamily: font.semibold },
  walletDot: { width: 7, height: 7, borderRadius: 4 },

  // Alerts
  pushRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 14,
    marginTop: 6,
  },
  balance: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 28,
    padding: 20,
  },
  balanceValue: { color: colors.ink, fontSize: 44, fontFamily: font.display, letterSpacing: -1, marginTop: 4 },
  group: { backgroundColor: colors.surface, borderRadius: 28, padding: 6, gap: 6, marginTop: 12 },
  alertCard: { backgroundColor: colors.bg, borderRadius: 22, padding: 14 },
  alertTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  alertBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.surface,
  },
  alertPrices: { flex: 1, color: colors.ink, fontSize: 14, fontFamily: font.displayMedium },
  watchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.bg,
    borderRadius: 22,
    padding: 14,
  },

  // Details
  hero: {
    backgroundColor: colors.surface,
    borderRadius: 28,
    padding: 18,
    minHeight: 250,
    justifyContent: 'space-between',
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroName: { color: colors.muted, fontFamily: font.display, fontSize: 15, letterSpacing: 1.5 },
  heroCenter: { alignItems: 'center', paddingVertical: 20 },
  heroPrice: { color: colors.ink, fontFamily: font.display, fontSize: 48, letterSpacing: -1.5 },
  heroUnit: { color: colors.subtle, fontFamily: font.display, fontSize: 14, letterSpacing: 2, marginTop: 4 },
  heroBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tiles: { flexDirection: 'row', gap: 6, marginTop: 6 },
  tile: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 14,
    minHeight: 112,
    justifyContent: 'space-between',
  },
  tileLabel: { color: colors.muted, fontFamily: font.medium, fontSize: 11, letterSpacing: 1 },
  tileValue: { color: colors.ink, fontFamily: font.display, fontSize: 18, marginTop: 6 },
  listCard: { backgroundColor: colors.surface, borderRadius: 24, paddingHorizontal: 14 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  listDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  soundRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconWhite: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  holderRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  holderRank: { width: 20, color: colors.subtle, fontFamily: font.display, fontSize: 14 },
  barTrack: { height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: 8, overflow: 'hidden' },
  barFill: { height: 4, borderRadius: 2 },
  footerBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surface,
    backgroundColor: colors.bg,
  },

  // Alarm
  alarm: { flex: 1, backgroundColor: '#FCEFEF', alignItems: 'center', paddingHorizontal: 20 },
  slider: {
    width: '78%',
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.bg,
    justifyContent: 'center',
    padding: 6,
    marginTop: 12,
  },
  sliderText: {
    position: 'absolute',
    alignSelf: 'center',
    color: colors.ink,
    fontFamily: font.medium,
    fontSize: 16,
    left: 84,
  },
  sliderKnob: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alarmTitle: { color: colors.ink, fontFamily: font.bold, fontSize: 48, letterSpacing: -1.5, marginTop: 28 },
  alarmSub: { color: colors.ink, fontFamily: font.medium, fontSize: 15, marginTop: 2 },
  rings: { width: 300, height: 300, alignItems: 'center', justifyContent: 'center', marginTop: 18 },
  ring: {
    position: 'absolute',
    backgroundColor: 'rgba(201,48,48,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(201,48,48,0.18)',
  },
  ringCore: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.accent,
    shadowOpacity: 0.25,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  alarmMove: { fontFamily: font.display, fontSize: 64, letterSpacing: -2, marginTop: 6 },
  alarmCaption: { color: colors.ink, fontFamily: font.bold, fontSize: 13, letterSpacing: 3 },
  alarmCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    alignSelf: 'stretch',
    backgroundColor: colors.bg,
    borderRadius: 24,
    padding: 14,
    marginTop: 'auto',
  },
  alarmActions: { flexDirection: 'row', gap: 8, alignSelf: 'stretch', marginTop: 8, marginBottom: 8 },

  // Credits
  creditHero: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: 28, paddingVertical: 30, gap: 4 },
  creditBig: { color: colors.ink, fontSize: 72, fontFamily: font.display, letterSpacing: -2, marginBottom: 8 },
  packs: { flexDirection: 'row', gap: 6 },
  pack: { flex: 1, backgroundColor: colors.surface, borderRadius: 24, padding: 14 },
  packTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  packCredits: { color: colors.ink, fontSize: 36, fontFamily: font.display, letterSpacing: -1, marginTop: 14 },

  // Wallet
  walletHero: { alignItems: 'center', gap: 6, paddingVertical: 24, marginBottom: 12 },
  walletIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  walletTitle: { color: colors.ink, fontSize: 24, fontFamily: font.bold, letterSpacing: -0.5 },
  stepNum: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: colors.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: { color: colors.ink, fontSize: 13, fontFamily: font.bold },

  // Floating nav (reference: pill bar with icon + label, active item tinted)
  navWrap: { backgroundColor: 'transparent', paddingHorizontal: 16, paddingTop: 6 },
  nav: {
    flexDirection: 'row',
    backgroundColor: colors.bg,
    borderRadius: 30,
    padding: 6,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, height: 60, borderRadius: 24 },
  navItemActive: { backgroundColor: colors.surface },
  navText: { color: colors.ink, fontSize: 12, fontFamily: font.medium },
  navBadge: {
    position: 'absolute',
    top: -6,
    right: -10,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg,
  },
  navBadgeText: { color: colors.bg, fontSize: 9, fontFamily: font.bold },
})
