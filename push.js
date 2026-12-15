import { existsSync, readFileSync } from 'node:fs';
import { cert, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

/**
 * Push via Firebase Cloud Messaging (HTTP v1, through firebase-admin).
 * This is what reaches a phone whose app is closed or asleep: Android shows
 * the notification even when the app process is dead.
 *
 * Setup: Firebase console → Project settings → Service accounts → Generate
 * new private key. Save it as server/firebase-service-account.json, or point
 * FIREBASE_SERVICE_ACCOUNT at it. Without it, push is off and the server logs why.
 */
// Alert sounds the app ships (client/src/services/sounds.ts). Each has its own
// Android channel, because a channel's sound is fixed when it's created.
const SOUND_FILES = {
  siren: 'siren.wav',
  alarm: 'alarm.wav',
  chime: 'chime.wav',
  pulse: 'pulse.wav',
  jet: 'jet_car.mp3',
  rotor: 'rotor_spool.mp3',
  turbo: 'turbopump.mp3',
  whoosh: 'jet_whoosh.wav',
};
export const ALERT_SOUNDS = new Set(['default', ...Object.keys(SOUND_FILES)]);
const channelFor = (sound) => (sound === 'default' ? 'price-alerts-v2' : `alerts-${sound}`); // = client sounds.ts
const fileFor = (sound) => SOUND_FILES[sound] ?? 'default';
const KEY_PATH = process.env.FIREBASE_SERVICE_ACCOUNT ?? new URL('./firebase-service-account.json', import.meta.url);

let messaging = null;
export let pushStatus = 'off: no firebase-service-account.json';

/**
 * Service-account credentials. On a host, secrets are environment variables, not files:
 * FIREBASE_SERVICE_ACCOUNT_JSON holds the file's contents (raw JSON or base64).
 * Locally, the file next to this one is used.
 */
function loadServiceAccount() {
  const inline = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (inline) {
    return JSON.parse(inline.startsWith('{') ? inline : Buffer.from(inline, 'base64').toString('utf8'));
  }
  return existsSync(KEY_PATH) ? JSON.parse(readFileSync(KEY_PATH, 'utf8')) : null;
}

try {
  const account = loadServiceAccount();
  if (account) {
    initializeApp({ credential: cert(account) });
    messaging = getMessaging();
    pushStatus = `on (project ${account.project_id})`;
  }
} catch (e) {
  pushStatus = `off: ${e.message}`;
}

// Tokens FCM says are gone for good; the caller removes them.
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);
/** Last send failure that isn't about one device (e.g. missing FCM permission), for /api/health. */
export let pushLastError = null;

const RETRYABLE_CODES = new Set(['messaging/internal-error', 'messaging/server-unavailable', 'messaging/unavailable']);

const fmtPct = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;

