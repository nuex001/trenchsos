package expo.modules.trenchalarm

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TrenchAlarmModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("TrenchAlarm")

    /** Newest firing the native alarm already rang for (ms), so the app doesn't ring again. */
    Function("handledEventTs") { Alarm.handledTs(context).toDouble() }

    /** Android 14+: whether the user allows full-screen alarms for this app. */
    Function("canUseFullScreen") { Alarm.canUseFullScreen(context) }

    Function("openFullScreenSettings") {
      val intent =
        if (Build.VERSION.SDK_INT >= 34) {
          Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${context.packageName}"))
        } else {
          Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Ring the alarm now with the given payload (same keys as the FCM data message). */
    Function("showTestAlarm") { data: Map<String, String> ->
      val payload = AlarmPayload.fromData(data) ?: throw IllegalArgumentException("bad alarm payload")
      Alarm.show(context, payload, launchScreen = true)
    }

    Function("dismiss") { Alarm.dismiss(context) }

    /** Drop idle HTTP connections (they may have died while the app was in the background). */
    Function("resetConnections") { TrenchNetwork.evictIdle() }
  }
}
