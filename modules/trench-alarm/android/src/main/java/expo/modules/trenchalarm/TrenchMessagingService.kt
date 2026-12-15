package expo.modules.trenchalarm

import android.app.ActivityManager
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Receives every FCM message before expo-notifications does.
 * An alarm ("sos_alarm") with the app in the background or closed rings
 * natively, with no JavaScript needed. Everything else, and alarms while the
 * app is on screen (the app's own alarm screen handles those), goes to Expo.
 */
class TrenchMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = remoteMessage.data
    if (data["kind"] == "sos_alarm" && !appInForeground()) {
      val payload = AlarmPayload.fromData(data)
      if (payload != null) {
        Alarm.show(applicationContext, payload)
        return
      }
    }
    super.onMessageReceived(remoteMessage)
  }

  private fun appInForeground(): Boolean {
    val info = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(info)
    return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }
}
