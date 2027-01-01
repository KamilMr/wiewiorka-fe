package finance.notifications

import java.nio.file.Path
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.UUID

/**
 * Stores at most 512 suggestions (including handled entries and their dedup receipts) in a
 * snapshot up to 2 MiB. After pruning expired entries, ingest returns null if the store is
 * still full; it never evicts a pending suggestion or drops an unexpired receipt to admit one.
 */
public class ExpenseEngine(directory: Path, private val clock: Clock = Clock.systemUTC()) {
    private val store = ExpenseStore(directory)
    private val analyzer = ExpenseAnalyzer()

    public fun getConfiguration(): Configuration = synchronized(store.lock) {
        store.readConfig() ?: validatedConfig(Configuration())
    }

    public fun updateConfiguration(value: Configuration) {
        val config = validatedConfig(value)
        synchronized(store.lock) { store.writeConfig(config) }
    }

    public fun resetConfiguration() = updateConfiguration(Configuration())

    public fun ingest(
        sourcePackage: String,
        hasAccess: () -> Boolean,
        notification: () -> NotificationInput,
    ): Suggestion? {
        if (!isSourcePackage(sourcePackage)) return null
        synchronized(store.lock) {
            if (store.readConfig()?.includes(sourcePackage) != true) return null
        }
        if (!hasAccess()) return null
        val config = synchronized(store.lock) {
            val current = store.readConfig()?.takeIf { it.includes(sourcePackage) } ?: return null
            val queue = activeQueue(current, clock.instant()) ?: return null
            if (queue.rows.size >= MAX_STORED_SUGGESTIONS) return null
            current
        }
        // Extraction and analysis do not block config changes, deletion, or other ingestions.
        val input = notification()
        if (input.sourcePackage != sourcePackage || input.groupSummary) return null
        val detection = analyzer.analyzeNotification(input, config) ?: return null
        if (!isStorableDetection(detection)) return null

        return synchronized(store.lock) {
            // Do not use any snapshot taken across host callbacks. The access probe should
            // be quick: it is part of the serialized commit check, not content extraction.
            if (!hasAccess() || store.readConfig() != config) return@synchronized null
            val now = clock.instant()
            val queue = activeQueue(config, now) ?: return@synchronized null
            if (queue.rows.size >= MAX_STORED_SUGGESTIONS) return@synchronized null
            val key = queue.key ?: newReceiptKey()
            val identity = receiptDigest(key, "platform:$sourcePackage", input.notificationKey)
            val reference = receiptDigest(key, "reference", input.transactionReference)
            val suggestion = Suggestion(
                UUID.randomUUID().toString(), detection.amount, detection.currency, detection.merchant,
                detection.transactionDate, now, sourcePackage, detection.transactionType, detection.confidence,
            )
            val row = StoredSuggestion(suggestion, identity, reference, input.transactionAt)
            if (queue.rows.any { it.isDuplicateOf(row, config.dedupWindow) }) return@synchronized null
            store.writeQueue(StoredQueue(key, queue.rows + row))
            suggestion
        }
    }

    public fun getPendingSuggestions(): List<Suggestion> = synchronized(store.lock) {
        val config = store.readConfig() ?: return@synchronized emptyList()
        val queue = activeQueue(config, clock.instant()) ?: return@synchronized emptyList()
        queue.rows.asReversed().asSequence().map { it.suggestion }
            .filter { it.status == SuggestionStatus.PENDING }
            .sortedByDescending { it.detectedAt }.toList()
    }

    public fun acknowledgeSuggestion(id: String): Boolean = setStatus(id, SuggestionStatus.ACKNOWLEDGED)
    public fun dismissSuggestion(id: String): Boolean = setStatus(id, SuggestionStatus.DISMISSED)

    public fun deleteSuggestion(id: String): Boolean = changeQueue { rows ->
        rows.filterNot { it.suggestion.id == id }
    }

    public fun clearSuggestions() {
        synchronized(store.lock) { store.writeQueue(StoredQueue()) }
    }

    private fun setStatus(id: String, status: SuggestionStatus) = changeQueue { rows ->
        rows.map { row ->
            if (row.suggestion.id == id && row.suggestion.status == SuggestionStatus.PENDING) {
                row.copy(suggestion = row.suggestion.copy(status = status))
            } else row
        }
    }

    private fun changeQueue(change: (List<StoredSuggestion>) -> List<StoredSuggestion>): Boolean = synchronized(store.lock) {
        val config = store.readConfig() ?: return@synchronized false
        val queue = activeQueue(config, clock.instant()) ?: return@synchronized false
        val rows = change(queue.rows)
        if (rows == queue.rows) return@synchronized false
        store.writeQueue(queue.withRows(rows))
        true
    }

    private fun activeQueue(config: Configuration, now: Instant): StoredQueue? {
        val queue = store.readQueue() ?: return null
        val retained = queue.rows.filter { Duration.between(it.suggestion.detectedAt, now) < config.retention }
        if (retained.size == queue.rows.size) return queue
        return queue.withRows(retained).also(store::writeQueue)
    }
}

private fun Configuration.includes(source: String): Boolean = enabled && source !in excludedSources && (sourceMode == SourceMode.ALL_EXCEPT_EXCLUDED || source in allowedSources)

private fun isStorableDetection(detection: Detection): Boolean = isStoredAmount(detection.amount) &&
    isCurrencyCode(detection.currency) && isStoredMerchant(detection.merchant) && detection.confidence in 0.0..1.0

private fun StoredSuggestion.isDuplicateOf(next: StoredSuggestion, window: Duration): Boolean {
    val age = Duration.between(suggestion.detectedAt, next.suggestion.detectedAt)
    if (window.isZero || age.isNegative || age >= window) return false

    val sameSemantics = suggestion.amount.compareTo(next.suggestion.amount) == 0 &&
        suggestion.currency == next.suggestion.currency && suggestion.merchant.equals(next.suggestion.merchant, ignoreCase = true)
    if (suggestion.sourcePackage == next.suggestion.sourcePackage) {
        return sameSemantics && platformIdentity.matches(next.platformIdentity)
    }
    return reference.matches(next.reference) || (sameSemantics && suggestion.merchant != null &&
        explicitTransactionAt != null && explicitTransactionAt == next.explicitTransactionAt)
}

private fun ByteArray?.matches(other: ByteArray?): Boolean = this != null && other != null && contentEquals(other)
