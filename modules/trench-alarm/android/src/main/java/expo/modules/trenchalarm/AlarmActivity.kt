package expo.modules.trenchalarm

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.res.ResourcesCompat
import java.lang.ref.WeakReference
import java.util.Locale
import kotlin.math.abs

/**
 * The full-screen alarm: shows over the lock screen and turns the screen on.
 * The sound itself belongs to the notification (it keeps ringing even if this
 * screen never shows, e.g. when the phone is in use and Android shows a
 * heads-up instead), so closing this screen means dismissing the notification.
 */
class AlarmActivity : Activity() {
  private val handler = Handler(Looper.getMainLooper())
  private var payload: AlarmPayload? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    current = WeakReference(this)
    wakeOverLockScreen()
    payload = AlarmPayload.fromBundle(intent.getBundleExtra(Alarm.EXTRA_PAYLOAD))
    setContentView(build(payload))
    // The notification stops ringing after RING_MS; close with it.
    handler.postDelayed({ finish() }, Alarm.RING_MS)
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    if (current?.get() === this) current = null
    super.onDestroy()
  }

  @Deprecated("Back = dismiss, like an alarm clock")
  override fun onBackPressed() {
    Alarm.dismiss(this)
    finish()
  }

  private fun wakeOverLockScreen() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON,
      )
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
  }

  private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

  // Same fonts as the app (src/components/ui.tsx): Inter for text, Space Grotesk for numbers.
  private fun font(id: Int): Typeface = runCatching { ResourcesCompat.getFont(this, id) }.getOrNull() ?: Typeface.DEFAULT

  private val interMedium by lazy { font(R.font.inter_medium) }
  private val interSemibold by lazy { font(R.font.inter_semibold) }
  private val interBold by lazy { font(R.font.inter_bold) }
  private val spaceGrotesk by lazy { font(R.font.space_grotesk_bold) }

  private fun text(value: String, sizeSp: Float, color: Int, face: Typeface, spacingPx: Float = 0f) = TextView(this).apply {
    text = value
    setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
    setTextColor(color)
    gravity = Gravity.CENTER
    typeface = face
    includeFontPadding = false
    // React Native letterSpacing is in px; Android's is in em.
    if (spacingPx != 0f) letterSpacing = spacingPx / sizeSp
  }

  private fun circle(size: Int, color: Int) = View(this).apply {
    background = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(color)
    }
    layoutParams = FrameLayout.LayoutParams(dp(size), dp(size), Gravity.CENTER)
  }

  private fun button(label: String, filled: Boolean, onClick: () -> Unit) = Button(this).apply {
    text = label
    isAllCaps = false
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
    typeface = interSemibold
    setTextColor(if (filled) Color.WHITE else INK)
    stateListAnimator = null
    background = GradientDrawable().apply {
      cornerRadius = dp(18).toFloat()
      setColor(if (filled) RED else Color.WHITE)
      if (!filled) setStroke(dp(1), BORDER)
    }
    setOnClickListener { onClick() }
  }

  private fun build(p: AlarmPayload?): View {
    val up = (p?.movePct ?: 0.0) >= 0
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setBackgroundColor(Color.WHITE)
      setPadding(dp(24), dp(56), dp(24), dp(36))
    }

    root.addView(text("SOS · PRICE ALARM", 13f, RED, spaceGrotesk, spacingPx = 1.5f))
    root.addView(
      text(p?.symbol ?: "Alert", 48f, INK, interBold, spacingPx = -1.5f),
      LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) },
    )
    p?.squad?.let { root.addView(text("Squad · $it", 15f, INK, interMedium)) }

    // Concentric rings around the bell, as in the app.
    val rings = FrameLayout(this).apply {
      addView(circle(260, Color.parseColor("#FBEAEA")))
      addView(circle(196, Color.parseColor("#F6D5D5")))
      addView(circle(132, RED))
      addView(text("!", 64f, Color.WHITE, spaceGrotesk).apply {
        layoutParams = FrameLayout.LayoutParams(-2, -2, Gravity.CENTER)
      })
    }
    root.addView(rings, LinearLayout.LayoutParams(-1, 0, 1f).apply { topMargin = dp(8) })

    val move = String.format(Locale.US, "%s%.1f%%", if (up) "+" else "−", abs(p?.movePct ?: 0.0))
    root.addView(text(move, 64f, if (up) GREEN else RED, spaceGrotesk, spacingPx = -2f))
    root.addView(
      text(p?.body ?: "", 15f, MUTED, interMedium),
      LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(28) },
    )

    val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
    actions.addView(
      button("Dismiss", filled = false) {
        Alarm.dismiss(this)
        finish()
      },
      LinearLayout.LayoutParams(0, dp(58), 1f).apply { rightMargin = dp(12) },
    )
    actions.addView(
      button("Open token", filled = true) {
        Alarm.openApp(this, payload)
        finish()
      },
      LinearLayout.LayoutParams(0, dp(58), 1.3f),
    )
    root.addView(actions, LinearLayout.LayoutParams(-1, -2))
    return root
  }

  companion object {
    private val RED = Color.parseColor("#C93030")
    private val INK = Color.parseColor("#0A0A0A")
    private val MUTED = Color.parseColor("#57534E")
    private val GREEN = Color.parseColor("#15803D")
    private val BORDER = Color.parseColor("#E7E5E4")
    private var current: WeakReference<AlarmActivity>? = null

    /** Close the screen when the alarm is handled from the notification instead. */
    fun closeIfOpen() {
      current?.get()?.finish()
    }
  }
}
