package finance.notifications.android

import android.annotation.TargetApi
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import finance.notifications.Configuration
import finance.notifications.ExpenseEngine
import finance.notifications.Suggestion
import java.util.concurrent.atomic.AtomicLong

public data class NotificationStatus(
    val supported: Boolean,
    val enabled: Boolean,
    val hasNotificationAccess: Boolean,
    val connected: Boolean,
)

/** App-process entry point. Call the store methods off the UI thread, on API 26+. */
public class ExpenseNotifications(context: Context) {
    private val app = context.applicationContext

    public fun getStatus(): NotificationStatus {
        if (!isSupported()) return NotificationStatus(false, false, false, false)
        val access = hasAccess(app)
        return NotificationStatus(true, getConfiguration().enabled, access, access && ListenerQueue.connected)
    }

    @TargetApi(26)
    public fun getConfiguration(): Configuration = store().getConfiguration()

    @TargetApi(26)
    public fun updateConfiguration(value: Configuration) {
        updateConfiguration { value }
    }

    /** Changes a subset of settings without losing native-only configuration fields. */
    @TargetApi(26)
    public fun updateConfiguration(transform: (Configuration) -> Configuration) {
        val engine = store()
        synchronized(ProcessStore.configurationLock) {
            engine.updateConfiguration(transform(engine.getConfiguration()))
            // Posts queued under an earlier policy must not be revisited under this one.
            ProcessStore.ingestionRevision.incrementAndGet()
        }
    }

    @TargetApi(26)
    public fun getPendingSuggestions(): List<Suggestion> = store().getPendingSuggestions()

    @TargetApi(26)
    public fun acknowledgeSuggestion(id: String): Boolean = store().acknowledgeSuggestion(id)

    @TargetApi(26)
    public fun dismissSuggestion(id: String): Boolean = store().dismissSuggestion(id)

    @TargetApi(26)
    public fun deleteSuggestion(id: String): Boolean = store().deleteSuggestion(id)

    @TargetApi(26)
    public fun clearSuggestions() {
        synchronized(ProcessStore.configurationLock) {
            try {
                store().clearSuggestions()
            } finally {
                // Invalidate posts queued before or during the clear, before workers can resume.
                ProcessStore.ingestionRevision.incrementAndGet()
            }
        }
    }

    /** Call off the UI thread after prominent disclosure and affirmative opt-in. */
    public fun openNotificationAccessSettings(): Boolean {
        if (!isSupported() || !getConfiguration().enabled) return false
        return try {
            app.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: android.content.ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    @TargetApi(26)
    private fun store(): ExpenseEngine {
        check(isSupported()) { "Expense notifications require Android API 26 or newer" }
        return ProcessStore.get(app)
    }

    public companion object {
        public fun isSupported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
    }
}

@TargetApi(26)
internal object ProcessStore {
    val configurationLock = Any()
    val ingestionRevision = AtomicLong()
    private var engine: ExpenseEngine? = null

    @Synchronized
    fun get(app: Context): ExpenseEngine = engine ?: ExpenseEngine(
        app.noBackupFilesDir.resolve("expense-notifications").toPath(),
    ).also { engine = it }
}

internal fun hasAccess(app: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    val component = ComponentName(app, ExpenseNotificationListenerService::class.java)
    return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            app.getSystemService(NotificationManager::class.java)
                ?.isNotificationListenerAccessGranted(component) == true
        } else {
            // API 26 has no public per-component query. Match the entire component, not just its package.
            Settings.Secure.getString(app.contentResolver, "enabled_notification_listeners")
                ?.split(':')?.any { ComponentName.unflattenFromString(it) == component } == true
        }
    } catch (_: RuntimeException) {
        false
    }
}
