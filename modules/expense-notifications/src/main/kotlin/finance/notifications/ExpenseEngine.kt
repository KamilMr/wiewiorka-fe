package finance.notifications

import java.nio.file.Path
import java.time.Clock

public class ExpenseEngine(directory: Path, clock: Clock = Clock.systemUTC()) {
    public fun getConfiguration(): Configuration = Configuration()
    public fun updateConfiguration(value: Configuration) {}
    public fun resetConfiguration() {}
    public fun ingest(sourcePackage: String, hasAccess: () -> Boolean, notification: () -> NotificationInput): Suggestion? = null
    public fun getPendingSuggestions(): List<Suggestion> = emptyList()
    public fun acknowledgeSuggestion(id: String): Boolean = false
    public fun dismissSuggestion(id: String): Boolean = false
    public fun deleteSuggestion(id: String): Boolean = false
    public fun clearSuggestions() {}
}
