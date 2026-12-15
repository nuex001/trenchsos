import { Feather } from '@expo/vector-icons'
import type { ComponentProps, ReactNode } from 'react'
import { Animated, Image, Linking, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import type { SignalStatus, Verdict } from '../types/trench'
import logoMark from '../../assets/images/logo-mark.png'

/** The trenchSOS bell (assets/images/trenchsos.png, cut from its tile). */
export const LOGO = logoMark

export const colors = {
  bg: '#FFFFFF',
  ink: '#0A0A0A',
  muted: '#57534E',
  subtle: '#A8A29E',
  surface: '#F5F5F4',
  border: '#E7E5E4',
  accent: '#C93030',
  accentPressed: '#A82626',
  accentWash: '#FBEAEA',
  green: '#15803D',
  greenWash: '#E7F5EC',
  amber: '#B45309',
  amberWash: '#FDF1E1',
}

/** Inter for UI text, Space Grotesk for prices and display numbers. Loaded in app/_layout. */
export const font = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  display: 'SpaceGrotesk_700Bold',
  displayMedium: 'SpaceGrotesk_500Medium',
}

export const tabular = { fontVariant: ['tabular-nums' as const] }

export type IconName = ComponentProps<typeof Feather>['name']

export function Icon({ name, size = 20, color = colors.ink }: { name: IconName; size?: number; color?: string }) {
  return <Feather name={name} size={size} color={color} />
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  icon,
  style,
  size = 'lg',
}: {
  label: string
  onPress: () => void
  variant?: 'primary' | 'secondary' | 'dark' | 'ghost'
  disabled?: boolean
  icon?: IconName
  style?: StyleProp<ViewStyle>
  size?: 'lg' | 'sm'
}) {
  const fg = variant === 'primary' || variant === 'dark' ? colors.bg : colors.ink
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        size === 'sm' && s.buttonSm,
        variant === 'primary' && { backgroundColor: pressed ? colors.accentPressed : colors.accent },
        variant === 'dark' && { backgroundColor: pressed ? '#262626' : colors.ink },
        variant === 'secondary' && [s.secondary, pressed && { backgroundColor: colors.surface }],
        variant === 'ghost' && pressed && { backgroundColor: colors.surface },
        disabled && { opacity: 0.45 },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={size === 'sm' ? 15 : 18} color={fg} /> : null}
      <Text style={[s.buttonText, size === 'sm' && { fontSize: 14 }, { color: fg }]}>{label}</Text>
    </Pressable>
  )
}

/** Round outlined icon button, as in the reference header and stepper. */
export function IconButton({
  name,
  onPress,
  label,
  color = colors.ink,
  size = 44,
  tone = 'outline',
  badge,
  scale,
}: {
  name: IconName
  onPress: () => void
  label: string
  color?: string
  size?: number
  tone?: 'outline' | 'surface' | 'plain'
  badge?: number
  scale?: Animated.Value
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [
        { width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' },
        tone === 'outline' && { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
        tone === 'surface' && { backgroundColor: colors.surface },
        pressed && { backgroundColor: colors.surface, transform: [{ scale: 0.96 }] },
      ]}
    >
      <Animated.View style={scale ? { transform: [{ scale }] } : undefined}>
        <Icon name={name} size={size * 0.42} color={color} />
      </Animated.View>
      {badge ? (
        <View style={s.badgeDot}>
          <Text style={s.badgeDotText}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  )
}

export function VerdictBadge({ verdict, large = false }: { verdict: Verdict; large?: boolean }) {
  const tone = verdictTone(verdict)
  return (
    <View style={[s.verdict, { backgroundColor: tone.bg }, large && { paddingHorizontal: 12, paddingVertical: 7 }]}>
      <Icon name={tone.icon} size={large ? 14 : 12} color={tone.fg} />
      <Text style={[s.verdictText, { color: tone.fg }, large && { fontSize: 13 }]}>{verdict}</Text>
    </View>
  )
}

export function verdictTone(verdict: Verdict): { fg: string; bg: string; icon: IconName } {
  if (verdict === 'CLEAR') return { fg: colors.green, bg: colors.greenWash, icon: 'shield' }
  if (verdict === 'CAUTION') return { fg: colors.amber, bg: colors.amberWash, icon: 'alert-triangle' }
  return { fg: colors.accent, bg: colors.accentWash, icon: 'alert-octagon' }
}

export function statusColor(status: SignalStatus) {
  if (status === 'pass') return colors.green
  if (status === 'warn') return colors.amber
  if (status === 'fail') return colors.accent
  return colors.subtle
}

export function TokenLogo({
  uri,
  symbol,
  color,
  size = 40,
}: {
  uri?: string
  symbol: string
  color?: string
  size?: number
}) {
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.surface }}
      />
    )
  }
  const tint = color ?? colors.ink
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tint + '1F',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: tint, fontFamily: font.display, fontSize: size * 0.36 }}>{symbol.slice(0, 1)}</Text>
    </View>
  )
}

