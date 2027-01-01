package finance.notifications

import java.util.Collections
import java.util.Currency

private val packageNamePattern = Regex("[A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z][A-Za-z0-9_]*)*")
private val currencyCodePattern = Regex("[A-Z]{3}")
internal const val MAX_CONFIG_SOURCES = 10_000

internal fun isSourcePackage(value: String): Boolean =
    value.length <= 255 && packageNamePattern.matches(value)

internal fun isCurrencyCode(value: String): Boolean = currencyCodePattern.matches(value) &&
    try {
        Currency.getInstance(value).defaultFractionDigits >= 0
    } catch (_: IllegalArgumentException) {
        false
    }

internal fun validatedConfig(value: Configuration): Configuration {
    val copy = value.copy(
        allowedSources = immutableCopy<String>(value.allowedSources),
        excludedSources = immutableCopy<String>(value.excludedSources),
        languages = immutableCopy<Language>(value.languages),
        transactionTypes = immutableCopy<TransactionType>(value.transactionTypes),
    )
    require(copy.allowedSources.size <= MAX_CONFIG_SOURCES && copy.allowedSources.all(::isSourcePackage))
    require(copy.excludedSources.size <= MAX_CONFIG_SOURCES && copy.excludedSources.all(::isSourcePackage))
    require(copy.minConfidence in 0.0..1.0)
    require(copy.defaultCurrency == null || isCurrencyCode(copy.defaultCurrency))
    require(!copy.dedupWindow.isNegative)
    require(!copy.retention.isNegative && !copy.retention.isZero)
    return copy
}

private inline fun <reified T : Any> immutableCopy(source: Set<*>): Set<T> {
    // Erased Java sets can contain nulls or elements of the wrong type.
    val copy = LinkedHashSet<T>()
    for (entry in source) {
        require(entry is T)
        copy.add(entry)
    }
    return Collections.unmodifiableSet(copy)
}
