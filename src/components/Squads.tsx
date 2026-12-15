import { useState } from 'react'
import * as Clipboard from 'expo-clipboard'
import * as Linking from 'expo-linking'
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAppStore } from '../store/app-store'
import type { SquadAlert, SquadDetail, SquadPost, SquadSummary, TokenInfo } from '../types/trench'
import {
  formatCompactUsd,
  formatPct,
  formatPrice,
  isSolanaAddress,
  ruleLabel,
  shortAddress,
  timeAgo,
} from '../utils/format'
import { Attribution, Button, colors, EmptyState, font, Icon, IconButton, Pill, ScreenHeader, tabular, TokenLogo } from './ui'

// ── helpers ─────────────────────────────────────────────────

/** Red flags and reassurances from a call's snapshot, worst first. */
function postFlags(stats: SquadPost['stats']) {
  const flags: { label: string; bad: boolean }[] = []
  if (stats.honeypot) flags.push({ label: 'Honeypot', bad: true })
  if (stats.mintAuthority) flags.push({ label: 'Mint authority on', bad: true })
  if (stats.freezeAuthority) flags.push({ label: 'Freeze authority on', bad: true })
  if (stats.liquidityUsd != null && stats.liquidityUsd < 50_000) flags.push({ label: 'Thin liquidity', bad: true })
  if (stats.top10Pct != null && stats.top10Pct > 50)
    flags.push({ label: `Top 10 hold ${stats.top10Pct.toFixed(0)}%`, bad: true })
  if (!flags.length) flags.push({ label: 'No red flags', bad: false })
  return flags
}

const inviteLink = (code: string) => Linking.createURL(`join/${code}`)

function shareInvite(squad: { name: string; code: string }) {
  void Share.share({
    message: `Join my squad "${squad.name}" on trenchSOS.\nInvite code: ${squad.code}\n${inviteLink(squad.code)}`,
  })
}

function confirm(title: string, body: string, action: string, onYes: () => void) {
  Alert.alert(title, body, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onYes },
  ])
}

// ── Squads tab ──────────────────────────────────────────────

export function SquadsHome({ onOpen }: { onOpen: (id: string) => void }) {
  const squads = useAppStore((s) => s.squads)
  const profile = useAppStore((s) => s.profile)
  const [mode, setMode] = useState<'none' | 'create' | 'join'>('none')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const openForm = (next: 'create' | 'join') => {
    setMode(mode === next ? 'none' : next)
    setText('')
    setError(null)
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    const store = useAppStore.getState()
    const res = mode === 'create' ? await store.createSquad(text) : await store.joinSquad(text)
    setBusy(false)
    if (!res.ok) return setError(res.error)
    const opened = useAppStore.getState().squad
    setMode('none')
    setText('')
    if (opened) onOpen(opened.id)
  }

  return (
    <ScrollView
      contentContainerStyle={st.page}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <View style={st.titleRow}>
        <Text style={st.pageTitle}>Squads</Text>
        {profile ? <Pill label={`@${profile.username}`} icon="user" /> : null}
      </View>
      <Text style={st.lede}>
        Private groups. When someone calls a token, everyone&apos;s phone rings with its safety check. Squad alerts ring
        the whole squad.
      </Text>

      <View style={st.tiles}>
        <Pressable
          onPress={() => openForm('create')}
          style={({ pressed }) => [st.tile, mode === 'create' && st.tileActive, pressed && { opacity: 0.9 }]}
        >
          <View style={[st.tileIcon, { backgroundColor: colors.accent }]}>
            <Icon name="plus" size={18} color="#FFFFFF" />
          </View>
          <Text style={st.tileTitle}>Create squad</Text>
          <Text style={st.tileBody}>Get an invite code</Text>
        </Pressable>
        <Pressable
          onPress={() => openForm('join')}
          style={({ pressed }) => [st.tile, mode === 'join' && st.tileActive, pressed && { opacity: 0.9 }]}
        >
          <View style={st.tileIcon}>
            <Icon name="log-in" size={18} color={colors.ink} />
          </View>
          <Text style={st.tileTitle}>Join squad</Text>
          <Text style={st.tileBody}>Enter a code</Text>
        </Pressable>
      </View>

      {mode !== 'none' ? (
        <View style={st.form}>
          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(
                mode === 'join'
                  ? t
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, '')
                      .slice(0, 8)
                  : t.slice(0, 32),
              )
              setError(null)
            }}
            placeholder={mode === 'create' ? 'Squad name' : 'Invite code (8 characters)'}
            placeholderTextColor={colors.subtle}
            autoCapitalize={mode === 'join' ? 'characters' : 'words'}
            autoCorrect={false}
            autoFocus
            onSubmitEditing={() => void submit()}
            style={[st.input, mode === 'join' && st.codeInput]}
          />
          {error ? <Text style={st.errorText}>{capitalize(error)}</Text> : null}
          <Button
            label={busy ? 'Working…' : mode === 'create' ? 'Create squad' : 'Join squad'}
            icon={mode === 'create' ? 'users' : 'log-in'}
            disabled={busy || (mode === 'create' ? text.trim().length < 2 : text.length !== 8)}
            onPress={() => void submit()}
          />
        </View>
      ) : null}

      <Text style={st.section}>YOUR SQUADS</Text>
      {squads.length === 0 ? (
        <EmptyState
          icon="users"
          title="No squads yet"
          body="Create one and share the code, or join with a code a friend sent you."
        />
      ) : (
        <View style={st.group}>
          {squads.map((squad) => (
            <SquadRow key={squad.id} squad={squad} onPress={() => onOpen(squad.id)} />
          ))}
        </View>
      )}
    </ScrollView>
  )
}

