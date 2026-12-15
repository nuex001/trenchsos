import * as Notifications from 'expo-notifications'
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications'
import Constants from 'expo-constants'
import { Platform } from 'react-native'
import type { AlertEvent } from '../types/trench'
import { deviceCapabilities } from './alarm'
import { server } from './server'
import { ALERT_SOUNDS, type AlertSoundId, channelFor, LEGACY_CHANNELS } from './sounds'

export type PushState = 'unknown' | 'on' | 'denied' | 'unavailable'

/**
 * One loud, lock-screen-visible channel per alert sound. Android only lets the
 * app set sound/importance when a channel is first created; after that the
 * user controls it in system settings. Creating an existing channel is a no-op.
 */
let channelsReady: Promise<boolean> | null = null
function ensureChannels(): Promise<boolean> {
  if (Platform.OS !== 'android') return Promise.resolve(true)
  channelsReady ??= (async () => {
    // v1 was created silent (sound: 'default' isn't a valid value), and channel
    // sound can't be changed after creation, so it was replaced by a new id.
    for (const id of LEGACY_CHANNELS) await Notifications.deleteNotificationChannelAsync(id).catch(() => {})
    for (const s of ALERT_SOUNDS) {
      await Notifications.setNotificationChannelAsync(channelFor(s.id), {
        name: s.id === 'default' ? 'Price alerts' : `Price alerts · ${s.label}`,
        description: 'Fires when a token crosses the level you set.',
        importance: AndroidImportance.MAX,
        // No `sound` key = the system default notification sound.
        ...(s.file ? { sound: s.file } : {}),
        vibrationPattern: [0, 400, 200, 400],
        lightColor: '#C93030',
        lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
        enableVibrate: true,
        // Honoured only if the user lets the app override Do Not Disturb
        // (see openAlertSettings); otherwise Android ignores it.
        bypassDnd: true,
      })
    }
    // A channel created while its sound file was missing from the build (e.g. JS
    // reloaded onto an older binary) is stuck on the default sound for good.
    const custom = ALERT_SOUNDS.filter((s) => s.file)
    const channels = await Promise.all(custom.map((s) => Notifications.getNotificationChannelAsync(channelFor(s.id))))
    return channels.every((c) => c?.sound === 'custom')
  })().catch((e) => {
    channelsReady = null
    throw e
  })
  return channelsReady
}

/**
 * False when custom-sound channels exist but play the default sound instead,
 * because they were created by a build without the sound files. Only a
 * reinstall (which clears channels) fixes that.
 */
export function customSoundsWork(): Promise<boolean> {
  return ensureChannels().catch(() => false)
}

/**
 * Android: open this app's notification settings, where the user can let
 * price alerts override Do Not Disturb. Falls back to the app info page.
 */
export async function openAlertSettings() {
  const { openSettings, sendIntent } = await import('expo-linking')
  if (Platform.OS !== 'android') return openSettings()
  const pkg = Constants.expoConfig?.android?.package
  try {
    if (!pkg) throw new Error('no package')
    await sendIntent('android.settings.APP_NOTIFICATION_SETTINGS', [
      { key: 'android.provider.extra.APP_PACKAGE', value: pkg },
    ])
  } catch {
    await openSettings()
  }
}

/** Play a sound the way an alert would: a local notification on its channel. */
export async function previewSound(id: AlertSoundId) {
  await ensureChannels()
  const sound = ALERT_SOUNDS.find((s) => s.id === id)
  await Notifications.scheduleNotificationAsync({
    content: {
      title: `Sound preview · ${sound?.label ?? id}`,
      body: 'This is how your price alerts will sound.',
      sound: sound?.file ?? 'default',
      data: { kind: 'sound_preview' },
    },
    trigger: Platform.OS === 'android' ? { channelId: channelFor(id) } : null,
  })
}

/**
 * Ask for permission (once; Android 13+ shows the system prompt), get this
 * device's FCM token and register it with the server, along with the alert
 * sound so pushes go out on the matching channel.
 * Returns why push is unavailable instead of throwing.
 */
/** userId|token|sound last registered with the server this session. */
let lastRegistered = ''

export async function registerForPush(
  userId: string,
  sound: AlertSoundId,
): Promise<{ state: PushState; detail?: string }> {
  try {
    await ensureChannels()
    let { status } = await Notifications.getPermissionsAsync()
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status
    if (status !== 'granted') return { state: 'denied' }

    // Native FCM token (no Expo push service in between): the server sends via Firebase directly.
    const { data: token } = await Notifications.getDevicePushTokenAsync()
    // On Android, fetching the token also fires the push-token listener, which
    // calls back in here: only hit the server when something actually changed.
    const key = [userId, String(token), sound].join('|')
    if (key === lastRegistered) return { state: 'on' }
    await server.registerDevice({
      userId,
      token: String(token),
      platform: Platform.OS,
      sound,
      caps: deviceCapabilities(),
    })
    lastRegistered = key
    return { state: 'on' }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    // Missing google-services.json surfaces as a Firebase init error.
    if (/firebase|FirebaseApp|google-services|fcm/i.test(message)) {
      return { state: 'unavailable', detail: 'Firebase is not set up in this build yet.' }
    }
    return { state: 'unavailable', detail: message }
  }
}

/** Pull the alert event out of a notification we sent. */
export function eventFromNotification(n: Notifications.Notification): AlertEvent | null {
  const data = n.request.content.data as { kind?: string; event?: string | AlertEvent } | undefined
  if ((data?.kind !== 'alert_fired' && data?.kind !== 'sos_alarm') || !data.event) return null
  try {
    return typeof data.event === 'string' ? (JSON.parse(data.event) as AlertEvent) : data.event
  } catch {
    return null
  }
}

/** A squad member called a token: which squad and token to open. */
export function callFromNotification(n: Notifications.Notification): { squadId: string; mint: string } | null {
  const data = n.request.content.data as { kind?: string; squadId?: string; mint?: string } | undefined
  if (data?.kind !== 'squad_call' || !data.squadId || !data.mint) return null
  return { squadId: data.squadId, mint: data.mint }
}

/**
 * Foreground: the app opens the alarm screen itself (from the socket or from
 * the received-notification listener), so a price-alert push shows no banner
 * on top of it. Other notifications show normally. Only runs while the app is open.
 */
export function configureForegroundHandling() {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const quiet = eventFromNotification(n) !== null
      return { shouldShowBanner: !quiet, shouldShowList: !quiet, shouldPlaySound: !quiet, shouldSetBadge: false }
    },
  })
}

/** Register and record the result in the store; refresh account so the count updates. */
let pending: Promise<void> | null = null

export function enablePush(): Promise<void> {
  // One registration at a time: concurrent callers share the one in flight.
  pending ??= (async () => {
    const { useAppStore } = await import('../store/app-store')
    const { userId, alertSound, sessionToken } = useAppStore.getState()
    if (!sessionToken) return // registers after wallet sign-in
    const was = useAppStore.getState().push.state
    const result = await registerForPush(userId, alertSound)
    useAppStore.setState({ push: result })
    // Refresh the account (device count) only when push just turned on.
    if (result.state === 'on' && was !== 'on') void useAppStore.getState().sync()
  })().finally(() => {
    pending = null
  })
  return pending
}

export { Notifications }
