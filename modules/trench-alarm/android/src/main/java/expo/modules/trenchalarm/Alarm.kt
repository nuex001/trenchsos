package expo.modules.trenchalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import org.json.JSONObject

/**
 * What an alarm shows. Built from the FCM data message the server sends
 * (kind = "sos_alarm") or from the app's "Test alarm" button.
 */
data class AlarmPayload(
  val title: String,
  val body: String,
  val symbol: String,
  val movePct: Double,
  val mint: String,
  val ts: Long,
  val squad: String?,
  /** Sound id as the app names it ("default", "siren", ...). */
  val sound: String,
  /** Raw resource basename for that sound ("siren", "jet_car"), empty for default. */
  val soundRes: String,
) {
  fun toBundle() = Bundle().apply {
    putString("title", title)
    putString("body", body)
    putString("symbol", symbol)
    putDouble("movePct", movePct)
    putString("mint", mint)
    putLong("ts", ts)
    putString("squad", squad)
    putString("sound", sound)
    putString("soundRes", soundRes)
  }

  companion object {
    fun fromData(data: Map<String, String?>): AlarmPayload? {
      val event = runCatching { JSONObject(data["event"] ?: return null) }.getOrNull() ?: return null
      val token = event.optJSONObject("token")
      val squad = event.optJSONObject("squad")
      return AlarmPayload(
        title = data["title"] ?: "Price alert",
        body = data["body"] ?: "",
        symbol = token?.optString("symbol")?.takeIf { it.isNotEmpty() } ?: event.optString("mint").take(4),
        movePct = event.optDouble("movePct", 0.0),
        mint = event.optString("mint"),
        ts = event.optLong("ts", System.currentTimeMillis()),
        squad = squad?.optString("name")?.takeIf { it.isNotEmpty() },
        sound = data["sound"] ?: "default",
        soundRes = data["soundRes"] ?: "",
      )
    }

    fun fromBundle(b: Bundle?): AlarmPayload? {
      if (b == null || b.getString("mint") == null) return null
      return AlarmPayload(
        title = b.getString("title") ?: "Price alert",
        body = b.getString("body") ?: "",
        symbol = b.getString("symbol") ?: "",
        movePct = b.getDouble("movePct"),
        mint = b.getString("mint") ?: "",
        ts = b.getLong("ts"),
        squad = b.getString("squad"),
        sound = b.getString("sound") ?: "default",
        soundRes = b.getString("soundRes") ?: "",
      )
    }
  }
}

object Alarm {
  const val NOTIFICATION_ID = 7001
  const val EXTRA_PAYLOAD = "trench_alarm_payload"
  const val ACTION_DISMISS = "expo.modules.trenchalarm.DISMISS"
  const val ACTION_OPEN = "expo.modules.trenchalarm.OPEN"
  /** Rings at most this long, like a phone alarm. */
  const val RING_MS = 60_000L
  private const val PREFS = "trench_alarm"
  private const val KEY_HANDLED_TS = "handledTs"

  /**
   * Channel per sound: a channel's sound is fixed once created. Uses the ALARM
   * audio stream, which plays in silent mode and is allowed through Do Not
   * Disturb by default.
   */
  private fun channelFor(context: Context, p: AlarmPayload): String {
    val id = "sos-alarm-${p.sound}"
    val nm = context.getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(id) == null) {
      val sound: Uri =
        if (p.soundRes.isNotEmpty() &&
          context.resources.getIdentifier(p.soundRes, "raw", context.packageName) != 0
        ) {
          Uri.parse("android.resource://${context.packageName}/raw/${p.soundRes}")
        } else {
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        }
      val channel = NotificationChannel(id, "SOS alarm · ${p.sound}", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Full-screen alarm when a price alert fires"
        setSound(
          sound,
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
        )
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 600, 400, 600, 400, 600)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setBypassDnd(true) // honoured if the user lets the app override DND
      }
      nm.createNotificationChannel(channel)
    }
    return id
  }

  private fun smallIcon(context: Context): Int {
    val res = context.resources
    val named = res.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (named != 0) named else context.applicationInfo.icon
  }

  private fun flags() = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  /** Post the ringing, full-screen alarm. The sound loops (FLAG_INSISTENT) until dismissed or RING_MS. */
  fun show(context: Context, p: AlarmPayload, launchScreen: Boolean = false) {
    markHandled(context, p.ts)
    val channel = channelFor(context, p)

    val screen = Intent(context, AlarmActivity::class.java).apply {
      putExtra(EXTRA_PAYLOAD, p.toBundle())
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    }
    val screenPi = PendingIntent.getActivity(context, 1, screen, flags())
    val dismissPi = PendingIntent.getBroadcast(
      context, 2,
      Intent(context, AlarmActionReceiver::class.java).setAction(ACTION_DISMISS),
      flags(),
    )
    val openPi = PendingIntent.getBroadcast(
      context, 3,
      Intent(context, AlarmActionReceiver::class.java).setAction(ACTION_OPEN).putExtra(EXTRA_PAYLOAD, p.toBundle()),
      flags(),
    )

    val notification = NotificationCompat.Builder(context, channel)
      .setSmallIcon(smallIcon(context))
      .setColor(Color.parseColor("#C93030"))
      .setContentTitle(p.title)
      .setContentText(p.body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(p.body))
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setFullScreenIntent(screenPi, true)
      .setContentIntent(screenPi)
      .setDeleteIntent(dismissPi)
      .setOngoing(true)
      .setAutoCancel(false)
      .setTimeoutAfter(RING_MS)
      .addAction(0, "Dismiss", dismissPi)
      .addAction(0, "Open", openPi)
      .build()
    notification.flags = notification.flags or Notification.FLAG_INSISTENT

    context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)

    // In the foreground (test button) a full-screen intent only shows a heads-up,
    // so open the alarm screen directly.
    if (launchScreen) context.startActivity(screen)
  }

  /** Stops the sound and removes the alarm. */
  fun dismiss(context: Context) {
    context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
  }

  /** Open the app on the token (the app's deep-link handler loads its card). */
  fun openApp(context: Context, p: AlarmPayload?) {
    dismiss(context)
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    if (p != null && p.mint.isNotEmpty()) {
      val scheme = schemeFor(context)
      if (scheme != null) {
        launch.action = Intent.ACTION_VIEW
        launch.data = Uri.parse("$scheme://token/${p.mint}")
      }
    }
    context.startActivity(launch)
  }

  /** The app's deep-link scheme, read from its manifest (e.g. "templates"). */
  private fun schemeFor(context: Context): String? {
    val probe = Intent(Intent.ACTION_VIEW).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(context.packageName)
    return listOf("templates", "trenchsos").firstOrNull { scheme ->
      probe.data = Uri.parse("$scheme://token/x")
      context.packageManager.queryIntentActivities(probe, 0).isNotEmpty()
    }
  }

  // The app skips firings the native alarm already rang for, so opening the app
  // afterwards doesn't ring a second time.
  fun markHandled(context: Context, ts: Long) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (ts > prefs.getLong(KEY_HANDLED_TS, 0)) prefs.edit().putLong(KEY_HANDLED_TS, ts).apply()
  }

  fun handledTs(context: Context): Long =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_HANDLED_TS, 0)

  fun canUseFullScreen(context: Context): Boolean =
    Build.VERSION.SDK_INT < 34 || context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
}
