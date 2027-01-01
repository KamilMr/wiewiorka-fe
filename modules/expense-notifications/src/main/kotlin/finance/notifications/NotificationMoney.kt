package finance.notifications

import java.math.BigDecimal
import java.util.Currency
import java.util.Locale

internal object NotificationMoney {
    data class Claim(val amount: BigDecimal, val currency: String, val span: IntRange, val debit: Boolean, val explicitCurrency: Boolean)

    private val currencies = Currency.getAvailableCurrencies().associateBy { it.currencyCode } - setOf("XXX", "XTS")
    private val currencyToken = Regex(
        "(?<![\\p{L}])(?:US|CA?|AU?|NZ|HK|SG?|NT|MX|R)\\$|" +
            "(?<![\\p{L}])(?i:US dollars?|euros?|zł(?:oty|ote|otych)?|[A-Z]{3})(?![\\p{L}])|[$€£¥￥¤]",
    )
    // Read a whole numeric token, including invalid grouping, so malformed values can't match as fragments.
    private val number = Regex("(?<![0-9])[-+]?[ ]*[0-9]++(?:[.,]++[0-9]++|[ ]++[0-9]++)*+")
    private val secondary = words(
        "(?:available|new|remaining|wallet|current|gift)? ?balance|available funds|cashback|reward(?:s| points)?|" +
            "points (?:are )?worth|earned|(?:service|transaction|conversion|foreign exchange) fee|fees?|commission|" +
            "(?:converted|equivalent|billing|account currency) (?:amount|total|value)|(?:conversion|equivalent)(?: in| to)?|" +
            "(?:future|remaining|unpaid|outstanding) total|(?:order|contract|plan|installment plan) total|" +
            "(?:amount|total|balance|payment) due|due (?:next|on)|kwota do zapłaty|" +
            "saldo|stan konta|(?:dostępne|pozostałe) środki|przeliczenie|równowartość|prowizja|" +
            "punkty mają wartość|limit\\p{L}*|(?:suma|wartość) (?:koszyka|planu|zamówienia)|" +
            "(?:szacowana|zwykła|regularna) cena|pozostało do spłaty"
    )
    private val amountContext = Regex(
        "(?:\\b(?:amount(?: paid| charged| spent)?|(?:total|payment|purchase) (?:paid|charged|amount)|" +
            "total|charged|paid|spent|(?:card|blik|online|mobile) (?:payment|purchase)|" +
            "kwot[ęaą]|zapłacono|pobrano|wydano|płatność kartą|płatność blik)" +
            "(?:\\s+(?:of|was|to|is|to the amount of))?[ \\t:—–(-]*)$", RegexOption.IGNORE_CASE,
    )
    private val breakBefore = Regex("[;!\\n]|(?<!\\b(?i:approx|ok))[.](?![0-9])")
    private val rangeSeparator = Regex("[ \\t]*(?:[-–—‒‑−~]|(?:to|do|or|lub|albo)\\b)[ \\t]*", RegexOption.IGNORE_CASE)
    private val between = Regex("\\b(?:between|(?:po)?między)[ \\t]*$", RegexOption.IGNORE_CASE)
    private val betweenSeparator = Regex("[ \\t]+(?:and|a)[ \\t]+", RegexOption.IGNORE_CASE)
    private val rangeNumber = Regex("[-+]?[ \\t]*[0-9]")
    private val purchaseSlot = Regex(
        "\\b(?:(?:original )?purchase(?: (?:amount|total))?|kwota zakupu)[ \\t:]*$", RegexOption.IGNORE_CASE,
    )
    private val paidSlot = Regex(
        "\\b(?:(?:amount |total )?(?:paid|charged)|zapłacono|pobrano)(?: (?:of|kartą))?[ \\t:]*$",
        RegexOption.IGNORE_CASE,
    )
    private val billingSlot = Regex(
        "\\b(?:billed to (?:the |your )?card|(?:card|account) billing amount|obciążenie rachunku)[ \\t:]*$",
        RegexOption.IGNORE_CASE,
    )
    private val approximation = Regex("\\b(?:approx(?:imately)?\\.?|około|ok\\.)[ \\t:]*$", RegexOption.IGNORE_CASE)
    private val includes = Regex("\\b(?:includ(?:es|ing)(?: an?)?|w tym)[ \\t]*$", RegexOption.IGNORE_CASE)
    private val includedFee = Regex("^[ \\t]+(?:[\\p{L}-]+ ){0,2}(?:fees?|commission|prowizj[aię])\\b", RegexOption.IGNORE_CASE)
    private val malformedTail = Regex("^(?:[.,]+[0-9,.]|[eE][+-]?[0-9]|[0-9]|[%])")
    private val secondaryTail = Regex(
        "^ *(?:in |of |as (?:a )?)?(?:cashback|(?:in |of )?fees?|commission|prowizji|cash back|(?:converted|equivalent)\\b)",
        RegexOption.IGNORE_CASE,
    )
    private val ambiguousUnit = Regex("^ *(?:dollars?|pounds?|yen|yuan|kron[aoer]+|koron\\p{L}*|cent\\p{L}*|bucks)\\b", RegexOption.IGNORE_CASE)
    // A few ISO codes double as ordinary words, including in Polish. Require a clear
    // amount slot for them rather than interpreting every adjacent number as money.
    private val wordLikeCodes = setOf("ALL", "BAM", "BOB", "COP", "CUP", "GEL", "MAD", "PEN", "RUB", "SIT", "TOP", "TRY")
    private val amountEnd = Regex("(?:$|[;.,!?)|•\\n]|[-—–] +|(?:at|by|to|w|we|u|do) +)", RegexOption.IGNORE_CASE)
    private val maximum = BigDecimal("999999999.99")

