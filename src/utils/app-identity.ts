/**
 * Identity the wallet sees. Wallets key their saved approval (auth token) to
 * `uri`, so without it every request shows "Connect" again instead of going
 * straight to the signature prompt. The Sign In With Solana domain must match
 * this host, or wallets flag the request as a possible phishing attempt.
 * The server checks the same domain (APP_DOMAIN in server/.env).
 *
 * Replace with the domain you will ship from.
 */
export const APP_NAME = 'trenchSOS'
// Keep these in sync (React Native's URL has no .host, so we don't parse it).
export const APP_DOMAIN = 'trenchsos.app'
export const APP_URI = `https://${APP_DOMAIN}`

export const SIGN_IN_STATEMENT =
  'Sign in to trenchSOS to arm price alerts and buy credits. This is free and sends no transaction.'

/** Fresh Sign In With Solana payload. */
export function makeSignInPayload() {
  const nonce = Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join('')
  return {
    domain: APP_DOMAIN,
    uri: APP_URI,
    statement: SIGN_IN_STATEMENT,
    version: '1',
    nonce,
    issuedAt: new Date().toISOString(),
  }
}

/**
 * Plain message for one-off signatures (credit purchases, re-verifying).
 * The server checks: starts with "<domain> wants you to", names the wallet,
 * and "Issued At" is recent.
 */
export function makeSignableMessage(action: string, address: string) {
  return new TextEncoder().encode(
    `${APP_DOMAIN} wants you to ${action}.\n\nWallet: ${address}\nIssued At: ${new Date().toISOString()}`,
  )
}

export function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

export function randomId(length = 24) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}