function SquadRow({ squad, onPress }: { squad: SquadSummary; onPress: () => void }) {
  const last = squad.lastPost
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.row, pressed && { opacity: 0.8 }]}>
      <View style={st.avatar}>
        <Text style={st.avatarText}>{squad.name.slice(0, 1).toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={st.inline}>
          <Text style={st.rowTitle} numberOfLines={1}>
            {squad.name}
          </Text>
          {squad.isOwner ? <Pill label="Owner" /> : null}
        </View>
        <Text style={st.muted13} numberOfLines={1}>
          {last
            ? `@${last.author} called ${last.token.symbol} · ${timeAgo(last.ts)}`
            : `${squad.memberCount} member${squad.memberCount === 1 ? '' : 's'} · no calls yet`}
        </Text>
      </View>
      <Icon name="chevron-right" size={18} color={colors.subtle} />
    </Pressable>
  )
}

// ── One squad ───────────────────────────────────────────────

export function SquadView({
  squad,
  onBack,
  onOpenToken,
  onCall,
}: {
  squad: SquadDetail
  onBack: () => void
  onOpenToken: (mint: string) => void
  onCall: () => void
}) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const store = useAppStore.getState()

  const run = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const res = await p
    if (!res.ok) setError(res.error ?? 'Something went wrong.')
    return res.ok
  }

  const copyCode = async () => {
    await Clipboard.setStringAsync(squad.code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader center={squad.name} onBack={onBack} />
      <ScrollView contentContainerStyle={st.detail} showsVerticalScrollIndicator={false}>
        {error ? (
          <Pressable onPress={() => setError(null)} style={st.banner} accessibilityRole="alert">
            <Icon name="alert-circle" size={16} color={colors.accent} />
            <Text style={st.bannerText}>{capitalize(error)}</Text>
          </Pressable>
        ) : null}

        <View style={st.invite}>
          <View style={{ flex: 1 }}>
            <Text style={st.eyebrow}>INVITE CODE</Text>
            <Text style={[st.code, tabular]} selectable>
              {squad.code}
            </Text>
            <Text style={st.muted13}>
              {squad.memberCount} member{squad.memberCount === 1 ? '' : 's'} · only people with the code can join
            </Text>
          </View>
          <View style={{ gap: 8 }}>
            <IconButton name={copied ? 'check' : 'copy'} label="Copy invite code" onPress={() => void copyCode()} />
            <IconButton name="share-2" label="Share invite" onPress={() => shareInvite(squad)} />
          </View>
        </View>

        <Button label="Call a token" icon="radio" onPress={onCall} />
        <Text style={[st.fine, { textAlign: 'center' }]}>Rings everyone else in the squad with its safety check.</Text>

        <Text style={st.section}>CALLS</Text>
        {squad.posts.length === 0 ? (
          <EmptyState
            icon="radio"
            title="No calls yet"
            body="Call a token and the whole squad gets it on their phone."
          />
        ) : (
          <View style={{ gap: 10 }}>
            {squad.posts.map((post) => (
              <PostCard key={post.id} post={post} onPress={() => onOpenToken(post.mint)} />
            ))}
          </View>
        )}

        <Text style={st.section}>SQUAD ALERTS</Text>
        {squad.alerts.length === 0 ? (
          <Text style={st.muted13}>
            Set an alert on any token and choose this squad under &quot;Ring&quot;. It rings every member.
          </Text>
        ) : (
          <View style={st.group}>
            {squad.alerts.map((alert) => (
              <SquadAlertRow
                key={alert.id}
                alert={alert}
                canDelete={alert.mine || squad.isOwner}
                onOpen={() => onOpenToken(alert.mint)}
                onDelete={() =>
                  void run(
                    (async () => {
                      await store.deleteAlert(alert.id)
                      return store.openSquad(squad.id)
                    })(),
                  )
                }
              />
            ))}
          </View>
        )}

        <Text style={st.section}>MEMBERS</Text>
        <View style={st.group}>
          {squad.members.map((m) => (
            <View key={m.username} style={st.row}>
              <View style={[st.avatar, st.avatarSmall]}>
                <Text style={[st.avatarText, { fontSize: 14 }]}>{m.username.slice(0, 1).toUpperCase()}</Text>
              </View>
              <Text style={[st.rowTitle, { flex: 1 }]} numberOfLines={1}>
                @{m.username}
                {m.you ? <Text style={st.muted13}> (you)</Text> : null}
              </Text>
              {m.isOwner ? <Pill label="Owner" icon="star" /> : null}
              {squad.isOwner && !m.you ? (
                <IconButton
                  name="user-x"
                  label={`Remove @${m.username}`}
                  tone="plain"
                  onPress={() =>
                    confirm(
                      `Remove @${m.username}?`,
                      'Their squad alerts are removed too.',
                      'Remove',
                      () => void run(store.removeSquadMember(squad.id, m.username)),
                    )
                  }
                />
              ) : null}
            </View>
          ))}
        </View>

        <View style={{ gap: 10, marginTop: 24 }}>
          {squad.isOwner ? (
            <Button
              label="New invite code"
              icon="refresh-cw"
              variant="secondary"
              onPress={() =>
                confirm(
                  'Reset the invite code?',
                  'The current code stops working. Members stay.',
                  'Reset',
                  () => void run(store.resetSquadCode(squad.id)),
                )
              }
            />
          ) : null}
          <Button
            label="Leave squad"
            icon="log-out"
            variant="secondary"
            onPress={() =>
              confirm(
                `Leave ${squad.name}?`,
                squad.isOwner
                  ? 'Ownership passes to the longest-standing member. Your squad alerts are removed.'
                  : 'Your squad alerts are removed. You can rejoin with the code.',
                'Leave',
                () => void run(store.leaveSquad(squad.id)).then((ok) => ok && onBack()),
              )
            }
          />
          {squad.isOwner ? (
            <Button
              label="Delete squad"
              icon="trash-2"
              variant="ghost"
              onPress={() =>
                confirm(
                  `Delete ${squad.name}?`,
                  'Removes it for everyone, with its calls and alerts.',
                  'Delete',
                  () => void run(store.deleteSquad(squad.id)).then((ok) => ok && onBack()),
                )
              }
            />
          ) : null}
        </View>
        {squad.posts.length || squad.alerts.length ? <Attribution /> : null}
      </ScrollView>
    </View>
  )
}

