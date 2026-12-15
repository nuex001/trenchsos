package expo.modules.trenchalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Dismiss / Open buttons on the alarm notification. */
class AlarmActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Alarm.ACTION_DISMISS -> Alarm.dismiss(context)
      Alarm.ACTION_OPEN -> Alarm.openApp(context, AlarmPayload.fromBundle(intent.getBundleExtra(Alarm.EXTRA_PAYLOAD)))
    }
    AlarmActivity.closeIfOpen()
  }
}
