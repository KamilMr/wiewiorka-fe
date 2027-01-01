package finance.notifications

internal fun words(pattern: String) = Regex("\\b(?:$pattern)\\b", RegexOption.IGNORE_CASE)

internal object SpendEvidence {
    data class Classification(val type: TransactionType, val completed: Boolean, val requiresDebit: Boolean = false)

    private val veto = words(
        // Transaction state and requests take priority over a title that simply names a payment method.
        "pending|awaiting|still processing|queued|attempt(?:ed|ing)?|declined|failed|interrupted|expired|" +
            "blocked|rejected|cancell?ed|abandoned|paused|reversed|undone|skipped|pre[ -]?authori[sz](?:ation|ed)|" +
            "authori[sz]ed|card hold|temporary hold|no payment|without paying|(?:have|has|was|were|did) not|" +
            "not (?:paid|completed|settled|charged|processed)|not yet|(?:unpaid|unsuccessful)|due tomorrow|" +
            "insufficient funds|limit exceeded|wrong pin|payment reminder|" +
            "will (?:try|renew|be (?:taken|charged|processed|settled|collected))|upcoming (?:payment|charge)|needs confirmation|" +
            "action needed|approve (?:the |your |a )?.{0,55}(?:purchase|payment|transaction)|" +
            "unlock to pay|payment requests?|requests? .{0,30} for your order|verification code|one[ -]time (?:code|password)|security check|" +
            "please (?:pay|confirm|approve)|pay now|payment is due|remember to pay|you owe|can pay|" +
            "before payment|waiting for you|will be (?:debited|paid)|will charge|(?:payment|charge) scheduled (?:for|on)|" +
            "(?:i|we) paid .{0,100}(?:can you|could you|pay me back)|" +
            "estimated total|order estimate|previously paid|shipping update|statement due|across all|weekly recap|" +
            "payment method added|wallet topped up|tap to pay|sign up|(?:save|off) .{0,35}(?:today|next)|" +
            "refund(?:ed|s)?|credited back|chargeback|dispute|incoming|paycheck|payroll|deposit|own accounts?|" +
            "(?:my|your) (?:own |other |savings )accounts?|between (?:my|your|own) accounts?|" +
            "you exchanged|currency conversion complete|group message|message from|replied|" +
            "oczekuj\\p{L}*|czeka na|blokad\\p{L}*|zablokow\\p{L}*|preautoryz\\p{L}*|autoryzowano|" +
            "odrzu\\p{L}*|cofnięto|nieudan\\p{L}*|spróbuj ponownie|próba|próbę|wygasł\\p{L}*|" +
            "wygenerowano kod|anulowa\\p{L}*|nie (?:pobr\\p{L}*|wykon\\p{L}*|zapłac\\p{L}*|rozlicz\\p{L}*|udało się|powiodło się|jest wykonana)|" +
            "brak środków|niewystarczające środki|przekroczono limit|błędny pin|" +
            "pro(?:si|śb\\p{L}*) o|kliknij|rozpoczęt\\p{L}*|przed ukończeniem|zostanie (?:ponowion|rozliczon|pobran|wykonan)\\p{L}*|" +
            "wzrośnie|następna opłata|odnowimy|pobierzemy|(?:kwota|razem|pozostało) do zapłaty|" +
            "zapłać|kup teraz|wypróbuj|tylko dziś|premiujemy|do zdobycia|" +
            "dzięki,? że|oddasz mi|" +
            "zwrot\\p{L}*|zwróc\\p{L}*|zwrócon\\p{L}*|oddaliśmy|reklamac\\p{L}*|przychodząc\\p{L}*|wpłynęło|" +
            "wpłatomaci\\p{L}*|spłata zadłużenia|własn\\p{L}* (?:środk\\p{L}*|rachun\\p{L}*|kont\\p{L}*)|" +
            "(?:między|pomiędzy) (?:Twoimi|moimi|swoimi) (?:rachunkami|kontami)|" +
            "konto oszczędnościowe|wiadomość prywatna|szacunkowy koszt|suma wszystkich|przy doręczeniu|samoucz\\p{L}*"
    )

