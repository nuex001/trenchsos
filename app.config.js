/* global __dirname */
const fs = require('node:fs')
const path = require('node:path')

/**
 * Extends app.json. Adds push notifications, and wires Firebase in only when
 * google-services.json is present, so builds keep working before Firebase is set up.
 *
 * Firebase console → Add app → Android, package = android.package below,
 * then download google-services.json into this folder and rebuild.
 */
module.exports = ({ config }) => {
  const googleServices = path.join(__dirname, 'google-services.json')
  const hasFirebase = fs.existsSync(googleServices)

  return {
    ...config,
    android: {
      ...config.android,
      ...(hasFirebase ? { googleServicesFile: './google-services.json' } : {}),
      permissions: [...(config.android?.permissions ?? []), 'android.permission.POST_NOTIFICATIONS'],
    },
    plugins: [
      ...(config.plugins ?? []),
      './plugins/with-release-signing',
      [
        'expo-notifications',
        {
          color: '#C93030',
          // Status-bar icon: white silhouette on transparent (Android tints it).
          icon: './assets/images/notification-icon.png',
          defaultChannel: 'price-alerts-v2',
          // Alert tones (see src/services/sounds.ts). Bundled as Android raw resources / iOS bundle files.
          sounds: fs
            .readdirSync(path.join(__dirname, 'assets/sounds'))
            .filter((f) => /\.(wav|mp3|ogg)$/.test(f))
            .map((f) => `./assets/sounds/${f}`),
        },
      ],
    ],
  }
}