function PostCard({ post, onPress }: { post: SquadPost; onPress: () => void }) {
  const flags = postFlags(post.stats)
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.post, pressed && { opacity: 0.9 }]}>
      <View style={st.inline}>
        <TokenLogo uri={post.token.imageUrl} symbol={post.token.symbol} size={40} />
        <View style={{ flex: 1 }}>
          <Text style={st.rowTitle} numberOfLines={1}>
            {post.token.symbol} <Text style={st.muted13}>{post.token.name}</Text>
          </Text>
          <Text style={st.muted13} numberOfLines={1}>
            {post.you ? 'You' : `@${post.author}`} called · {timeAgo(post.ts)}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[st.price, tabular]}>{formatPrice(post.price)}</Text>
          {post.stats.change24hPct != null ? (
            <Text style={[st.muted13, tabular, { color: post.stats.change24hPct >= 0 ? colors.green : colors.accent }]}>
              {formatPct(post.stats.change24hPct, 1)} 24h
            </Text>
          ) : null}
        </View>
      </View>
      {post.note ? <Text style={st.note}>“{post.note}”</Text> : null}
      <View style={st.stats}>
        <Stat label="Liquidity" value={formatCompactUsd(post.stats.liquidityUsd)} />
        <Stat label="Mcap" value={formatCompactUsd(post.stats.marketCapUsd)} />
        <Stat label="Top 10" value={post.stats.top10Pct != null ? `${post.stats.top10Pct.toFixed(0)}%` : '—'} />
      </View>
      <View style={st.flags}>
        {flags.map((f) => (
          <Pill
            key={f.label}
            label={f.label}
            icon={f.bad ? 'alert-triangle' : 'check'}
            tone={f.bad ? 'accent' : 'green'}
          />
        ))}
      </View>
    </Pressable>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={st.stat}>
      <Text style={st.statLabel}>{label}</Text>
      <Text style={[st.statValue, tabular]}>{value}</Text>
    </View>
  )
}

