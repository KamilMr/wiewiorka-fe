package finance.notifications.android

import android.annotation.TargetApi
import android.app.Notification
import android.content.Context
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import finance.notifications.NotificationInput
import finance.notifications.SourceMode
import java.time.Instant
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

public class ExpenseNotificationListenerService : NotificationListenerService() {
    private val session = Any()

    override fun onListenerConnected() {
        super.onListenerConnected()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ListenerQueue.connect(session)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && sbn != null) {
            ListenerQueue.post(applicationContext, session, sbn)
        }
    }

    override fun onListenerDisconnected() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ListenerQueue.disconnect(session)
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ListenerQueue.disconnect(session)
        super.onDestroy()
    }
}

@TargetApi(26)
internal object ListenerQueue {
    private const val CAPACITY = 32
    private const val MAX_FIELD_LENGTH = 4096
    private const val MAX_LINES = 4
    private val worker = ThreadPoolExecutor(
        1, 1, 30, TimeUnit.SECONDS, ArrayBlockingQueue(CAPACITY),
        ThreadPoolExecutor.DiscardPolicy(), // Drop overflow, never process on the listener thread.
    ).apply { allowCoreThreadTimeOut(true) }

    @Volatile private var activeSession: Any? = null
    val connected: Boolean get() = activeSession != null

    @Synchronized
    fun connect(session: Any) {
        // A reconnect of the same Service instance must also invalidate in-flight work.
        activeSession = Connection(session)
        worker.queue.clear()
    }

    @Synchronized
    fun disconnect(session: Any) {
        if ((activeSession as? Connection)?.owner !== session) return
        activeSession = null
        worker.queue.clear()
    }

    @Synchronized
    fun post(app: Context, session: Any, sbn: StatusBarNotification) {
        val connection = activeSession as? Connection ?: return
        if (connection.owner !== session) return
        val revision = ProcessStore.ingestionRevision.get()
        worker.execute { process(app, connection, revision, sbn) }
    }

    private fun process(app: Context, connection: Connection, revision: Long, sbn: StatusBarNotification) {
        fun canRead(): Boolean = activeSession === connection &&
            revision == ProcessStore.ingestionRevision.get() && hasAccess(app)

        try {
            // Serialize configuration transitions against ingestion, including lazy extraction.
            synchronized(ProcessStore.configurationLock) {
                val source = sbn.packageName
                // Never enumerate active notifications or ingest our own.
                if (source == app.packageName || !canRead()) return
                val engine = ProcessStore.get(app)
                val config = engine.getConfiguration()
                if (!config.enabled || source in config.excludedSources ||
                    (config.sourceMode == SourceMode.ALLOWLIST && source !in config.allowedSources)
                ) return
                if ((sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return

                // The engine probes again before commit; OS revocation can still race a local write.
                engine.ingest(source, ::canRead) {
                    if (!canRead()) throw SkipNotification()
                    extract(sbn, source)
                }
            }
        } catch (_: Exception) {
            // Malformed extras, revocation and storage failures are dropped without logging content.
        }
    }

    private fun extract(sbn: StatusBarNotification, source: String): NotificationInput {
        val extras = sbn.notification.extras
        val lines = extras?.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
        if (lines != null && lines.size > MAX_LINES) throw SkipNotification()
        return NotificationInput(
            sourcePackage = source,
            title = bounded(extras?.getCharSequence(Notification.EXTRA_TITLE)),
            body = bounded(extras?.getCharSequence(Notification.EXTRA_TEXT)),
            bigText = bounded(extras?.getCharSequence(Notification.EXTRA_BIG_TEXT)),
            additionalText = lines?.mapNotNull(::bounded).orEmpty(),
            notificationKey = sbn.key,
            eventAt = Instant.ofEpochMilli(sbn.postTime),
        )
    }

    private fun bounded(value: CharSequence?): String? {
        if (value == null) return null
        if (value.length > MAX_FIELD_LENGTH) throw SkipNotification()
        return value.toString()
    }

    private class Connection(val owner: Any)
    private class SkipNotification : RuntimeException()
}
