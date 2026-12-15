import { useState } from 'react'
import { AppState } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useAppStore } from '../store/app-store'
import { makeSignableMessage } from '../utils/app-identity'

/** The wallet's local session socket wasn't ready (it was still closing the previous request). */
const isWalletBusy = (e: unknown) =>
  /Unable to connect to websocket|ConnectionFailedException|session.*(closed|terminated)/i.test(
    e instanceof Error ? e.message : String(e),
  )

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Resolve once trenchSOS is back in front (the wallet app has closed), max `timeoutMs`. */
function untilActive(timeoutMs = 5000) {
  if (AppState.currentState === 'active') return Promise.resolve()
  return new Promise<void>((resolve) => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') done()
    })
    const timer = setTimeout(done, timeoutMs)
    function done() {
      clearTimeout(timer)
      sub.remove()
      resolve()
    }
  })
}

/**
 * Run a wallet request, but fail fast if the wallet never opens: a request that
 * opens the wallet sends trenchSOS to the background. If the app stays in front
 * for `ms`, nothing appeared, so stop waiting (otherwise the screen hangs on
 * "Check your wallet…" forever).
 */
function withWalletOpenGuard<T>(request: () => Promise<T>, ms = 8000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let left = AppState.currentState !== 'active'
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') left = true
    })
    const timer = setTimeout(() => {
      if (!left) finish(() => reject(new Error('WALLET_DID_NOT_OPEN')))
    }, ms)
    function finish(settle: () => void) {
      clearTimeout(timer)
      sub.remove()
      settle()
    }
    request().then(
      (v) => finish(() => resolve(v)),
      (e) => finish(() => reject(e)),
    )
  })
}

export function friendlyWalletError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (message === 'WALLET_DID_NOT_OPEN') return "Your wallet didn't open. Tap Sign message to verify to try again."
  if (isWalletBusy(error)) return "Couldn't reach your wallet. Tap Sign message to verify to try again."
  if (/declin|reject|cancel|not approved/i.test(message)) return 'Request cancelled in your wallet.'
  if (/no installed wallet|ERROR_WALLET_NOT_FOUND|not found/i.test(message))
    return 'No compatible wallet app found. Install Phantom, Solflare or another Solana mobile wallet.'
  return message || 'The wallet request did not complete. Try again.'
}

/**
 * Wallet sign-in, shared by onboarding and the Wallet page.
 * Two wallet prompts: 1) connect (authorize the app), 2) sign a plain message
 * the server verifies. Backing out of step 2 leaves the wallet connected, and
 * `verify()` retries just the signature.
 */
export function useWalletAuth() {
  const { account, connect, disconnect, signMessages } = useMobileWallet()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const walletAddress = account?.address.toString() ?? null

  const verify = async (address = walletAddress) => {
    if (!address) return false
    setError(null)
    setBusy(true)
    try {
      const message = makeSignableMessage('verify ownership of this wallet', address)
      let signature: Uint8Array
      try {
        ;[signature] = await withWalletOpenGuard(() => signMessages([message]))
      } catch (e) {
        // The wallet was still closing the connect session: give it a moment, retry once.
        if (!isWalletBusy(e)) throw e
        await untilActive()
        await sleep(1200)
        ;[signature] = await withWalletOpenGuard(() => signMessages([message]))
      }
      const res = await useAppStore.getState().verifyWallet(address, message, signature)
      if (!res.ok) setError(`Server rejected the signature: ${res.error}`)
      return res.ok
    } catch (e) {
      setError(friendlyWalletError(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const signIn = async () => {
    setError(null)
    setBusy(true)
    let address: string
    try {
      address = (await connect()).address.toString()
    } catch (e) {
      setError(friendlyWalletError(e))
      setBusy(false)
      return false
    }
    // Opening the sign prompt while the wallet is still closing the connect
    // session fails ("Unable to connect to websocket server") or hangs. Wait for
    // the app to be back in front, then a beat for the wallet to finish.
    await untilActive()
    await sleep(700)
    return verify(address)
  }

  const disconnectWallet = async () => {
    setError(null)
    await disconnect().catch(() => undefined)
  }

  return {
    account,
    walletAddress,
    busy,
    error,
    setError,
    signIn,
    verify,
    disconnect: disconnectWallet,
    signMessages,
  }
}
