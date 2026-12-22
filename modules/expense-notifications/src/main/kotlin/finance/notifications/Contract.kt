package finance.notifications

import java.math.BigDecimal
import java.time.Duration
import java.time.Instant

public enum class Language { PL, EN }
public enum class TransactionType {
    CARD_PAYMENT, BLIK, ONLINE_PAYMENT, MOBILE_PAYMENT, RECURRING_PAYMENT, PAYMENT,
    OUTGOING_TRANSFER, ATM_WITHDRAWAL,
}
public enum class SuggestionStatus { PENDING, ACKNOWLEDGED, DISMISSED }
public enum class SourceMode { ALLOWLIST, ALL_EXCEPT_EXCLUDED }

public data class NotificationInput(
    val sourcePackage: String,
    val title: String? = null,
    val body: String? = null,
    val bigText: String? = null,
    val additionalText: List<String> = emptyList(),
    val sourceLabel: String? = null,
    val notificationKey: String? = null,
    val eventAt: Instant? = null,
    val transactionAt: Instant? = null,
    val transactionReference: String? = null,
    val groupSummary: Boolean = false,
)

public data class Detection(
    val amount: BigDecimal,
    val currency: String,
    val merchant: String?,
    val transactionDate: Instant?,
    val transactionType: TransactionType,
    val confidence: Double,
)

public data class Suggestion(
    val id: String,
    val amount: BigDecimal,
    val currency: String,
    val merchant: String?,
    val transactionDate: Instant?,
    val detectedAt: Instant,
    val sourcePackage: String,
    val transactionType: TransactionType,
    val confidence: Double,
    val status: SuggestionStatus = SuggestionStatus.PENDING,
)

public data class Configuration(
    val enabled: Boolean = false,
    val sourceMode: SourceMode = SourceMode.ALLOWLIST,
    val allowedSources: Set<String> = emptySet(),
    val excludedSources: Set<String> = emptySet(),
    val minConfidence: Double = .8,
    val transactionTypes: Set<TransactionType> = TransactionType.entries.toSet() -
        setOf(TransactionType.OUTGOING_TRANSFER, TransactionType.ATM_WITHDRAWAL),
    val languages: Set<Language> = Language.entries.toSet(),
    val defaultCurrency: String? = null,
    val dedupWindow: Duration = Duration.ofMinutes(5),
    val retention: Duration = Duration.ofDays(30),
)
