import { useRef, useState } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { AlertDirection, TokenInfo } from '../types/trench'
import { formatPrice, formatThreshold, targetPrices } from '../utils/format'
import { Attribution, Button, colors, font, Icon, IconButton, tabular, TokenLogo } from './ui'

const PRESETS = [5, 10, 25] as const
const SPACING = 9 // px between ruler ticks; one tick = one 0.5% step
const TICKS = 71

export interface SetAlertSheetProps {
  visible: boolean
  token: TokenInfo | null
  freeAlertsUsed: number
  freeAlertLimit: number
  creditBalance: number
  onClose: () => void
  /** Squads the alert can ring instead of just this phone. */
  squads?: { id: string; name: string }[]
  /** Resolves with an error message to show, or null on success. */
  onConfirm: (direction: AlertDirection, thresholdPct: number, squadId: string | null) => Promise<string | null>
  onOpenCredits: () => void
}

function clamp(value: number) {
  return Math.min(95, Math.max(0.5, Math.round(value * 2) / 2))
}

export function SetAlertSheet(props: SetAlertSheetProps) {
  if (!props.visible || !props.token) return null
  return <SheetContent key={props.token.address} {...props} token={props.token} />
}

function SplitPrice({ value, size }: { value: string; size: number }) {
  // "$" in a quieter tone, digits in ink — as in the reference.
  return (
    <Text numberOfLines={1} adjustsFontSizeToFit style={[s.price, tabular, { fontSize: size }]}>
      <Text style={{ color: colors.subtle }}>$</Text>
      {value.replace(/^\$/, '')}
    </Text>
  )
}