    private val question = Regex("[?？]")
    private val template = words(
        "(?:sample|example|mock|demo|test) (?:receipt|notification|payment|transaction)|" +
            "przykładow\\p{L}* (?:płatno\\p{L}*|transakcj\\p{L}*|powiadomieni\\p{L}*|potwierdzeni\\p{L}*)",
    )
    private val quotedTemplateContext = words("mock[ -]?ups?|makiet\\p{L}*|(?:for|as an) example|na przykład|dla przykładu")
    private val templateHeading = Regex("(?im)^ *(?:example|sample|przykład)[ \\t]*:")
    private val quotation = Regex("\"[^\"\\n]+\"|[„“][^”\\n]+”|«[^»\\n]+»|‘[^’\\n]+’|(?<!\\p{L})'[^'\\n]+'(?!\\p{L})")
    private val futureDebit = words(
        "(?:will|shall) (?:be|get) (?:charged|debited|billed)|" +
            "(?:zosta(?:nie|ną)|będzie|będą)\\s+(?:automatycznie\\s+)?(?:obciążon|potrącon|ściągnięt)\\p{L}*",
    )
    private val authorization = words("authori[sz]ation|autoryzacj\\p{L}*")
    private val settlement = words("settled|posted|cleared|captured|rozlicz\\p{L}*|zaksięgowano")
    private val offer = words("starting at|as low as|per month|miesięcznie|promocja|special offer|offer ends")
    private val bookkeeping = words("posted|booked|zaksięgowano|rozlicz\\p{L}*")
    private val spendingContext = words(
        "payment|purchase|checkout|card|blik|subscription|install?ment|order|paid|charged|debited|scheduled|" +
            "płatno\\p{L}*|zapła\\p{L}*|kart\\p{L}*|zakup\\p{L}*|zamówien\\p{L}*|opłat\\p{L}*|pobr\\p{L}*|" +
            "abonament\\p{L}*|należno\\p{L}*|subskrypc\\p{L}*|odnowi\\p{L}*",
    )
    // A payment heading alone is not evidence that a different status line refers to a spend.
    fun excluded(text: String): Boolean = question.containsMatchIn(text) || veto.containsMatchIn(text) ||
        template.containsMatchIn(text) ||
        ((quotedTemplateContext.containsMatchIn(text) || templateHeading.containsMatchIn(text)) && quotation.containsMatchIn(text)) ||
        futureDebit.containsMatchIn(text) ||
        authorization.containsMatchIn(text) && !settlement.containsMatchIn(text)

    private data class Lexicon(
        val completed: Regex,
        val plainCard: Regex,
        val card: Regex,
        val signedCard: Regex,
        val blik: Regex,
        val plainBlik: Regex,
        val online: Regex,
        val plainOnline: Regex,
        val mobile: Regex,
        val plainMobile: Regex,
        val recurring: Regex,
        val transfer: Regex,
        val transferComplete: Regex,
        val cash: Regex,
        val cashComplete: Regex,
    )