function SquadAlertRow({
  alert,
  canDelete,
  onOpen,
  onDelete,
}: {
  alert: SquadAlert
  canDelete: boolean
  onOpen: () => void
  onDelete: () => void
}) {
  const fired = alert.state === 'fired'
  return (
    <Pressable onPress={onOpen} style={({ pressed }) => [st.row, pressed && { opacity: 0.8 }]}>
      <TokenLogo uri={alert.token.imageUrl} symbol={alert.token.symbol} size={36} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={st.rowTitle} numberOfLines={1}>
          {alert.token.symbol} · {ruleLabel(alert.direction, alert.thresholdPct)}
        </Text>
        <Text style={st.muted13} numberOfLines={1}>
          by {alert.mine ? 'you' : `@${alert.by}`} · from {formatPrice(alert.refPrice)}
        </Text>
      </View>
      <Pill label={fired ? 'Fired' : 'Armed'} icon={fired ? 'bell' : 'shield'} tone={fired ? 'accent' : 'green'} />
      {canDelete ? (
        <IconButton
          name="trash-2"
          label="Delete squad alert"
          tone="plain"
          onPress={() => confirm('Delete this squad alert?', 'It stops ringing the squad.', 'Delete', onDelete)}
        />
      ) : null}
    </Pressable>
  )
}

// ── Call sheet ──────────────────────────────────────────────

/**
 * Call a token to a squad. Opened from a token card (token given, pick the
 * squad) or from a squad (squad given, paste the token address).
 */
export function CallSheet({
  visible,
  token,
  squadId,
  onClose,
  onDone,
}: {
  visible: boolean
  token: TokenInfo | null
  squadId: string | null
  onClose: () => void
  onDone: (squadId: string) => void
}) {
  if (!visible) return null
  return (
    <CallSheetContent
      key={`${token?.address ?? ''}:${squadId ?? ''}`}
      token={token}
      squadId={squadId}
      onClose={onClose}
      onDone={onDone}
    />
  )
}

