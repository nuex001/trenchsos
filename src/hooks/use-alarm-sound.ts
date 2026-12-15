import { useEffect } from 'react'
import { requireOptionalNativeModule } from 'expo'
import { ALARM_AUDIO, type AlertSoundId } from '../services/sounds'

type ExpoAudio = typeof import('expo-audio')

/**
 * expo-audio is native: a build made before it was added doesn't contain it, and
 * importing it there throws at load time and takes the whole screen down. So
 * only load it when the native side exists; otherwise the alarm is silent until
 * the next `npx expo run:android`.
 */
const audio: ExpoAudio | null = requireOptionalNativeModule('ExpoAudio')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('expo-audio') as ExpoAudio)
  : null

export const alarmAudioAvailable = audio !== null

/**
 * Ring while the in-app alarm screen is up. When the app is open the push
 * notification is silenced (the alarm screen replaces it), so the screen
 * plays the user's chosen sound itself, looping until dismissed.
 */
export function useAlarmSound(active: boolean, sound: AlertSoundId) {
  useEffect(() => {
    if (!active || !audio) return
    let stopped = false
    const player = audio.createAudioPlayer(ALARM_AUDIO[sound])
    player.loop = true
    void audio
      .setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers' })
      .catch(() => undefined)
      .then(() => {
        if (!stopped) player.play()
      })
    // Stop on its own after a minute, like a phone alarm.
    const timeout = setTimeout(() => player.pause(), 60_000)
    return () => {
      stopped = true
      clearTimeout(timeout)
      player.pause()
      player.remove()
    }
  }, [active, sound])
}