    fun parse(text: String, defaultCurrency: String?): Claim? {
        val units = currencyToken.findAll(text).filter { token ->
            currencyCode(token.value) in currencies || token.value.length == 1
        }.toList()
        val unitsByStart = units.associateBy { it.range.first }
        val unitsByEnd = units.associateBy { it.range.last + 1 }
        val boundaries = breakBefore.findAll(text).iterator()
        var nextBoundary = boundaries.nextOrNull()
        var clauseStart = 0

        fun leftOf(index: Int): Int {
            var pos = index
            while (pos > 0 && text[pos - 1] in " \t") pos--
            return pos
        }
        fun rightOf(index: Int): Int {
            var pos = index
            while (pos < text.length && text[pos] in " \t") pos++
            return pos
        }
        val explicit = mutableListOf<Claim>()
        val fallback = mutableListOf<Claim>()
        var previousExplicitEnd = 0
        var previousNumberEnd = 0
        val malformed = malformedTail.toPattern().matcher(text)
        val incidentalTail = secondaryTail.toPattern().matcher(text)
        val ambiguous = ambiguousUnit.toPattern().matcher(text)
        val amountBoundary = amountEnd.toPattern().matcher(text)
        fun endsAmount(index: Int) = amountBoundary.region(rightOf(index), text.length).lookingAt()
        fun isOrdinaryWord(token: MatchResult): Boolean = currencyCode(token.value) in wordLikeCodes

        val rangeEnds = mutableSetOf<Int>()
        val rangeJoin = rangeSeparator.toPattern().matcher(text)
        val betweenJoin = betweenSeparator.toPattern().matcher(text)
        val endpoint = rangeNumber.toPattern().matcher(text)
        val feeTail = includedFee.toPattern().matcher(text)
        fun markRangeEnd(after: Int, paired: Boolean): Boolean {
            val right = when {
                rangeJoin.region(after, text.length).lookingAt() -> rangeJoin.end()
                paired && betweenJoin.region(after, text.length).lookingAt() -> betweenJoin.end()
                else -> return false
            }
            val unit = unitsByStart[right]?.takeUnless(::isOrdinaryWord)
            val start = unit?.let { rightOf(it.range.last + 1) } ?: right
            if (!endpoint.region(start, text.length).lookingAt()) return false
            rangeEnds += endpoint.end() - 1 // Index of the first digit, not the debit sign.
            return true
        }
        val billedCurrencies = mutableListOf<String>()
        var hasRelatedEstimateOrFee = false
        var hasPurchaseSlot = false
        var hasPaidSlot = false

        for (match in number.findAll(text)) {
            val leading = match.value.indexOfFirst { it != ' ' }
            val start = match.range.first + leading
            val end = match.range.last + 1
            val raw = text.substring(start, end).trimEnd()
            val digits = raw.trimStart('+', '-', ' ')
            val endsRange = end - digits.length in rangeEnds
            val prefix = unitsByEnd[leftOf(start)]?.takeIf { token ->
                token.range.first >= previousExplicitEnd && (!isOrdinaryWord(token) ||
                    endsAmount(end) && (amountContext.containsMatchIn(text.substring(previousExplicitEnd, token.range.first)) ||
                        token.value in wordLikeCodes && text.getOrNull(leftOf(token.range.first) - 1) in setOf(null, '\n')))
            }
            val prefixCode = prefix?.takeIf { it.value.length == 1 }?.let { unitsByEnd[leftOf(it.range.first)] }
                ?.takeIf { it.range.first >= previousExplicitEnd && it.value.length > 1 && !isOrdinaryWord(it) }
            val suffix = unitsByStart[rightOf(end)]
                ?.takeIf { !isOrdinaryWord(it) || endsAmount(it.range.last + 1) }
                // If a prefix is already present, don't consume another candidate's prefix in a list.
                ?.takeUnless { prefix != null && text.getOrNull(rightOf(it.range.last + 1))?.isDigit() == true }
            var from = prefixCode?.range?.first ?: prefix?.range?.first ?: start
            val until = suffix?.range?.last?.plus(1) ?: end
            val signBeforeUnit = prefix != null && from > 0 && text[from - 1] in "+-"
            if (signBeforeUnit) from--
            val debit = raw.startsWith('-') || signBeforeUnit && text[from] == '-'
            val credit = raw.startsWith('+') || signBeforeUnit && text[from] == '+'
            // A dot inside a grouped amount is not a clause break.
            while (nextBoundary?.range?.last?.let { it < from } == true) {
                clauseStart = requireNotNull(nextBoundary).range.last + 1
                nextBoundary = boundaries.nextOrNull()
            }
            val localStart = maxOf(clauseStart, previousExplicitEnd, previousNumberEnd).coerceAtMost(from)
            previousNumberEnd = end
            val local = text.substring(localStart, from)
            val hasCurrency = prefix != null || suffix != null
            if (hasCurrency) previousExplicitEnd = until
            val paired = between.containsMatchIn(local)
            val rangeAtNumber = markRangeEnd(end, paired)
            val rangeAtUnit = suffix != null && markRangeEnd(until, paired)
            val range = rangeAtNumber || rangeAtUnit || endsRange
            if (billingSlot.containsMatchIn(local)) {
                // A separate billed debit could be another charge. Only treat it as FX
                // when there is a labeled, explicitly denominated purchase in another currency.
                if (!hasCurrency || range || credit || malformed.region(end, text.length).lookingAt()) return null
                val currency = resolve(listOfNotNull(prefixCode?.value, prefix?.value, suffix?.value), null) ?: return null
                if (decimal(digits, currency) == null) return null
                billedCurrencies += currency
                continue
            }
            if (approximation.containsMatchIn(local) ||
                includes.containsMatchIn(local) && feeTail.region(until, text.length).lookingAt()
            ) {
                hasRelatedEstimateOrFee = true
                continue
            }
            if (secondary.containsMatchIn(local) || incidentalTail.region(until, text.length).lookingAt()) continue

            val fallbackContext = !hasCurrency && amountContext.containsMatchIn(local)
            if (!hasCurrency && !fallbackContext) continue
            if (range) return null
            // IDs, timestamps, arithmetic, and attached letters aren't amount context.
            val before = text.getOrNull(from - 1)
            if (prefix?.value == "$" && prefixCode == null && before?.isLetter() == true) return null
            if (before != null && (before in "+-" || prefix == null && (before in ".,/@" || before.isLetterOrDigit()))) {
                if (hasCurrency) return null else continue
            }
            if (credit || malformed.region(end, text.length).lookingAt() ||
                suffix?.range?.first != end && text.getOrNull(end)?.isLetterOrDigit() == true ||
                !hasCurrency && ambiguous.region(until, text.length).lookingAt()
            ) return null
            val currency = resolve(listOfNotNull(prefixCode?.value, prefix?.value, suffix?.value), defaultCurrency)
                ?: if (hasCurrency) return null else continue
            val value = decimal(digits, currency) ?: return null
            val claim = Claim(value, currency, from until until, debit, hasCurrency)
            if (hasCurrency) {
                explicit += claim
                if (purchaseSlot.containsMatchIn(local)) hasPurchaseSlot = true
                if (paidSlot.containsMatchIn(local)) hasPaidSlot = true
            } else fallback += claim
        }
        val primary = explicit.ifEmpty { fallback }
        val first = primary.firstOrNull() ?: return null
        if (hasRelatedEstimateOrFee && !hasPurchaseSlot && !hasPaidSlot) return null
        if (billedCurrencies.isNotEmpty() &&
            (!hasPurchaseSlot || billedCurrencies.size > 1 || first.currency in billedCurrencies)
        ) return null
        if (explicit.isNotEmpty() && fallback.any { it.amount.compareTo(first.amount) != 0 }) return null
        if (primary.any { it.currency != first.currency || it.amount.compareTo(first.amount) != 0 }) return null
        // The same claim can be repeated across compact/expanded fields, not twice in one clause.
        if (primary.zipWithNext().any { (a, b) -> '\n' !in text.substring(a.span.last + 1, b.span.first) }) return null
        return first
    }

