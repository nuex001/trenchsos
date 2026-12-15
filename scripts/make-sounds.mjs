// Generates the alert tones in assets/sounds/ (16-bit mono WAV).
// Run: node scripts/make-sounds.mjs
import { Buffer } from 'node:buffer'
import { mkdirSync, writeFileSync } from 'node:fs'

const RATE = 22050
const OUT = new URL('../assets/sounds/', import.meta.url)

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((s, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i * 2))
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + data.length, 4)
  h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20) // PCM
  h.writeUInt16LE(1, 22) // mono
  h.writeUInt32LE(RATE, 24)
  h.writeUInt32LE(RATE * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

/** Render `seconds` of audio from f(t) → sample, with 10ms fades at the ends. */
function render(seconds, f) {
  const n = Math.floor(seconds * RATE)
  const fade = 0.01 * RATE
  return Array.from({ length: n }, (_, i) => f(i / RATE) * Math.min(1, i / fade, (n - i) / fade))
}

const sin = (hz, t) => Math.sin(2 * Math.PI * hz * t)

const sounds = {
  // Rising/falling sweep, two cycles (phase accumulator = click-free).
  siren: (() => {
    let phase = 0
    return render(2.4, (t) => {
      const p = (t % 1.2) / 1.2
      const hz = 650 + 650 * (p < 0.5 ? p * 2 : 2 - p * 2)
      phase += (2 * Math.PI * hz) / RATE
      return 0.55 * Math.sin(phase)
    })
  })(),
  // Three bell strikes, each decaying.
  chime: render(2.0, (t) => {
    const notes = [
      [0, 1318.5],
      [0.22, 1568],
      [0.44, 2093],
    ]
    return notes.reduce((acc, [start, hz]) => {
      if (t < start) return acc
      const d = t - start
      return acc + 0.3 * Math.exp(-3.2 * d) * (sin(hz, d) + 0.35 * sin(hz * 2.76, d) * Math.exp(-6 * d))
    }, 0)
  }),
  // Urgent beep-beep-beep, twice.
  alarm: render(2.0, (t) => {
    const inGroup = t % 1.0
    const beep = inGroup < 0.6 && inGroup % 0.2 < 0.12
    return beep ? 0.45 * (sin(1000, t) + 0.3 * sin(3000, t)) : 0
  }),
  // Three low sonar pings.
  pulse: render(2.4, (t) => {
    const d = t % 0.8
    return 0.7 * Math.exp(-5 * d) * sin(520 - 60 * d, d)
  }),
}

mkdirSync(OUT, { recursive: true })
for (const [name, samples] of Object.entries(sounds)) {
  writeFileSync(new URL(`${name}.wav`, OUT), wav(samples))
  console.log(`${name}.wav  ${(samples.length / RATE).toFixed(1)}s`)
}