function SheetContent({
  visible,
  token,
  freeAlertsUsed,
  freeAlertLimit,
  creditBalance,
  onClose,
  onConfirm,
  onOpenCredits,
  squads = [],
}: SetAlertSheetProps & { token: TokenInfo }) {
  const insets = useSafeAreaInsets()
  const [direction, setDirection] = useState<AlertDirection>('up')
  const [pct, setPct] = useState(10)
  const [custom, setCustom] = useState(false)
  const [customText, setCustomText] = useState('10')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ringTo, setRingTo] = useState<string | null>(null)
  const drag = useRef<{ x: number; start: number } | null>(null)

  const apply = (next: number, isCustom: boolean) => {
    const value = clamp(next)
    setPct(value)
    setCustom(isCustom)
    setCustomText(formatThreshold(value))
    setError(null)
  }

  const { high, low } = targetPrices(token.priceUsd, pct, direction)
  const sign = direction === 'up' ? '+' : direction === 'down' ? '−' : '±'
  const deltaColor = direction === 'up' ? colors.green : direction === 'down' ? colors.accent : colors.amber
  const needsCredit = freeAlertsUsed >= freeAlertLimit
  const blocked = needsCredit && creditBalance < 1
  // Ticks scroll as the value changes; pattern repeats every 5 ticks.
  const steps = Math.round(pct * 2)
  const tickShift = -((steps % 5) * SPACING)

  const confirm = async () => {
    if (blocked) {
      setError('Free alerts used up. Add credits to arm this one.')
      return
    }
    setBusy(true)
    setError(null)
    const problem = await onConfirm(direction, pct, ringTo)
    setBusy(false)
    if (problem) setError(problem)
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close alert sheet" />
        <View style={s.handle} />
        <View style={[s.sheet, { marginBottom: Math.max(insets.bottom, 8) }]}>
          <Text style={s.title}>SET PRICE ALERT</Text>
          <View style={s.tokenLine}>
            <TokenLogo uri={token.imageUrl} symbol={token.symbol} color={token.brandColor} size={20} />
            <Text style={s.tokenLineText}>
              {token.symbol} · now {formatPrice(token.priceUsd)}
            </Text>
          </View>

          <View style={s.segment} accessibilityRole="tablist">
            {(
              [
                ['up', 'trending-up', 'Up'],
                ['down', 'trending-down', 'Down'],
                ['either', 'shuffle', 'Either'],
              ] as const
            ).map(([key, icon, label]) => {
              const active = direction === key
              return (
                <Pressable
                  key={key}
                  onPress={() => setDirection(key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  style={[s.segmentItem, active && s.segmentActive]}
                >
                  <Icon name={icon} size={15} color={active ? colors.ink : colors.subtle} />
                  <Text style={[s.segmentText, active && s.segmentTextActive]}>{label}</Text>
                </Pressable>
              )
            })}
          </View>

          <View style={s.stepperRow}>
            <IconButton name="minus" label="Decrease threshold" size={52} onPress={() => apply(pct - 1, true)} />
            <View style={s.stepCenter}>
              {direction === 'either' ? (
                <View style={{ alignItems: 'center' }}>
                  <SplitPrice value={formatPrice(high)} size={30} />
                  <SplitPrice value={formatPrice(low)} size={20} />
                </View>
              ) : (
                <SplitPrice value={formatPrice(direction === 'down' ? low : high)} size={40} />
              )}
              <Text style={[s.delta, tabular, { color: deltaColor }]}>
                {sign} {formatThreshold(pct)}%
              </Text>
            </View>
            <IconButton name="plus" label="Increase threshold" size={52} onPress={() => apply(pct + 1, true)} />
          </View>

          <View
            style={s.ruler}
            accessibilityRole="adjustable"
            accessibilityLabel="Threshold"
            accessibilityValue={{ text: `${formatThreshold(pct)} percent` }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e) => apply(pct + (e.nativeEvent.actionName === 'increment' ? 1 : -1), true)}
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={(e) => {
              drag.current = { x: e.nativeEvent.pageX, start: pct }
            }}
            onResponderMove={(e) => {
              if (!drag.current) return
              // Drag left to raise the value, like scrolling a dial.
              const moved = Math.round((drag.current.x - e.nativeEvent.pageX) / SPACING)
              const next = clamp(drag.current.start + moved * 0.5)
              if (next !== pct) apply(next, !PRESETS.includes(next as (typeof PRESETS)[number]))
            }}
            onResponderRelease={() => {
              drag.current = null
            }}
          >
            <View style={[s.ticks, { transform: [{ translateX: tickShift }] }]}>
              {Array.from({ length: TICKS }).map((_, i) => {
                const fromCenter = Math.abs(i - (TICKS - 1) / 2) / ((TICKS - 1) / 2)
                const major = (i - (TICKS - 1) / 2) % 5 === 0
                return (
                  <View
                    key={i}
                    style={[s.tick, major && s.tickMajor, { opacity: Math.max(0.25, 1 - fromCenter * 0.9) }]}
                  />
                )
              })}
            </View>
            <View style={s.needle} pointerEvents="none" />
          </View>

          <View style={s.presets}>
            {PRESETS.map((value) => {
              const active = !custom && pct === value
              return (
                <Pressable key={value} onPress={() => apply(value, false)} style={[s.chip, active && s.chipActive]}>
                  <Text style={[s.chipText, active && s.chipTextActive]}>{value}%</Text>
                </Pressable>
              )
            })}
            {custom ? (
              <View style={[s.chip, s.chipActive, s.customChip]}>
                <TextInput
                  value={customText}
                  onChangeText={(text) => {
                    const clean = text.replace(/[^0-9.]/g, '')
                    setCustomText(clean)
                    const n = Number(clean)
                    if (Number.isFinite(n) && n >= 0.5 && n <= 95) setPct(clamp(n))
                  }}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Custom threshold percent"
                  selectTextOnFocus
                  style={[s.customInput, tabular]}
                />
                <Text style={s.chipTextActive}>%</Text>
              </View>
            ) : (
              <Pressable onPress={() => setCustom(true)} style={s.chip}>
                <Text style={s.chipText}>Custom</Text>
              </Pressable>
            )}
          </View>

          <View style={s.refRow}>
            <View>
              <Text style={s.refLabel}>Reference</Text>
              <Text style={[s.refValue, tabular]}>{formatPrice(token.priceUsd)}</Text>
            </View>
            <Icon name="arrow-right" size={16} color={colors.subtle} />
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={s.refLabel}>{direction === 'either' ? 'Fires at either' : 'Target'}</Text>
              <Text style={[s.refValue, tabular]}>
                {direction === 'either'
                  ? `${formatPrice(low)} / ${formatPrice(high)}`
                  : formatPrice(direction === 'down' ? low : high)}
              </Text>
            </View>
          </View>

          {squads.length ? (
            <View style={s.ringRow}>
              <Text style={s.refLabel}>Ring</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {[{ id: null, name: 'Just me' }, ...squads].map((opt) => {
                  const active = ringTo === opt.id
                  return (
                    <Pressable
                      key={opt.id ?? 'me'}
                      onPress={() => setRingTo(opt.id)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      style={[s.chip, s.ringChip, active && s.chipActive]}
                    >
                      <Icon name={opt.id ? 'users' : 'user'} size={13} color={active ? colors.bg : colors.ink} />
                      <Text style={[s.chipText, active && s.chipTextActive]}>{opt.name}</Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
            </View>
          ) : null}

          {error ? (
            <Pressable onPress={onOpenCredits} style={s.error} accessibilityRole="alert">
              <Icon name="alert-circle" size={16} color={colors.accent} />
              <Text style={s.errorText}>{error}</Text>
              <Text style={s.errorLink}>Buy</Text>
            </Pressable>
          ) : null}

          <View style={s.actions}>
            <Button label="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
            <Button
              label={busy ? 'Arming…' : 'Set'}
              variant="primary"
              disabled={busy}
              onPress={() => void confirm()}
              style={{ flex: 1 }}
            />
          </View>
          <Text style={s.footnote}>
            {needsCredit
              ? `Uses 1 credit · ${creditBalance} available`
              : `Free alert ${freeAlertsUsed + 1} of ${freeAlertLimit}`}
          </Text>
          <Attribution style={{ marginTop: 4, padding: 6 }} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(10,10,10,0.45)' },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.9)',
    marginBottom: 8,
  },
  sheet: {
    marginHorizontal: 8,
    backgroundColor: colors.bg,
    borderRadius: 32,
    paddingHorizontal: 18,
    paddingTop: 22,
    paddingBottom: 18,
  },
  title: { color: colors.ink, fontFamily: font.display, fontSize: 15, letterSpacing: 2, textAlign: 'center' },
  tokenLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8 },
  tokenLineText: { color: colors.muted, fontFamily: font.medium, fontSize: 13 },
  segment: {
    flexDirection: 'row',
    alignSelf: 'center',
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 3,
    marginTop: 16,
    marginBottom: 18,
  },
  segmentItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 11,
  },
  segmentActive: {
    backgroundColor: colors.bg,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  segmentText: { color: colors.subtle, fontFamily: font.semibold, fontSize: 13 },
  segmentTextActive: { color: colors.ink },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepCenter: { flex: 1, alignItems: 'center' },
  price: { color: colors.ink, fontFamily: font.display, letterSpacing: -0.5 },
  delta: { fontFamily: font.semibold, fontSize: 14, marginTop: 6 },
  ruler: {
    height: 64,
    marginTop: 14,
    marginHorizontal: -18,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  ticks: { flexDirection: 'row', alignItems: 'flex-end', height: 40, gap: SPACING - 1.5 },
  tick: { width: 1.5, height: 18, borderRadius: 1, backgroundColor: '#A8A29E' },
  tickMajor: { height: 32, backgroundColor: '#78716C' },
  needle: {
    position: 'absolute',
    bottom: 12,
    width: 2.5,
    height: 48,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  presets: { flexDirection: 'row', gap: 8, marginTop: 6 },
  chip: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.ink },
  ringRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ringChip: { flex: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12 },
  chipText: { color: colors.ink, fontFamily: font.semibold, fontSize: 14 },
  chipTextActive: { color: colors.bg, fontFamily: font.semibold, fontSize: 14 },
  customChip: { flexDirection: 'row', paddingHorizontal: 8 },
  customInput: {
    minWidth: 28,
    color: colors.bg,
    fontFamily: font.semibold,
    fontSize: 14,
    textAlign: 'right',
    paddingVertical: 0,
  },
  refRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  refLabel: { color: colors.muted, fontFamily: font.regular, fontSize: 12 },
  refValue: { color: colors.ink, fontFamily: font.semibold, fontSize: 14, marginTop: 2 },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentWash,
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  errorText: { flex: 1, color: colors.accent, fontFamily: font.medium, fontSize: 13, lineHeight: 18 },
  errorLink: { color: colors.accent, fontFamily: font.bold, fontSize: 13, textDecorationLine: 'underline' },
  actions: { flexDirection: 'row', gap: 10 },
  footnote: { color: colors.subtle, fontFamily: font.regular, fontSize: 12, textAlign: 'center', marginTop: 12 },
})
