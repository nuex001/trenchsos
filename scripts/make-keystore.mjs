// Creates credentials/release.keystore + credentials/keystore.properties (random passwords).
// Run once. BACK BOTH FILES UP: without them you can't ship an update that installs over
// the APK your friends already have (they'd have to uninstall first and lose their login).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'credentials')
const store = path.join(dir, 'release.keystore')
if (existsSync(store)) {
  console.log('credentials/release.keystore already exists; keeping it.')
  process.exit(0)
}
mkdirSync(dir, { recursive: true })
const password = randomBytes(18).toString('base64url')
const keytool = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'keytool') : 'keytool'
execFileSync(
  keytool,
  [
    '-genkeypair',
    '-v',
    '-storetype',
    'PKCS12',
    '-keystore',
    store,
    '-alias',
    'trenchsos',
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10000',
    '-storepass',
    password,
    '-keypass',
    password,
    '-dname',
    'CN=trenchSOS, O=trenchSOS, C=US',
  ],
  { stdio: 'ignore' },
)
writeFileSync(
  path.join(dir, 'keystore.properties'),
  `storeFile=release.keystore\nstorePassword=${password}\nkeyAlias=trenchsos\nkeyPassword=${password}\n`,
)
console.log('Created credentials/release.keystore and credentials/keystore.properties. Back up the credentials folder.')
