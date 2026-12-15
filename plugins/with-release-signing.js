// Signs release builds with credentials/release.keystore (made by scripts/make-keystore.mjs)
// instead of the shared debug key, so every APK you send can update the last one.
// Survives `expo prebuild`, which regenerates android/.
const { withAppBuildGradle } = require('expo/config-plugins')

const MARK = '// trenchsos-release-signing'

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents
    if (src.includes(MARK)) return cfg

    // 1. A `release` signing config read from credentials/keystore.properties (if present).
    src = src.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        ${MARK}
        def releaseProps = new Properties()
        def releasePropsFile = new File(rootDir, '../credentials/keystore.properties')
        if (releasePropsFile.exists()) {
            releasePropsFile.withInputStream { releaseProps.load(it) }
            release {
                storeFile new File(rootDir, '../credentials/' + releaseProps['storeFile'])
                storePassword releaseProps['storePassword']
                keyAlias releaseProps['keyAlias']
                keyPassword releaseProps['keyPassword']
            }
        }`,
    )

    // 2. Use it for release builds (falls back to the debug key when there is no keystore).
    src = src.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
      `$1signingConfig signingConfigs.findByName('release') ?: signingConfigs.debug`,
    )

    cfg.modResults.contents = src
    return cfg
  })
}
