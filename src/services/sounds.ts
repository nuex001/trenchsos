/**
 * Alert sounds. Android fixes a channel's sound when the channel is created,
 * so each sound gets its own channel and the server picks the channel that
 * matches the sound the user chose. Keep ids in sync with server/push.js.
 * The sound files live in assets/sounds (Android needs names in a-z, 0-9, _) and are bundled by the
 * expo-notifications plugin (app.config.js); regenerate with
 * `node scripts/make-sounds.mjs`.
 */
export const ALERT_SOUNDS = [
  { id: 'default', label: 'Phone default', hint: 'Your system notification sound', file: null },
  { id: 'siren', label: 'Siren', hint: 'Rising and falling sweep', file: 'siren.wav' },
  { id: 'alarm', label: 'Alarm', hint: 'Fast urgent beeps', file: 'alarm.wav' },
  { id: 'chime', label: 'Chime', hint: 'Three bright bells', file: 'chime.wav' },
  { id: 'pulse', label: 'Sonar', hint: 'Low pings', file: 'pulse.wav' },
  { id: 'jet', label: 'Jet car', hint: 'Engine roar', file: 'jet_car.mp3' },
  { id: 'rotor', label: 'Rotor spool', hint: 'Spinning up', file: 'rotor_spool.mp3' },
  { id: 'turbo', label: 'Turbopump', hint: 'Rocket whine', file: 'turbopump.mp3' },
  { id: 'whoosh', label: 'Jet flyby', hint: 'Long landing whoosh', file: 'jet_whoosh.wav' },
] as const

/**
 * The same files as bundled assets, for the in-app alarm screen (the
 * notification channels play the raw resources). 'default' has no file the
 * app can play, so the alarm screen uses the Alarm tone for it.
 */
export const ALARM_AUDIO: Record<(typeof ALERT_SOUNDS)[number]['id'], number> = {
  default: require('../../assets/sounds/alarm.wav'),
  siren: require('../../assets/sounds/siren.wav'),
  alarm: require('../../assets/sounds/alarm.wav'),
  chime: require('../../assets/sounds/chime.wav'),
  pulse: require('../../assets/sounds/pulse.wav'),
  jet: require('../../assets/sounds/jet_car.mp3'),
  rotor: require('../../assets/sounds/rotor_spool.mp3'),
  turbo: require('../../assets/sounds/turbopump.mp3'),
  whoosh: require('../../assets/sounds/jet_whoosh.wav'),
}

export type AlertSoundId = (typeof ALERT_SOUNDS)[number]['id']

export const DEFAULT_SOUND: AlertSoundId = 'default'

/**
 * Notification channel for a sound. Keep in sync with server/push.js.
 * Custom-sound channels moved from `price-alerts-<id>` to `alerts-<id>`: the old
 * ones could be stuck on the default sound (created by a build without the
 * files), and a channel's sound can never change, so they're replaced.
 */
export function channelFor(id: AlertSoundId): string {
  return id === 'default' ? 'price-alerts-v2' : `alerts-${id}`
}

/** Channels from earlier builds, deleted on startup. */
export const LEGACY_CHANNELS = [
  'price-alerts',
  ...ALERT_SOUNDS.filter((s) => s.file).map((s) => `price-alerts-${s.id}`),
]

export function isAlertSound(id: unknown): id is AlertSoundId {
  return ALERT_SOUNDS.some((s) => s.id === id)
}
