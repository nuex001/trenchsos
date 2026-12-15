import { useEffect, useState } from 'react'
import { StatusBar } from 'expo-status-bar'
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useWalletAuth } from '../hooks/use-wallet-auth'
import { API_BASE, server } from '../services/server'
import { useAppStore } from '../store/app-store'
import { shortAddress } from '../utils/format'
import { Button, colors, font, Icon, LOGO } from './ui'

const USERNAME_RE = /^[a-z0-9_]{3,20}$/

type Check = { name: string; available: boolean; reason: string | null }

/**
 * First run: 1) connect + sign with a wallet, 2) pick a unique username.
 * The app opens once the server has both. A wallet that already has an
 * account skips step 2 (the server hands back that account).
 */
export function Onboarding() {
  const me = useAppStore((s) => s.me)
  const serverError = useAppStore((s) => s.serverError)
  const userId = useAppStore((s) => s.userId)
  const wallet = useWalletAuth()
  const step = me?.verified ? 2 : 1

  return (
    <SafeAreaView style={st.safe}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={st.scroll} keyboardShouldPersistTaps="handled">
          <View style={st.hero}>
            <View style={st.ringOuter}>
              <View style={st.ringInner}>
                <Image source={LOGO} style={st.mark} resizeMode="contain" />
              </View>
            </View>
            <Text style={st.brand}>trenchSOS</Text>
            <Text style={st.tagline}>Safety checks and price alarms for the Solana trenches, with your squad.</Text>
          </View>

          <View style={st.steps}>
            <StepDot n={1} active={step === 1} done={step > 1} label="Wallet" />
            <View style={st.stepLine} />
            <StepDot n={2} active={step === 2} done={false} label="Username" />
          </View>

          {serverError && !me ? (
            <View style={st.banner} accessibilityRole="alert">
              <Icon name="wifi-off" size={16} color={colors.accent} />
              <Text style={st.bannerText}>
                {serverError}
                {__DEV__ ? ` (${API_BASE})` : ''}
              </Text>
            </View>
          ) : null}

          {step === 1 ? (
            <View style={st.card}>
              <Text style={st.cardTitle}>Connect your wallet</Text>
              <Text style={st.cardBody}>
                Your wallet asks to connect, then to sign a short message. No transaction, no fee. It proves the account
                is yours and lets you recover it on a new phone.
              </Text>
              {wallet.error ? (
                <View style={st.banner} accessibilityRole="alert">
                  <Icon name="alert-circle" size={16} color={colors.accent} />
                  <Text style={st.bannerText}>{wallet.error}</Text>
                </View>
              ) : null}
              {wallet.account ? (
                <>
                  <Text style={st.connected}>Connected · {shortAddress(wallet.walletAddress ?? '')}</Text>
                  <Button
                    label={wallet.busy ? 'Check your wallet…' : 'Sign message to verify'}
                    icon="edit-3"
                    size="lg"
                    disabled={wallet.busy}
                    onPress={() => void wallet.verify()}
                  />
                  <Button
                    label="Use another wallet"
                    variant="ghost"
                    disabled={wallet.busy}
                    onPress={() => void wallet.disconnect()}
                  />
                </>
              ) : (
                <Button
                  label={wallet.busy ? 'Check your wallet…' : 'Connect wallet'}
                  icon="link"
                  size="lg"
                  disabled={wallet.busy}
                  onPress={() => void wallet.signIn()}
                />
              )}
            </View>
          ) : (
            <UsernameStep userId={userId} wallet={me?.wallet ?? null} />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

function UsernameStep({ userId, wallet }: { userId: string; wallet: string | null }) {
  const [name, setName] = useState('')
  // Every answer so far, by name: backspacing to a name already checked is instant.
  const [checks, setChecks] = useState<Record<string, Check>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const clean = name.trim().toLowerCase()
  const valid = USERNAME_RE.test(clean)
  const current = checks[clean] ?? null

  // Ask the server once typing pauses. Only a hint: Continue doesn't wait for
  // it, because the server checks the name again when it is saved.
  useEffect(() => {
    if (!valid || current) return
    let live = true
    const timer = setTimeout(() => {
      server
        .checkUsername(clean, userId)
        .then((r) => live && setChecks((c) => ({ ...c, [clean]: { name: clean, ...r } })))
        .catch(() => undefined) // offline: Continue still works and reports the problem
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [clean, valid, current, userId])

  const status: { tone: 'muted' | 'green' | 'red'; text: string; checking?: boolean } = !clean
    ? { tone: 'muted', text: '3-20 letters, numbers or _. Your squad sees this.' }
    : !valid
      ? { tone: 'red', text: 'Use 3-20 letters, numbers or _ only.' }
      : !current
        ? { tone: 'muted', text: 'Checking…', checking: true }
        : current.available
          ? { tone: 'green', text: `@${clean} is available` }
          : { tone: 'red', text: capitalize(current.reason ?? 'not available') }
  const canSubmit = valid && current?.available !== false

  const submit = async () => {
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    const res = await useAppStore.getState().setUsername(clean)
    setBusy(false)
    if (!res.ok) setError(capitalize(res.error))
  }

  const toneColor = status.tone === 'green' ? colors.green : status.tone === 'red' ? colors.accent : colors.muted

  return (
    <View style={st.card}>
      <Text style={st.cardTitle}>Pick a username</Text>
      <Text style={st.cardBody}>
        Signed in as {shortAddress(wallet ?? '')}. Squad members see your username, never your wallet.
      </Text>
      <View style={[st.inputWrap, current?.available && { borderColor: colors.green }]}>
        <Text style={st.at}>@</Text>
        <TextInput
          value={name}
          onChangeText={(t) => {
            setName(t.replace(/[^A-Za-z0-9_]/g, '').slice(0, 20))
            setError(null)
          }}
          placeholder="username"
          placeholderTextColor={colors.subtle}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          maxLength={20}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
          accessibilityLabel="Username"
          style={st.input}
        />
        {status.checking ? (
          <ActivityIndicator size="small" color={colors.muted} />
        ) : current?.available ? (
          <Icon name="check-circle" size={18} color={colors.green} />
        ) : null}
      </View>
      <Text style={[st.hint, { color: toneColor }]}>{status.text}</Text>
      {error ? (
        <View style={st.banner} accessibilityRole="alert">
          <Icon name="alert-circle" size={16} color={colors.accent} />
          <Text style={st.bannerText}>{error}</Text>
        </View>
      ) : null}
      <Button
        label={busy ? 'Saving…' : 'Continue'}
        icon="arrow-right"
        size="lg"
        disabled={busy || !canSubmit}
        onPress={() => void submit()}
      />
      <Button
        label="Use a different wallet"
        variant="ghost"
        disabled={busy}
        onPress={() => useAppStore.getState().signOut()}
      />
    </View>
  )
}

function StepDot({ n, active, done, label }: { n: number; active: boolean; done: boolean; label: string }) {
  return (
    <View style={st.stepItem}>
      <View style={[st.dot, (active || done) && st.dotActive]}>
        {done ? (
          <Icon name="check" size={14} color="#FFFFFF" />
        ) : (
          <Text style={[st.dotText, active && { color: '#FFFFFF' }]}>{n}</Text>
        )}
      </View>
      <Text style={[st.stepLabel, (active || done) && { color: colors.ink }]}>{label}</Text>
    </View>
  )
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: 20, paddingBottom: 40, gap: 20, flexGrow: 1, justifyContent: 'center' },
  hero: { alignItems: 'center', gap: 10 },
  ringOuter: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: colors.accentWash,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringInner: {
    width: 98,
    height: 98,
    borderRadius: 49,
    backgroundColor: '#F6D5D5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mark: { width: 72, height: 72 },
  brand: { color: colors.ink, fontSize: 32, fontFamily: font.display, letterSpacing: -1, marginTop: 6 },
  tagline: { color: colors.muted, fontSize: 15, fontFamily: font.regular, textAlign: 'center', maxWidth: 300 },
  steps: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  stepItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepLine: { width: 32, height: 2, backgroundColor: colors.border, borderRadius: 1 },
  dot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotActive: { backgroundColor: colors.ink },
  dotText: { color: colors.muted, fontFamily: font.semibold, fontSize: 13 },
  stepLabel: { color: colors.subtle, fontFamily: font.semibold, fontSize: 13 },
  card: { backgroundColor: colors.surface, borderRadius: 28, padding: 20, gap: 12 },
  cardTitle: { color: colors.ink, fontSize: 22, fontFamily: font.display, letterSpacing: -0.5 },
  cardBody: { color: colors.muted, fontSize: 14, fontFamily: font.regular, lineHeight: 20 },
  connected: { color: colors.green, fontSize: 13, fontFamily: font.semibold },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.bg,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: colors.border,
    paddingHorizontal: 16,
    height: 56,
  },
  at: { color: colors.subtle, fontSize: 18, fontFamily: font.semibold },
  input: { flex: 1, color: colors.ink, fontSize: 18, fontFamily: font.semibold, paddingVertical: 0 },
  hint: { fontSize: 13, fontFamily: font.medium, marginTop: -4 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentWash,
    borderRadius: 16,
    padding: 12,
  },
  bannerText: { flex: 1, color: colors.accent, fontSize: 13, fontFamily: font.medium },
})
