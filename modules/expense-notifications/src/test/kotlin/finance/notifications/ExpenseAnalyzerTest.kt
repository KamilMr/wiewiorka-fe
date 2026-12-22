package finance.notifications

import java.math.BigDecimal
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class ExpenseAnalyzerTest {
    private val analyzer = ExpenseAnalyzer()
    private val configuration = Configuration()
    private val card = NotificationInput(
        sourcePackage = "test.synthetic.bank",
        title = "Card payment",
        body = "Card payment: PLN 12.34 at Acorn Market"
    )

    @Test
    fun analyzesOfflineEvenWhenDisabledAndSourceIsExcluded() {
        val result = requireNotNull(analyzer.analyzeNotification(card, configuration.copy(
            enabled = false,
            sourceMode = SourceMode.ALLOWLIST,
            allowedSources = setOf("test.synthetic.other"),
            excludedSources = setOf(card.sourcePackage)
        )))
        assertMoney("12.34", "PLN", result)
        assertEquals("Acorn Market", result.merchant)
        assertEquals(TransactionType.CARD_PAYMENT, result.transactionType)
        assertTrue(result.confidence in configuration.minConfidence..1.0)
    }

    @Test
    fun restrictsLanguageInBothDirections() {
        val polish = card.copy(title = "Płatność kartą", body = "Płatność kartą: 12,34 PLN w Acorn Market")
        val polishOnly = configuration.copy(languages = setOf(Language.PL))
        val englishOnly = configuration.copy(languages = setOf(Language.EN))
        assertNotNull(analyzer.analyzeNotification(polish, polishOnly))
        assertNotNull(analyzer.analyzeNotification(card, englishOnly))
        assertNull(analyzer.analyzeNotification(polish, englishOnly))
        assertNull(analyzer.analyzeNotification(card, polishOnly))
        assertNull(analyzer.analyzeNotification(card, configuration.copy(languages = emptySet())))
    }

    @Test
    fun filtersTransactionTypesAndRequiresOptInForTransfersAndAtm() {
        val transfer = card.copy(title = "Outgoing transfer", body = "Outgoing transfer: PLN 12.34 to Acorn Market")
        val atm = card.copy(title = "ATM withdrawal", body = "ATM withdrawal: PLN 12.34")
        assertNull(analyzer.analyzeNotification(transfer))
        assertNull(analyzer.analyzeNotification(atm))
        assertNull(analyzer.analyzeNotification(card, configuration.copy(transactionTypes = emptySet())))
        val optIn = configuration.copy(transactionTypes = setOf(TransactionType.OUTGOING_TRANSFER, TransactionType.ATM_WITHDRAWAL))
        assertNull(analyzer.analyzeNotification(card, optIn))
        assertEquals(TransactionType.OUTGOING_TRANSFER, analyzer.analyzeNotification(transfer, optIn)?.transactionType)
        assertEquals(TransactionType.ATM_WITHDRAWAL, analyzer.analyzeNotification(atm, optIn)?.transactionType)
    }

    @Test
    fun minimumConfidenceIsInclusiveAndRejectsScoresBelowIt() {
        val result = requireNotNull(analyzer.analyzeNotification(card, configuration.copy(minConfidence = 0.0)))
        val score = result.confidence
        assertTrue(score in 0.0..1.0)
        assertEquals(result, analyzer.analyzeNotification(card, configuration.copy(minConfidence = score)))
        // A perfect score has no higher valid threshold; the currency fallback is less certain.
        val fallback = card.copy(body = "Card payment: 12.34 at Acorn Market")
        val withCurrency = configuration.copy(defaultCurrency = "PLN", minConfidence = 0.0)
        val fallbackScore = requireNotNull(analyzer.analyzeNotification(fallback, withCurrency)).confidence
        assertTrue(fallbackScore >= 0.0 && fallbackScore < 1.0)
        assertNull(analyzer.analyzeNotification(fallback, withCurrency.copy(minConfidence = Math.nextUp(fallbackScore))))
    }

    @Test
    fun defaultCurrencyIsOptInAndDoesNotOverrideExplicitCurrency() {
        val withoutCurrency = card.copy(body = "Card payment: 12.34 at Acorn Market")
        assertNull(analyzer.analyzeNotification(withoutCurrency))
        val withFallback = configuration.copy(defaultCurrency = "EUR", minConfidence = 0.0)
        assertMoney("12.34", "EUR", requireNotNull(analyzer.analyzeNotification(withoutCurrency, withFallback)))
        assertMoney("12.34", "PLN", requireNotNull(analyzer.analyzeNotification(card, withFallback)))
    }

    @Test
    fun explicitDebitSignIsNotPartOfExpenseMagnitude() {
        val debit = card.copy(body = "Card payment: -12.34 PLN at Acorn Market")
        assertMoney("12.34", "PLN", requireNotNull(analyzer.analyzeNotification(debit)))
    }

    @Test
    fun readsExpandedAndAdditionalTextWithoutConfusingEventAndTransactionTimes() {
        val event = Instant.parse("2025-01-02T03:04:05Z")
        val transaction = event.minusSeconds(30)
        val expanded = card.copy(body = null, bigText = card.body, eventAt = event)
        val additional = expanded.copy(bigText = null, additionalText = listOf(requireNotNull(card.body)), transactionAt = transaction)
        val expandedResult = requireNotNull(analyzer.analyzeNotification(expanded))
        val additionalResult = requireNotNull(analyzer.analyzeNotification(additional))
        assertNull(expandedResult.transactionDate)
        assertEquals(transaction, additionalResult.transactionDate)
        assertMoney("12.34", "PLN", expandedResult)
        assertMoney("12.34", "PLN", additionalResult)
    }

    @Test
    fun ignoresNonExpensesEvenWhenTheyContainMoney() {
        listOf(
            "Refund: PLN 12.34 from Acorn Market",
            "Incoming transfer: PLN 12.34 from Acorn Market",
            "Card payment declined: PLN 12.34 at Acorn Market",
            "Approve card payment of PLN 12.34 with code 000123",
            "Available balance: PLN 12.34",
            "Save PLN 12.34 at Acorn Market today"
        ).forEach { text ->
            assertNull(text, analyzer.analyzeNotification(card.copy(title = null, body = text)))
        }
        assertNull(analyzer.analyzeNotification(NotificationInput(sourcePackage = card.sourcePackage)))
    }

    @Test
    fun rejectsMalformedAmountsAndDoesNotScanUnboundedText() {
        listOf("0.00", "NaN", "1e9", "12.3.4").forEach { amount ->
            assertNull(amount, analyzer.analyzeNotification(card.copy(body = "Card payment: PLN $amount at Acorn Market")))
        }
        val oversized = "unrelated text ".repeat(100_000) + requireNotNull(card.body)
        assertNull(analyzer.analyzeNotification(card.copy(title = null, body = oversized)))
    }

    private fun assertMoney(amount: String, currency: String, result: Detection) {
        assertEquals(0, BigDecimal(amount).compareTo(result.amount))
        assertEquals(currency, result.currency)
    }
}
