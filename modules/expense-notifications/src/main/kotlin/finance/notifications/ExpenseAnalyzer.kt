package finance.notifications

public class ExpenseAnalyzer {
    public fun analyzeNotification(input: NotificationInput, configuration: Configuration = Configuration()): Detection? {
        if (input.groupSummary || configuration.languages.isEmpty() ||
            !configuration.minConfidence.isFinite() || configuration.minConfidence !in 0.0..1.0
        ) return null

        val text = notificationText(input) ?: return null
        if (SpendEvidence.excluded(text)) return null
        val evidence = SpendEvidence.classify(text, configuration.languages) ?: return null
        if (evidence.type !in configuration.transactionTypes) return null
        val money = NotificationMoney.parse(text, configuration.defaultCurrency) ?: return null

        // A signed card alert is weaker evidence than a named purchase or completed debit.
        if (evidence.requiresDebit && !money.debit) return null
        val confidence = when {
            !money.explicitCurrency -> .83
            evidence.requiresDebit -> .86
            evidence.completed -> .97
            else -> .91
        }
        if (confidence < configuration.minConfidence) return null
        return Detection(
            money.amount, money.currency, MerchantContext.extract(text, money, input.title), input.transactionAt,
            evidence.type, confidence,
        )
    }

    private fun notificationText(input: NotificationInput): String? {
        // Bound both the traversal and allocations before normalizing or running patterns.
        if (input.additionalText.size > 16) return null
        val fields = listOfNotNull(input.title, input.body, input.bigText) + input.additionalText
        var remaining = 4096
        val unique = linkedSetOf<String>()
        for (field in fields) {
            if (field.length >= remaining) return null
            remaining -= field.length + 1
            val normalized = field.replace('\u00a0', ' ').replace('\u202f', ' ')
                .replace('\u2007', ' ').replace('\u2212', '-').replace("\r\n", "\n")
                .replace('\r', '\n').trim()
            if (normalized.isNotEmpty()) unique += normalized
        }
        return unique.joinToString("\n").takeIf { it.isNotEmpty() }
    }
}
