import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'
import type { AlertEvent } from '../types/trench'
import { ALERT_SOUNDS, type AlertSoundId } from './sounds'

/**
 * Full-screen alarm (Android, native module in modules/trench-alarm).
 * With the app in the background or closed, a firing wakes the screen, shows
 * the alarm over the lock screen and loops the sound on the ALARM stream until
 * dismissed. Builds without the module (older installs, iOS) get the normal
 * notification instead, and every call here is a safe no-op.
 */
interface TrenchAlarmNative {
  handledEventTs(): number
  canUseFullScreen(): boolean
  openFullScreenSettings(): void
  showTestAlarm(data: Record<string, string>): void
  dismiss(): void
  resetConnections?(): void
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<TrenchAlarmNative>('TrenchAlarm') : null

export const fullScreenAlarmSupported = native !== null

/** What this build can do, sent with the push token so the server picks the right message. */
export const deviceCapabilities = (): string[] => (native ? ['fullscreen_alarm'] : [])

/** Newest firing the native alarm already rang for. The app won't ring again for it. */
export const nativeHandledTs = () => native?.handledEventTs() ?? 0

/** Android 14+ asks the user; older versions always allow it. */
export const canUseFullScreen = () => native?.canUseFullScreen() ?? false

export const openFullScreenSettings = () => native?.openFullScreenSettings()

/** Drop idle HTTP connections that may have died while the app was in the background. */
export const resetConnections = () => native?.resetConnections?.()

const soundRes = (id: AlertSoundId) => ALERT_SOUNDS.find((s) => s.id === id)?.file?.replace(/\.[^.]+$/, '') ?? ''

/** Ring the real alarm now, as a demo of what a firing looks like. */
export function showTestAlarm(sound: AlertSoundId) {
  if (!native) return
  const event: Partial<AlertEvent> = {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    token: { address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', name: 'Bonk', symbol: 'BONK' },
    movePct: -12.4,
    // Old timestamp: a test must not hide a real firing from the app's catch-up.
    ts: 1,
  }
  native.showTestAlarm({
    title: 'BONK is down −12.4%',
    body: 'Test alarm · this is how a firing looks with the app closed.',
    event: JSON.stringify(event),
    sound,
    soundRes: soundRes(sound),
  })
}