    private val lexicons = mapOf(
        Language.EN to Lexicon(
            words("paid|spent|bought|debited|deducted|charged|charge recorded|collected|received .{0,55} (?:for your|from you)|" +
                "went through|checked out|billed and collected|settled|cleared|posted|booked|" +
                "payment (?:successful|complete[ d]?|accepted|made|recorded)|purchase (?:complete[ d]?|successful)|" +
                "subscription renewed|receipt for .{0,12}purchase|tender: debit card|" +
                "tapped (?:your |the )?(?:debit |credit )?card for|blik was used to pay"),
            words("card (?:payment|purchase|transaction|charge|checkout|spend)|payment card debit"),
            words("card|cardholder"),
            words("(?:debit |credit )?card (?:activity|alert)|debit card"),
            words("blik"),
            words("blik (?:payment|purchase)"),
            words("online|(?:web|digital) (?:checkout|order)|internet (?:purchase|order|payment)"),
            words("(?:online|internet) (?:payment|purchase)"),
            words("mobile (?:payment|purchase|wallet)|(?:your|a) (?:phone|watch)"),
            words("mobile (?:payment|purchase)"),
            words("recurring|subscription|autopay|renewal|regular membership|monthly (?:payment|installment)|instal+ment"),
            words("transfer|standing order"),
            words("outgoing transfer|transfer (?:sent|complete[ d]?|made|finished|executed)|(?:sent|transferred) .{1,80} to"),
            words("atm|cash machine|cash withdrawal|withdrew cash"),
            words("atm (?:cash )?withdrawal|withdrew|cash withdrawn|withdrawal (?:complete[ d]?|successful)|collected"),
        ),
        Language.PL to Lexicon(
            words("zapłac(?:ono|iłeś|iłaś)|opłac(?:ono|on\\p{L}*|iliśmy|iłeś)|" +
                "rozlicz(?:ono|yliśmy|yła|on\\p{L}*)|zrealizowano|zrealizowan\\p{L}*|sfinalizowano|" +
                "pobr(?:ano|aliśmy|an[ae])|zaksięgowano|wydano|uregulowan\\p{L}*|przyjęto|zapłata przyjęta|" +
                "(?:przyjął|potwierdził) (?:zapłatę|płatność|zakup)|zeszł[ao]|obciążyliśmy|obciążona|" +
                "obciążono (?:twoją )?kartę|kartę obciążono|" +
                "otrzymał\\p{L}*|dopisano zakup|posłużyła do zapłaty|(?:zakup|płatność|zapłata|księgowanie zakupu) .{0,50}zakończon\\p{L}*|" +
                "histori\\p{L}* .{0,30}(?:pojawił się zakup|jest już zapłata)"),
            words("płatnoś\\p{L}* kart(?:ą|owa)|zakup (?:kart\\p{L}*|zbliżeniowy)|operacja na karcie"),
            words("kart(?:a|y|ę|ą|owej|owy)|karcie|kartow\\p{L}*"),
            words("karta|operacja na karcie"),
            words("blik(?:iem|a)?"),
            words("(?:płatność|zakup|zapłata) blik(?:iem)?|blik *[:•|—–-] *(?:płatność|zakup|zapłata)"),
            words("online|internet\\p{L}*|internecie|w sieci|na stronie sprzedawcy|e-sklep\\p{L}*"),
            words("płatnoś\\p{L}* (?:internetow\\p{L}*|online)|zakup online"),
            words("telefon(?:em|ie)|smartfonem|zegarkiem|mobiln\\p{L}*"),
            words("płatnoś\\p{L}* mobiln\\p{L}*|zakup telefonem"),
            words("abonament\\p{L}*|cykliczn\\p{L}*|subskrypc\\p{L}*|prenumerat\\p{L}*|comiesięczn\\p{L}*|" +
                "odnawialn\\p{L}*|odnawian\\p{L}*|plan roczny|kolejny okres|rata|ratę"),
            words("przelew\\p{L}*|przelano|zlecenie stałe"),
            words("przelew (?:wychodzący|wyszedł|wysłany|wykonany|zrealizowany)|(?:wysłano|wykonano|zrealizowano) przelew|przelano"),
            words("bankomat\\p{L}*|wypłata gotówki"),
            words("wypłacono|wypłata .{0,40} zakończona|wypłata z bankomatu|wydano"),
        ),
    )

    fun classify(text: String, languages: Set<Language>): Classification? {
        fun Regex.matchesText() = containsMatchIn(text)
        // Reject an unconfirmed transfer/withdrawal rather than interpreting its card/BLIK wording as a purchase.
        val transfer = lexicons.filterValues { it.transfer.matchesText() }
        val cash = lexicons.filterValues { it.cash.matchesText() }
        if (transfer.isNotEmpty() || cash.isNotEmpty()) {
            if (transfer.isNotEmpty() && cash.isNotEmpty()) return null
            return when {
                transfer.any { (language, lexicon) -> language in languages && lexicon.transferComplete.matchesText() } ->
                    Classification(TransactionType.OUTGOING_TRANSFER, true)
                cash.any { (language, lexicon) -> language in languages && lexicon.cashComplete.matchesText() } ->
                    Classification(TransactionType.ATM_WITHDRAWAL, true)
                else -> null
            }
        }
        val methods = lexicons.filterKeys { it in languages }.values
        val completed = methods.any { it.completed.matchesText() } &&
            (!bookkeeping.matchesText() || spendingContext.matchesText())
        if (!completed && offer.matchesText()) return null
        return when {
            methods.any { it.plainBlik.matchesText() || completed && it.blik.matchesText() } ->
                Classification(TransactionType.BLIK, completed)
            completed && methods.any { it.recurring.matchesText() } -> Classification(TransactionType.RECURRING_PAYMENT, true)
            methods.any { it.plainMobile.matchesText() || completed && it.mobile.matchesText() } ->
                Classification(TransactionType.MOBILE_PAYMENT, completed)
            methods.any { it.plainCard.matchesText() || completed && it.card.matchesText() } ->
                Classification(TransactionType.CARD_PAYMENT, completed)
            methods.any { it.plainOnline.matchesText() || completed && it.online.matchesText() } ->
                Classification(TransactionType.ONLINE_PAYMENT, completed)
            methods.any { it.signedCard.matchesText() } && !completed -> Classification(TransactionType.CARD_PAYMENT, false, true)
            completed -> Classification(TransactionType.PAYMENT, true)
            else -> null
        }
    }
}