export function ScreenHeader({ center, onBack, right }: { center: ReactNode; onBack?: () => void; right?: ReactNode }) {
  return (
    <View style={s.header}>
      <View style={s.headerSide}>
        {onBack ? <IconButton name="chevron-left" label="Back" onPress={onBack} tone="plain" /> : null}
      </View>
      <View style={s.headerCenter}>
        {typeof center === 'string' ? <Text style={s.headerTitle}>{center}</Text> : center}
      </View>
      <View style={[s.headerSide, { alignItems: 'flex-end' }]}>{right}</View>
    </View>
  )
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  tone = 'neutral',
}: {
  icon: IconName
  title: string
  body: string
  action?: { label: string; onPress: () => void; icon?: IconName }
  tone?: 'neutral' | 'error'
}) {
  const err = tone === 'error'
  return (
    <View style={s.empty} accessibilityRole={err ? 'alert' : undefined}>
      <View style={[s.emptyIcon, err && { backgroundColor: colors.accentWash }]}>
        <Icon name={icon} size={24} color={err ? colors.accent : colors.muted} />
      </View>
      <Text style={s.emptyTitle}>{title}</Text>
      <Text style={s.emptyBody}>{body}</Text>
      {action ? (
        <Button
          label={action.label}
          icon={action.icon}
          variant="secondary"
          size="sm"
          onPress={action.onPress}
          style={{ marginTop: 10, paddingHorizontal: 18 }}
        />
      ) : null}
    </View>
  )
}

export function Pill({
  label,
  icon,
  tone = 'neutral',
}: {
  label: string
  icon?: IconName
  tone?: 'neutral' | 'accent' | 'green'
}) {
  const fg = tone === 'accent' ? colors.accent : tone === 'green' ? colors.green : colors.ink
  const bg = tone === 'accent' ? colors.accentWash : tone === 'green' ? colors.greenWash : colors.surface
  return (
    <View style={[s.pill, { backgroundColor: bg }]}>
      {icon ? <Icon name={icon} size={12} color={fg} /> : null}
      <Text style={[s.pillText, { color: fg }]}>{label}</Text>
    </View>
  )
}

/** CoinGecko credit: shown under every screen that displays its market data. */
export function Attribution({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      onPress={() => void Linking.openURL('https://www.coingecko.com')}
      accessibilityRole="link"
      style={[s.attribution, style]}
    >
      <Text style={s.attributionText}>Data by CoinGecko</Text>
      <Icon name="external-link" size={12} color={colors.muted} />
    </Pressable>
  )
}

const s = StyleSheet.create({
  attribution: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'center', marginTop: 20, padding: 10 },
  attributionText: { color: colors.muted, fontSize: 12, fontFamily: font.medium },
  button: {
    minHeight: 52,
    borderRadius: 16,
    paddingHorizontal: 18,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSm: { minHeight: 40, borderRadius: 12, paddingHorizontal: 14 },
  secondary: { backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border },
  buttonText: { fontSize: 16, fontFamily: font.semibold },
  badgeDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg,
  },
  badgeDotText: { color: colors.bg, fontSize: 9, fontFamily: font.bold },
  verdict: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  verdictText: { fontSize: 11, fontFamily: font.bold, letterSpacing: 0.6 },
  header: { height: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  headerSide: { width: 56 },
  headerCenter: { flex: 1, alignItems: 'center' },
  headerTitle: { color: colors.ink, fontSize: 17, fontFamily: font.semibold },
  empty: { alignItems: 'center', paddingHorizontal: 28, paddingVertical: 40, gap: 6 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyTitle: { color: colors.ink, fontSize: 17, fontFamily: font.semibold, textAlign: 'center' },
  emptyBody: { color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: 'center', fontFamily: font.regular },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pillText: { fontSize: 12, fontFamily: font.semibold },
})