const fmtUsd = (n) =>
  n == null ? '?' : n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`;

/** A ringing, lock-screen notification on the device's chosen sound channel. */
function buildMessage({ token, sound = 'default' }, { title, body, data, tag }) {
  return {
    token,
    // Shown by Android itself when the app is closed.
    notification: { title, body },
    // Read by the app to open the right screen. FCM data values must be strings.
    data,
    android: {
      priority: 'high', // delivered immediately, even in Doze
      ttl: 15 * 60 * 1000, // a price alert or call older than 15 min is noise
      collapseKey: tag,
      notification: {
        channelId: channelFor(sound),
        priority: 'max',
        sound: fileFor(sound), // pre-Android 8 only; the channel decides after that
        defaultVibrateTimings: true,
        visibility: 'public',
        tag, // a repeat replaces the old notification instead of stacking
        color: '#C93030',
      },
    },
    apns: {
      headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
      payload: { aps: { sound: fileFor(sound), 'interruption-level': 'time-sensitive' } },
    },
  };
}

/**
 * Data-only, high-priority message for Android builds with the native alarm module.
 * No `notification` field, so the app's messaging service runs even when the app is
 * killed and shows a full-screen, looping alarm (alarm stream: rings on silent/DND).
 */
function buildAlarmMessage({ token, sound = 'default' }, { title, body, data, tag }) {
  const file = fileFor(sound);
  return {
    token,
    data: {
      ...data,
      kind: 'sos_alarm',
      title,
      body,
      sound,
      soundRes: file && file !== 'default' ? file.replace(/\.[^.]+$/, '') : '',
    },
    android: { priority: 'high', ttl: 15 * 60 * 1000, collapseKey: tag },
  };
}

const wantsAlarm = (device, content) =>
  content.alarm && device.platform === 'android' && device.caps?.includes('fullscreen_alarm');

function alertContent(evt) {
  const symbol = evt.token?.symbol ?? evt.mint.slice(0, 4);
  const verb = evt.movePct >= 0 ? 'up' : 'down';
  const rule = `${evt.thresholdPct}% ${evt.direction === 'either' ? 'move' : evt.direction}`;
  return {
    title: `${evt.squad ? `${evt.squad.name} · ` : ''}${symbol} is ${verb} ${fmtPct(evt.movePct)}`,
    body: evt.squad
      ? `Squad alert by @${evt.squad.by}: ${rule}. Tap to open.`
      : `Your ${rule} alert fired. Tap to open.`,
    data: { kind: 'alert_fired', event: JSON.stringify(evt) },
    tag: evt.alertId,
    alarm: true,
  };
}

/** A squad member called a token: ring everyone else with its safety snapshot. */
function callContent(squad, post) {
  const symbol = post.token?.symbol ?? post.mint.slice(0, 4);
  const st = post.stats ?? {};
  const facts = [
    `Liq ${fmtUsd(st.liquidityUsd)}`,
    st.top10Pct != null ? `Top10 ${st.top10Pct.toFixed(0)}%` : null,
    st.mintAuthority ? 'mint authority ON' : null,
    st.freezeAuthority ? 'freeze authority ON' : null,
    st.honeypot ? 'HONEYPOT' : null,
  ].filter(Boolean);
  return {
    title: `${squad.name} · @${post.author} called ${symbol}`,
    body: `${post.note ? `“${post.note}” · ` : ''}${facts.join(' · ')}. Tap to check it.`,
    data: {
      kind: 'squad_call',
      squadId: squad.id,
      postId: post.id,
      mint: post.mint,
      ts: String(post.ts),
    },
    tag: `call:${squad.id}`,
  };
}

/**
 * Send to every device. Retries a transient failure once.
 * Returns { sent, dead } where `dead` lists tokens to forget.
 */
async function sendToDevices(devices, content) {
  if (!messaging || !devices?.length) return { sent: 0, dead: [] };
  let sent = 0;
  const dead = [];
  await Promise.all(
    devices.map(async (device) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await messaging.send(wantsAlarm(device, content) ? buildAlarmMessage(device, content) : buildMessage(device, content));
          sent++;
          pushLastError = null;
          return;
        } catch (e) {
          if (DEAD_TOKEN_CODES.has(e.code)) {
            dead.push(device.token);
            return;
          }
          if (!RETRYABLE_CODES.has(e.code) || attempt === 1) {
            // mismatched-credential with "Permission ... denied" = the service account can't send
            // for this project (FCM API off or missing role), not a bad token: keep the token.
            pushLastError = { code: e.code, message: e.message.split(' Remediate')[0], at: new Date().toISOString() };
            console.error('push failed:', e.code, '-', pushLastError.message);
            return;
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }),
  );
  return { sent, dead };
}

export const sendAlertPush = (devices, evt) => sendToDevices(devices, alertContent(evt));
/** `post` must already carry `author` (username). */
export const sendSquadCallPush = (devices, squad, post) => sendToDevices(devices, callContent(squad, post));