    private fun <T> Iterator<T>.nextOrNull(): T? = if (hasNext()) next() else null

    private fun currencyCode(unit: String): String? = when (unit.lowercase()) {
        "zł", "złoty", "złote", "złotych" -> "PLN"
        "€", "euro", "euros" -> "EUR"
        "£" -> "GBP"
        "us dollar", "us dollars", "us$" -> "USD"
        "c$", "ca$" -> "CAD"
        "a$", "au$" -> "AUD"
        "nz$" -> "NZD"
        "hk$" -> "HKD"
        "s$", "sg$" -> "SGD"
        "nt$" -> "TWD"
        "mx$" -> "MXN"
        "r$" -> "BRL"
        "$", "¥", "￥", "¤" -> null
        else -> unit.uppercase(Locale.ROOT)
    }

    private fun resolve(units: List<String>, defaultCurrency: String?): String? {
        if (units.isEmpty()) return defaultCurrency?.takeIf { it in currencies }
        val codes = units.mapNotNull(::currencyCode).distinct()
        if (codes.size > 1 || "¤" in units) return null
        val explicit = codes.singleOrNull()
        if (units.any { it == "¥" || it == "￥" } && explicit !in setOf("JPY", "CNY")) return null
        return explicit ?: "USD".takeIf { "$" in units }
    }

    private val digitsOnly = Regex("[0-9]+")
    private fun decimal(raw: String, currency: String): BigDecimal? {
        if (raw.length > 24) return null
        val last = raw.indexOfLast { it == '.' || it == ',' }
        val tail = raw.substring(last + 1)
        val scale = currencies.getValue(currency).defaultFractionDigits.coerceIn(0, 3)
        val decimal = last >= 0 && tail.length in 1..scale && digitsOnly.matches(tail)
        val integer = if (decimal) raw.substring(0, last) else raw
        val separators = integer.filterNot { it in '0'..'9' }.toSet()
        if (separators.size > 1 || decimal && raw[last] in separators) return null
        val groups = separators.singleOrNull()?.let { integer.split(it) } ?: listOf(integer)
        if (groups.any { !digitsOnly.matches(it) } || groups.size > 1 &&
            (groups.first().length !in 1..3 || groups.first().startsWith('0') || groups.drop(1).any { it.length != 3 })
        ) return null
        val plain = groups.joinToString("") + if (decimal) ".$tail" else ""
        return plain.toBigDecimalOrNull()?.takeIf { it.signum() > 0 && it <= maximum }
    }
}
