# trenchSOS

**Know if a Solana token is safe before you ape, and get woken up when it moves.**

trenchSOS is an Android app for memecoin traders. Paste any Solana token address and get a one-screen safety verdict. Set a price alert and the phone rings like an alarm clock, full screen, even when the app is closed or the phone is on Do Not Disturb. You sign in with your Solana wallet, and squads let friends share calls and ring each other's phones.

📱 **Download the APK:** [latest release](../../releases/latest) (Android 7+)
🎥 **Demo video:** _add link_

| Token safety check | Price alert | Full-screen alarm | Squads |
| --- | --- | --- | --- |
| ![Token card](docs/screenshots/token.png) | ![Set alert](docs/screenshots/alert.png) | ![Alarm](docs/screenshots/alarm.png) | ![Squad](docs/screenshots/squad.png) |

## What it does

- **Safety verdict in seconds.** Paste a mint, share one to the app, or tap a popular token. You get **CLEAR / CAUTION / DANGER** from eight signals:
  - liquidity
  - mint authority
  - freeze authority
  - top-10 holder share
  - 24h volume
  - 24h move
  - GeckoTerminal trust score
  - pool count
- **Price alerts that actually wake you.** Set an up, down or either-way move. The server watches the live price stream, and when the move hits, the phone gets a high-priority push and shows a full-screen alarm with a sound you choose. It works with the app closed.
- **Squads.** Create a squad with an invite code, call a token to everyone, and set squad alerts that ring every member's phone.
- **Live.** Prices and alarms arrive over one WebSocket while the app is open; nothing polls.
- **Watchlist** and **credits**: 5 free alerts, then credit packs bought with a wallet-signed purchase.

## How CoinGecko API is used

CoinGecko is the app's only market-data source. Every call goes through the server, so the API key never ships in the APK. The server uses:

| Endpoint | Used for |
| --- | --- |
| `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` | Price, liquidity, FDV, volume, 24h change and top pools for the safety card |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Logo, name, mint/freeze authority, holder distribution, GeckoTerminal trust score |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders` | Top-10 holder concentration (when the plan allows) |
| `GET /onchain/simple/networks/solana/token_price/{mints}` | Batched prices for the watchlist and alert reference prices |
| **WebSocket** `wss://stream.coingecko.com/v1` | Live on-chain price stream: drives every price alert and the live prices in the app |

The server subscribes to the stream only for tokens that have alerts or are on screen. It caches REST responses, so many users looking at the same token cost one call. Every screen that shows CoinGecko data carries a **"Data by CoinGecko"** credit that links to coingecko.com.

## How Solana Mobile is used

- **Mobile Wallet Adapter** (via `@wallet-ui/react-native-kit`) connects Phantom, Solflare or any MWA wallet on the device, or the Fake Wallet on an emulator.
- **Sign-in with your wallet.** The app asks the wallet to sign a plain-text message (app domain, wallet address, timestamp), and the server checks the ed25519 signature before issuing a session. Your wallet *is* your account: no email or password, and signing in on a new phone recovers your alerts, username and squads.
- **Wallet-signed purchases.** Buying a credit pack is a message the wallet signs, which the server verifies before adding credits.
- **Solana mainnet RPC** shows wallet balances on the Wallet page.

## Repo layout

This repo is the Android app. The server (Node + Express, deployed on Railway) lives in its own repo: [nuex001/trenchsos](https://github.com/nuex001/trenchsos).

```
src/app/(tabs)/index.tsx      screens
src/components/               token card, alert sheet, squads, onboarding
src/services/                 API client, push, alarm, live socket
modules/trench-alarm/         native module: full-screen alarm + network tuning
scripts/build-apk.mjs         release APK build
```

## Setup

You need Node 20+, Android Studio (an emulator or a device), a [CoinGecko API key](https://www.coingecko.com/en/api), a MongoDB database, and a Firebase project for push.

### 1. Server

```bash
git clone https://github.com/nuex001/trenchsos.git trenchsos-server
cd trenchsos-server
cp .env.example .env      # fill in CG_API_KEY, MONGODB_URI
npm install
npm run dev               # http://localhost:5000
```

- **Push notifications:** in Firebase, go to Project settings → Service accounts → Generate key. Save the file as `firebase-service-account.json` in the server folder.
- **When hosting:** paste the file's contents into the `FIREBASE_SERVICE_ACCOUNT_JSON` variable instead.

### 2. App

```bash
# in this repo
cp .env.example .env      # EXPO_PUBLIC_SOLANA_RPC_URL; leave EXPO_PUBLIC_API_URL empty to use the local server
npm install
```

- **Firebase app config:** add an Android app with package `com.trenchsos.app`. Download `google-services.json` into the repo root (next to `app.json`).
- **Run on an emulator or a device:**
  ```bash
  npm run android           # builds the dev client and starts Metro
  ```
- **No wallet on the emulator:** install the Fake Wallet from [Solana Mobile's mobile-wallet-adapter repo](https://github.com/solana-mobile/mobile-wallet-adapter).

### 3. Release APK

```bash
cp .env.example .env.production   # set EXPO_PUBLIC_API_URL to your https server
npm run keystore                  # once: creates the signing key in credentials/
npm run apk                       # → release/trenchSOS.apk
```

## License

Apache 2.0, see [LICENSE](LICENSE).
