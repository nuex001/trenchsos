package expo.modules.trenchalarm

import android.app.Activity
import android.app.Application
import android.content.Context
import com.facebook.react.modules.network.OkHttpClientProvider
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import kotlin.concurrent.thread
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.Protocol

/**
 * Keeps the app's HTTP requests from hanging after a trip to the background.
 *
 * Android blocks a backgrounded app's network (while the wallet or a permission
 * prompt is in front). Packets in flight are dropped and TCP backs off its
 * retransmissions, so after the app returns that connection crawls for a long
 * time. Over HTTP/2 every request shares that one connection, and everything
 * hangs. So: use HTTP/1.1 (one stuck connection blocks only its own request),
 * and on returning to the foreground cancel requests still running on old
 * connections and drop idle ones. The JS side retries cancelled requests.
 */
object TrenchNetwork {
  val pool = ConnectionPool()
  val dispatcher = Dispatcher()

  /** Back in front: abandon everything opened while we may have been blocked. */
  fun onForeground() = background {
    dispatcher.cancelAll()
    pool.evictAll()
  }

  /** Drop idle connections only (safe while other requests are running). */
  fun evictIdle() = background { pool.evictAll() }

  // Closing a TLS socket writes to the network: never on the main thread.
  private fun background(block: () -> Unit) {
    thread(name = "trench-net", isDaemon = true) { block() }
  }
}

class TrenchNetworkPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) {
          // Used by React Native's fetch/XMLHttpRequest for every request.
          OkHttpClientProvider.setOkHttpClientFactory {
            OkHttpClientProvider.createClientBuilder(application)
              .connectionPool(TrenchNetwork.pool)
              .dispatcher(TrenchNetwork.dispatcher)
              .protocols(listOf(Protocol.HTTP_1_1))
              .build()
          }
        }
      },
    )

  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> =
    listOf(
      object : ReactActivityLifecycleListener {
        override fun onResume(activity: Activity) = TrenchNetwork.onForeground()
      },
    )
}