function CallSheetContent({
  token,
  squadId,
  onClose,
  onDone,
}: {
  token: TokenInfo | null
  squadId: string | null
  onClose: () => void
  onDone: (squadId: string) => void
}) {
  const insets = useSafeAreaInsets()
  const squads = useAppStore((s) => s.squads)
  const [target, setTarget] = useState<string | null>(squadId ?? squads[0]?.id ?? null)
  const [mint, setMint] = useState(token?.address ?? '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const validMint = isSolanaAddress(mint.trim())

  const send = async () => {
    if (!target || !validMint) return
    setBusy(true)
    setError(null)
    const res = await useAppStore.getState().callToken(target, mint.trim(), note)
    setBusy(false)
    if (!res.ok) return setError(res.error)
    onDone(target)
  }

  const paste = async () => {
    const text = (await Clipboard.getStringAsync()).trim()
    if (text) setMint(text)
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close" />
        <View style={[st.sheet, { marginBottom: Math.max(insets.bottom, 8) }]}>
          <Text style={st.sheetTitle}>CALL TO SQUAD</Text>

          {token ? (
            <View style={st.inline}>
              <TokenLogo uri={token.imageUrl} symbol={token.symbol} color={token.brandColor} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={st.rowTitle}>{token.symbol}</Text>
                <Text style={st.muted13}>
                  {formatPrice(token.priceUsd)} · {shortAddress(token.address)}
                </Text>
              </View>
              <Attribution style={{ marginTop: 0, padding: 4 }} />
            </View>
          ) : (
            <View style={st.mintRow}>
              <TextInput
                value={mint}
                onChangeText={(t) => {
                  setMint(t)
                  setError(null)
                }}
                placeholder="Paste token address"
                placeholderTextColor={colors.subtle}
                autoCapitalize="none"
                autoCorrect={false}
                style={[st.input, { flex: 1 }]}
              />
              <IconButton name="clipboard" label="Paste" onPress={() => void paste()} />
            </View>
          )}

          {squads.length === 0 ? (
            <Text style={st.errorText}>Join or create a squad first (Squads tab).</Text>
          ) : (
            <>
              <Text style={st.eyebrow}>SQUAD</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {squads.map((sq) => {
                  const active = sq.id === target
                  return (
                    <Pressable
                      key={sq.id}
                      onPress={() => setTarget(sq.id)}
                      style={[st.chip, active && st.chipActive]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                    >
                      <Icon name="users" size={14} color={active ? colors.bg : colors.ink} />
                      <Text style={[st.chipText, active && { color: colors.bg }]}>{sq.name}</Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
            </>
          )}

          <TextInput
            value={note}
            onChangeText={(t) => setNote(t.slice(0, 140))}
            placeholder="Add a note (optional)"
            placeholderTextColor={colors.subtle}
            style={st.input}
          />

          {error ? <Text style={st.errorText}>{capitalize(error)}</Text> : null}

          <View style={st.actions}>
            <Button label="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
            <Button
              label={busy ? 'Calling…' : 'Ring squad'}
              icon="radio"
              disabled={busy || !target || !validMint}
              onPress={() => void send()}
              style={{ flex: 1 }}
            />
          </View>
          <Text style={[st.fine, { textAlign: 'center' }]}>
            Everyone else in the squad gets a ringing notification with this token&apos;s safety check.
          </Text>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const st = StyleSheet.create({
  page: { padding: 20, paddingBottom: 120, gap: 12 },
  detail: { padding: 20, paddingTop: 4, paddingBottom: 60, gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pageTitle: { color: colors.ink, fontSize: 32, fontFamily: font.display, letterSpacing: -1 },
  lede: { color: colors.muted, fontSize: 14, fontFamily: font.regular, lineHeight: 20 },
  tiles: { flexDirection: 'row', gap: 12, marginTop: 4 },
  tile: { flex: 1, backgroundColor: colors.surface, borderRadius: 24, padding: 16, gap: 4 },
  tileActive: { borderWidth: 1.5, borderColor: colors.ink, padding: 14.5 },
  tileIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  tileTitle: { color: colors.ink, fontSize: 16, fontFamily: font.semibold },
  tileBody: { color: colors.muted, fontSize: 13, fontFamily: font.regular },
  form: { backgroundColor: colors.surface, borderRadius: 24, padding: 14, gap: 10 },
  input: {
    backgroundColor: colors.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    height: 50,
    color: colors.ink,
    fontSize: 16,
    fontFamily: font.medium,
  },
  codeInput: { fontFamily: font.display, fontSize: 22, letterSpacing: 4, textAlign: 'center' },
  section: { color: colors.muted, fontSize: 12, fontFamily: font.semibold, letterSpacing: 1, marginTop: 14 },
  group: { backgroundColor: colors.surface, borderRadius: 24, padding: 6, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 18 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSmall: { width: 34, height: 34, borderRadius: 17 },
  avatarText: { color: colors.bg, fontSize: 18, fontFamily: font.display },
  rowTitle: { color: colors.ink, fontSize: 15, fontFamily: font.semibold, flexShrink: 1 },
  muted13: { color: colors.muted, fontSize: 13, fontFamily: font.regular },
  fine: { color: colors.subtle, fontSize: 12, fontFamily: font.regular },
  eyebrow: { color: colors.muted, fontSize: 11, fontFamily: font.semibold, letterSpacing: 1 },
  invite: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 28,
    padding: 20,
  },
  code: { color: colors.ink, fontSize: 30, fontFamily: font.display, letterSpacing: 3, marginVertical: 4 },
  post: { backgroundColor: colors.surface, borderRadius: 24, padding: 14, gap: 10 },
  price: { color: colors.ink, fontSize: 15, fontFamily: font.displayMedium },
  note: { color: colors.ink, fontSize: 14, fontFamily: font.medium, fontStyle: 'italic' },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: colors.bg, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 10 },
  statLabel: { color: colors.muted, fontSize: 11, fontFamily: font.medium },
  statValue: { color: colors.ink, fontSize: 14, fontFamily: font.semibold, marginTop: 2 },
  flags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentWash,
    borderRadius: 16,
    padding: 12,
  },
  bannerText: { flex: 1, color: colors.accent, fontSize: 13, fontFamily: font.medium },
  errorText: { color: colors.accent, fontSize: 13, fontFamily: font.medium },
  backdrop: { flex: 1, backgroundColor: 'rgba(10,10,10,0.35)' },
  sheet: { backgroundColor: colors.bg, borderRadius: 32, marginHorizontal: 8, padding: 20, gap: 12 },
  sheetTitle: {
    color: colors.ink,
    fontSize: 15,
    fontFamily: font.display,
    letterSpacing: 2,
    textAlign: 'center',
  },
  mintRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.ink },
  chipText: { color: colors.ink, fontFamily: font.semibold, fontSize: 14 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
})
