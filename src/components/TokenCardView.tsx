import { Animated, Pressable, StyleSheet, Text, View } from 'react-native'
import { actionLineFor, buildSignals, exitImpactPct, verdictFor } from '../services/analysis'
import type { TokenInfo } from '../types/trench'
import { formatPct, formatPrice, shortAddress } from '../utils/format'
import {
  Button,
  colors,
  font,
  Icon,
  IconButton,
  type IconName,
  statusColor,
  tabular,
  TokenLogo,
  VerdictBadge,
  verdictTone,
} from './ui'

export const SIGNAL_ICONS: Record<string, IconName> = {
  liquidity: 'droplet',
  holders: 'users',
  pools: 'layers',
  volume: 'bar-chart-2',
  move: 'activity',
  mint: 'printer',
  freeze: 'lock',
  score: 'award',
}

interface TokenCardViewProps {
  token: TokenInfo
  watching?: boolean
  alertCount?: number
  bellScale?: Animated.Value
  enterOffset?: Animated.Value
  onToggleWatch?: () => void
  onSetAlert?: () => void
  onViewDetails?: () => void
}

export function TokenCardView({
  token,
  watching = false,
  alertCount = 0,
  bellScale,
  enterOffset,
  onToggleWatch,
  onSetAlert,
  onViewDetails,
}: TokenCardViewProps) {
  const verdict = verdictFor(token)
  const tone = verdictTone(verdict)
  const signals = buildSignals(token).slice(0, 6)
  const impact = exitImpactPct(token)
  const up = token.change24hPct >= 0
  const passed = signals.filter((x) => x.status === 'pass').length

  return (
    <Animated.View
      style={[
        s.card,
        enterOffset && {
          opacity: enterOffset.interpolate({ inputRange: [0, 24], outputRange: [1, 0] }),
          transform: [{ translateY: enterOffset }],
        },
      ]}
    >
      {/* Identity */}
      <View style={s.identity}>
        <TokenLogo uri={token.imageUrl} symbol={token.symbol} color={token.brandColor} size={44} />
        <View style={s.nameBlock}>
          <Text style={s.name} numberOfLines={1}>
            {token.name}
          </Text>
          <Text style={s.meta}>
            {token.symbol} · {shortAddress(token.address)}
          </Text>
        </View>
        <IconButton
          name="bell"
          label="Set price alert"
          color={colors.accent}
          onPress={() => onSetAlert?.()}
          scale={bellScale}
          badge={alertCount}
        />
      </View>

      {/* Price */}
      <View style={s.priceBlock}>
        <Text style={[s.price, tabular]} numberOfLines={1} adjustsFontSizeToFit>
          {formatPrice(token.priceUsd)}
        </Text>
        <View style={s.priceMeta}>
          <View style={[s.change, { backgroundColor: up ? colors.greenWash : colors.accentWash }]}>
            <Icon
              name={up ? 'arrow-up-right' : 'arrow-down-right'}
              size={13}
              color={up ? colors.green : colors.accent}
            />
            <Text style={[s.changeText, tabular, { color: up ? colors.green : colors.accent }]}>
              {formatPct(token.change24hPct)}
            </Text>
          </View>
          <Text style={s.metaSmall}>24h</Text>
        </View>
      </View>

      {/* Verdict */}
      <View style={[s.verdictBox, { backgroundColor: tone.bg }]}>
        <View style={s.verdictTop}>
          <VerdictBadge verdict={verdict} />
          <Text style={[s.verdictCount, { color: tone.fg }]}>
            {passed}/{signals.length} checks passed
          </Text>
        </View>
        <Text style={s.actionLine}>{actionLineFor(verdict)}</Text>
      </View>

      {/* Signals grid */}
      <View style={s.grid}>
        {signals.map((signal) => (
          <View key={signal.id} style={s.tile}>
            <View style={s.tileTop}>
              <Icon name={SIGNAL_ICONS[signal.id] ?? 'circle'} size={16} color={colors.muted} />
              <View style={[s.dot, { backgroundColor: statusColor(signal.status) }]} />
            </View>
            <Text style={[s.tileValue, tabular]} numberOfLines={1} adjustsFontSizeToFit>
              {signal.value}
            </Text>
            <Text style={s.tileLabel} numberOfLines={1}>
              {signal.label}
            </Text>
          </View>
        ))}
      </View>

      {/* Exit estimate */}
      <View style={s.exit}>
        <View style={s.exitIcon}>
          <Icon name="log-out" size={16} color={colors.ink} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.exitLabel}>Exit estimate</Text>
          <Text style={s.metaSmall}>Selling $1,000 into the deepest pool</Text>
        </View>
        <Text
          style={[
            s.exitValue,
            tabular,
            { color: impact === null || impact >= 5 ? colors.accent : impact >= 1 ? colors.amber : colors.green },
          ]}
        >
          {impact === null ? 'No pool' : `${impact < 0.01 ? '<0.01' : impact.toFixed(2)}%`}
        </Text>
      </View>

      {/* Actions */}
      <View style={s.actions}>
        <Button
          label={watching ? 'Watching' : 'Watch'}
          icon={watching ? 'check' : 'star'}
          variant="secondary"
          onPress={() => onToggleWatch?.()}
          style={{ flex: 1 }}
        />
        <Button label="Set alert" icon="bell" onPress={() => onSetAlert?.()} style={{ flex: 1 }} />
      </View>
      <Pressable onPress={onViewDetails} style={({ pressed }) => [s.details, pressed && { opacity: 0.6 }]}>
        <Text style={s.detailsText}>View details</Text>
        <Icon name="chevron-right" size={16} color={colors.ink} />
      </Pressable>
    </Animated.View>
  )
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 28, padding: 6 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, paddingBottom: 4 },
  nameBlock: { flex: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 18, fontFamily: font.semibold },
  meta: { color: colors.muted, fontSize: 13, fontFamily: font.regular, marginTop: 1 },
  metaSmall: { color: colors.muted, fontSize: 12, fontFamily: font.regular, marginTop: 1 },
  priceBlock: { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 14 },
  price: { color: colors.ink, fontSize: 44, fontFamily: font.display, letterSpacing: -1 },
  priceMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  change: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  changeText: { fontSize: 13, fontFamily: font.semibold },
  verdictBox: { borderRadius: 22, padding: 14 },
  verdictTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  verdictCount: { fontSize: 12, fontFamily: font.semibold },
  actionLine: { color: colors.ink, fontSize: 14, lineHeight: 20, fontFamily: font.medium, marginTop: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  tile: {
    flexBasis: '31%',
    flexGrow: 1,
    backgroundColor: colors.bg,
    borderRadius: 20,
    padding: 12,
    minHeight: 92,
    justifyContent: 'space-between',
  },
  tileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  tileValue: { color: colors.ink, fontSize: 17, fontFamily: font.display, marginTop: 14 },
  tileLabel: { color: colors.muted, fontSize: 12, fontFamily: font.medium, marginTop: 2 },
  exit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.bg,
    borderRadius: 20,
    padding: 12,
    marginTop: 6,
  },
  exitIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exitLabel: { color: colors.ink, fontSize: 14, fontFamily: font.semibold },
  exitValue: { fontSize: 18, fontFamily: font.display },
  actions: { flexDirection: 'row', gap: 6, marginTop: 6 },
  details: { height: 48, flexDirection: 'row', gap: 4, alignItems: 'center', justifyContent: 'center' },
  detailsText: { color: colors.ink, fontSize: 14, fontFamily: font.semibold },
})
