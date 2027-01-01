package finance.notifications

import java.util.Locale

internal object MerchantContext {
    private val label = Regex(
        "(?:^|[\\n;|]|\\. +) *(?:merchant|seller|retailer|acceptor|payee|paid to|" +
            "akceptant|sprzedawca|odbiorca(?: zapłaty)?|usługodawca|punkt sprzedaży) *: *([^\\n;|]+)",
        RegexOption.IGNORE_CASE,
    )
    // In prose, prefer a short name-shaped span over copying a free-form phrase.
    private const val nameWord = "[\\p{Lu}][\\p{L}\\p{M}'’&-]*"
    private const val name = "(?:(?:punk(?:t|cie)|sklep(?:ie)?|kiosk(?:u)?|salon(?:ie)?) )?$nameWord(?: (?:$nameWord|&|and|of|i)){0,7}"
    private val nameShape = Regex(name)
    private val receiptTitle = Regex("(?i:receipt): +($name)")
    // Receipt is a document label, not a merchant label. A business-like descriptor is required
    // in the actual title, and only used as a fallback after the transaction was identified.
    private val businessEnding = Regex(
        "\\b(?:shop|store|market|bakery|cafe|café|restaurant|studio|supplies|books|frames|" +
            "pharmacy|services|company|co|inc|llc|ltd|gmbh)\\.?$", RegexOption.IGNORE_CASE,
    )
    private val credential = words(
        "pass[ -]?(?:word|phrase|code|key)s?|pwd|loz|login|username|user name|credential(?:s)?|secret(?:s)?|" +
            "private[ -]key|(?:recovery|seed|backup)[ -](?:phrase|code|word)s?|mnemonic|otp|totp|mfa|2fa|" +
            "access[ -]token|token|api[ -]key|cvv|cvc|pin|hasł\\p{L}*|hasl\\p{L}*|sekret\\p{L}*|" +
            "klucz\\p{L}* (?:prywatn\\p{L}*|dostępu)|dane logowania|fraza odzyskiwania",
    )
    private val location = Regex("\\b(?i:at|w|we|u|na rzecz) +($name)(?=$|[ ,.;!?|\\n])")
    private val beforeAmount = Regex("\\b(?i:charge|purchase|order) +(?i:from) +($name)(?=$|[ ,.;!?|\\n])")
    private val biller = Regex("(?:^|, |\\n)($name) +(?i:billed and collected)\\b")
    private val recipient = Regex(
        "^ *(?:(?i:online|was paid|was sent|został wysłany) +)?(?i:at|by|to|w|we|u|do|na rzecz) +($name)(?=$|[ ,.;!?|\\n])",
    )
    private val trailing = Regex("^ +[-–—•|] +([^\\n;|•]+)")
    private val trailingContext = Regex(
        " +(?i:with your|using (?:your|blik)|as scheduled|for another|from your|in your|was (?:paid|posted|charged)|" +
            "is (?:paid|complete)|has (?:cleared|settled)|just settled|collected|you paid|kwota|saldo|dostępne środki)\\b.*$",
    )
    private val nonName = words(
        "card|credit|debit|blik|wallet|account|payment|purchase|balance|funds|amount|total|cashback|reference|" +
            "code|pin|iban|receipt|pickup|terminal|atm|karta|kartą|rachunek|rachunku|płatność|kwota|saldo|" +
            "kod|transakcja|bankomat|bankomacie|zamówienie|potwierdzenie|środki|polish|today|tomorrow",
    )
    private val nameCharacters = Regex("[\\p{L}\\p{M}][\\p{L}\\p{M} '&’.,-]*")

    fun extract(text: String, money: NotificationMoney.Claim, title: String?): String? {
        // Do not let a weaker extraction path recover a fragment of credential-bearing text.
        if (credential.containsMatchIn(text)) return null
        fun unique(values: Sequence<String>, explicitLabel: Boolean = false): List<String> = values
            .mapNotNull { safeName(it, explicitLabel) }.distinctBy { it.lowercase(Locale.ROOT) }.take(2).toList()
        val labelled = unique(label.findAll(text).map { it.groupValues[1] }, explicitLabel = true)
        if (labelled.isNotEmpty()) return labelled.singleOrNull()
        val tail = text.substring(money.span.last + 1)
        val nearby = unique(sequenceOf(recipient.find(tail), trailing.find(tail)).filterNotNull().map { it.groupValues[1] })
        if (nearby.isNotEmpty()) return nearby.singleOrNull()
        val contextual = unique(sequenceOf(location, beforeAmount, biller).flatMap { pattern ->
            pattern.findAll(text).map { it.groupValues[1] }
        })
        if (contextual.isNotEmpty()) return contextual.singleOrNull()
        val heading = title?.trim()?.trimEnd('.') ?: return null
        val receiptName = receiptTitle.matchEntire(heading)?.groupValues?.get(1) ?: return null
        return safeName(receiptName)?.takeIf { ' ' in it && businessEnding.containsMatchIn(it) }
    }

    private fun safeName(raw: String, explicitLabel: Boolean = false): String? {
        var name = raw.replace(trailingContext, "").trim(' ', '.', ',')
        if (name.startsWith("punkcie ")) name = "punkt " + name.removePrefix("punkcie ")
        if (name.length !in 2..80 || name.count { it == ' ' } > 8 || !nameCharacters.matches(name) ||
            nonName.containsMatchIn(name) || name.none { it.isUpperCase() } ||
            !explicitLabel && !nameShape.matches(name)
        ) return null
        return name
    }
}
