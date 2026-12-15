// Set up every connected Android device / emulator for testing trenchSOS at once.
//
//   npm run devices            → adb reverse (Metro 8081 + server 5000) and open the app
//   npm run devices -- install → also install the last debug build first
//
// Build once with `npm run android` (or `npx expo run:android`), then use this to put
// the same build on the other emulators / your phone. Keep `npx expo start` running.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const APK = path.join(root, 'android/app/build/outputs/apk/debug/app-debug.apk')
const PKG = 'com.trenchsos.app'
const OLD_PKG = 'com.anonymous.templates'

const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? path.join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk')
const adbPath = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
const ADB = existsSync(adbPath) ? adbPath : 'adb'

const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const devices = adb('devices')
  .split('\n')
  .slice(1)
  .map((line) => line.trim().split(/\s+/))
  .filter(([, state]) => state === 'device')
  .map(([serial]) => serial)

if (!devices.length) {
  console.log('No devices. Start an emulator, or plug in your phone with USB debugging on.')
  process.exit(1)
}

const install = process.argv.includes('install')
if (install && !existsSync(APK)) {
  console.log('No debug build yet. Run `npm run android` once first.')
  process.exit(1)
}

for (const serial of devices) {
  const name = serial.startsWith('emulator-') ? serial : `${serial} (phone)`
  try {
    if (install) {
      // The app was renamed from com.anonymous.templates; remove that old copy so only one app rings.
      if (adb('-s', serial, 'shell', 'pm', 'list', 'packages', OLD_PKG).includes(OLD_PKG)) {
        console.log(`${name}: removing the old "templates" app…`)
        adb('-s', serial, 'uninstall', OLD_PKG)
      }
      console.log(`${name}: installing…`)
      adb('-s', serial, 'install', '-r', APK)
    }
    // The device's localhost:8081 / :5000 now reach this PC (works over USB too, no Wi-Fi needed).
    adb('-s', serial, 'reverse', 'tcp:8081', 'tcp:8081')
    adb('-s', serial, 'reverse', 'tcp:5000', 'tcp:5000')
    adb('-s', serial, 'shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1')
    console.log(`${name}: ready`)
  } catch (e) {
    console.log(`${name}: failed: ${String(e.stderr || e.message).split('\n')[0]}`)
  }
}
