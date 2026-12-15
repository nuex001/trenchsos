// Builds the shareable release APK → release/trenchSOS.apk
//
//   npm run apk
//
// Needs EXPO_PUBLIC_API_URL (your deployed https server) in .env.production, and
// credentials/ from `node scripts/make-keystore.mjs`. The APK runs on its own: no
// Metro, no PC. Send it to friends; installing a newer one over it keeps their login.
import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit' })
const fail = (msg) => {
  console.error(`\n✗ ${msg}\n`)
  process.exit(1)
}

// 1. Server URL. Release builds only allow https.
const envFile = path.join(root, '.env.production')
const fromFile = existsSync(envFile)
  ? readFileSync(envFile, 'utf8')
      .match(/^EXPO_PUBLIC_API_URL=(.*)$/m)?.[1]
      ?.trim()
  : undefined
const api = (process.env.EXPO_PUBLIC_API_URL ?? fromFile ?? '').replace(/\/+$/, '').replace(/\/api$/, '')
if (!/^https:\/\/[^/]+/.test(api)) {
  fail('Set EXPO_PUBLIC_API_URL=https://<your-server> in client/.env.production (your deployed server).')
}
try {
  const health = await (await fetch(`${api}/api/health`, { signal: AbortSignal.timeout(15000) })).json()
  console.log(`Server ${api}: push ${health.push}, store ${health.store}, prices ${health.priceStream}`)
  if (!String(health.push).startsWith('on'))
    console.warn('⚠ Push is off on the server: alarms will not reach closed apps.')
  if (!String(health.store).startsWith('mongodb'))
    console.warn('⚠ Server is not using MongoDB: data is lost on every deploy.')
} catch (e) {
  fail(`Can't reach ${api}/api/health (${e.message}). Is the server deployed?`)
}

// 2. Firebase config must be for this app's package, or push (and the build) fails.
const pkg = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo.android.package
const gsFile = path.join(root, 'google-services.json')
if (!existsSync(gsFile)) fail('client/google-services.json is missing (Firebase console → Project settings → Your apps).')
const gsPackages = JSON.parse(readFileSync(gsFile, 'utf8')).client.map((c) => c.client_info.android_client_info.package_name)
if (!gsPackages.includes(pkg)) {
  fail(
    `google-services.json is for ${gsPackages.join(', ')}, but the app is ${pkg}.\n` +
      `  Firebase console → Project settings → Add app → Android, package "${pkg}",\n` +
      `  then download the new google-services.json into client/ and run this again.`,
  )
}

// 3. Signing key, so updates install over the previous APK.
if (!existsSync(path.join(root, 'credentials/keystore.properties'))) run('node scripts/make-keystore.mjs')

// 4. Regenerate native config (app name, signing plugin, sounds), then build.
run('npx expo prebuild --platform android --no-install')
// Gradle doesn't track .env files, so a changed server URL would keep the old
// JS bundle. Drop the previous release bundle to force a fresh one.
for (const dir of ['generated/assets/react/release', 'generated/res/react/release', 'intermediates/assets/release'])
  rmSync(path.join(root, 'android/app/build', dir), { recursive: true, force: true })
// Full path: Windows shells don't always run a bare name from the current folder.
const gradlew = `"${path.join(root, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew')}"`
// arm phones + x86_64 emulators; skipping 32-bit x86 keeps the APK smaller.
run(
  `${gradlew} app:assembleRelease -PreactNativeArchitectures=armeabi-v7a,arm64-v8a,x86_64`,
  path.join(root, 'android'),
)

const built = path.join(root, 'android/app/build/outputs/apk/release/app-release.apk')
mkdirSync(path.join(root, 'release'), { recursive: true })
const out = path.join(root, 'release/trenchSOS.apk')
copyFileSync(built, out)
console.log(`\n✓ ${out}\n  Points at ${api}. Send this file to your friends.`)
