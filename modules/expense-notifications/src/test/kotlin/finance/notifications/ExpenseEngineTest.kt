package finance.notifications

import java.nio.file.Files
import java.nio.file.Path
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ExpenseEngineTest {
    @get:Rule val folder = TemporaryFolder()

    private val first = "test.synthetic.bank"
    private val second = "test.synthetic.wallet"
    private val blocked = "test.synthetic.blocked"
    private val start = Instant.parse("2025-03-01T10:00:00Z")
    private val clock = TestClock(start)
    private val active = Configuration(enabled = true, allowedSources = setOf(first, second))
    private val directory: Path get() = folder.root.toPath()
    private fun reopen() = ExpenseEngine(directory, clock)
    private fun engine(configuration: Configuration = active) = reopen().also { it.updateConfiguration(configuration) }

    private fun payment(
        key: String,
        source: String = first,
        amount: String = "12.34",
        merchant: String = "Acorn Market"
    ) = NotificationInput(
        sourcePackage = source,
        title = "Card payment",
        body = "Card payment: PLN $amount at $merchant",
        notificationKey = key,
        eventAt = start
    )

    private fun ExpenseEngine.post(input: NotificationInput): Suggestion? =
        ingest(input.sourcePackage, { true }, { input })

    @Test
    fun defaultsAndDeniedAccessDoNotReadNotificationContent() {
        val engine = reopen()
        assertEquals(Configuration(), engine.getConfiguration())
        assertNull(engine.ingest(first, { true }) { error("read while disabled") })
        engine.updateConfiguration(active)
        assertNull(engine.ingest(first, { false }) { error("read without access") })
        assertNull(engine.ingest(blocked, { true }) { error("read outside allowlist") })
        assertTrue(engine.getPendingSuggestions().isEmpty())
    }

    @Test
    fun revocationDuringExtractionPreventsPersistenceWithoutPoisoningDedup() {
        val engine = engine()
        var access = true
        var extracted = false
        val input = payment("revoke")
        assertNull(engine.ingest(first, { access }) {
            extracted = true
            access = false
            input
        })
        assertTrue("access was initially granted", extracted)
        assertTrue(reopen().getPendingSuggestions().isEmpty())
        assertNotNull(reopen().post(input))
    }

    @Test
    fun exclusionsOverrideAnExplicitAllowlistEntry() {
        val engine = engine(active.copy(excludedSources = setOf(first)))
        assertNull(engine.ingest(first, { true }) { error("read explicitly excluded source") })
        assertNotNull(engine.post(payment("allowed", second)))
    }

    @Test
    fun exclusionModeNeverReadsExcludedContentAndDoesNotRequireAllowlisting() {
        val engine = engine(active.copy(sourceMode = SourceMode.ALL_EXCEPT_EXCLUDED, excludedSources = setOf(blocked)))
        assertNull(engine.ingest(blocked, { true }) { error("read excluded source") })
        val fresh = "test.synthetic.unlisted"
        assertEquals(fresh, engine.post(payment("fresh", fresh))?.sourcePackage)
    }

    @Test
    fun mismatchedSourceAndGroupSummaryAreIgnoredWithoutPoisoningDedup() {
        val engine = engine()
        val input = payment("same-key")
        assertNull(engine.ingest(second, { true }) { input })
        assertNull(engine.post(input.copy(groupSummary = true)))
        assertTrue(engine.getPendingSuggestions().isEmpty())
        val accepted = requireNotNull(engine.post(input))
        assertEquals(first, accepted.sourcePackage)
        assertEquals(listOf(accepted), engine.getPendingSuggestions())
    }

    @Test
    fun persistsConfigurationAndResetRestoresDefaultsAcrossRestart() {
        val custom = active.copy(
            sourceMode = SourceMode.ALL_EXCEPT_EXCLUDED,
            excludedSources = setOf(blocked),
            languages = setOf(Language.PL),
            minConfidence = 0.91,
            transactionTypes = setOf(TransactionType.BLIK, TransactionType.OUTGOING_TRANSFER),
            defaultCurrency = "PLN",
            dedupWindow = Duration.ofSeconds(45),
            retention = Duration.ofDays(7)
        )
        engine(custom)
        assertEquals(custom, reopen().getConfiguration())
        reopen().resetConfiguration()
        val reset = reopen()
        assertEquals(Configuration(), reset.getConfiguration())
        assertNull(reset.ingest(first, { true }) { error("read after reset") })
    }

    @Test
    fun stableIdentityAndSemanticsDedupAcrossRestartButNotBeyondConfiguredWindow() {
        val window = Duration.ofSeconds(45)
        val input = payment("stable")
        val original = requireNotNull(engine(active.copy(dedupWindow = window)).post(input))
        clock.advance(Duration.ofSeconds(10))
        val restarted = reopen()
        assertEquals(listOf(original), restarted.getPendingSuggestions())
        assertNull(restarted.post(input.copy(eventAt = clock.instant(), body = "Card payment: 12.34 PLN at Acorn Market")))
        clock.advance(window.plusSeconds(1))
        val later = requireNotNull(restarted.post(input.copy(eventAt = clock.instant())))
        assertNotEquals(original.id, later.id)
        assertEquals(clock.instant(), later.detectedAt)
    }

    @Test
    fun distinctKeysOrChangedSemanticsAreNotCollapsedWithinSource() {
        val engine = engine()
        val input = payment("one").copy(transactionAt = start)
        val one = requireNotNull(engine.post(input))
        val two = requireNotNull(engine.post(input.copy(notificationKey = "two")))
        val changed = requireNotNull(engine.post(input.copy(body = "Card payment: PLN 14.56 at Acorn Market")))
        assertEquals(setOf(one.id, two.id, changed.id), engine.getPendingSuggestions().map { it.id }.toSet())
        assertEquals(3, engine.getPendingSuggestions().size)
    }

    @Test
    fun missingPlatformIdentityDoesNotDedupIdenticalTextWithinSource() {
        val engine = engine()
        val input = payment("unused").copy(notificationKey = null)
        val firstSuggestion = requireNotNull(engine.post(input))
        val secondSuggestion = requireNotNull(engine.post(input))
        assertNotEquals(firstSuggestion.id, secondSuggestion.id)
    }

    @Test
    fun samePlatformKeyAndEventTimeDoNotIdentifyTransactionsAcrossSources() {
        val engine = engine()
        val bank = requireNotNull(engine.post(payment("shared")))
        val wallet = requireNotNull(engine.post(payment("shared", second)))
        assertNotEquals(bank.id, wallet.id)
    }

    @Test
    fun trustedReferenceCanDedupAcrossSourcesWithoutExplicitTime() {
        val engine = engine()
        val bank = payment("bank-key").copy(transactionReference = "synthetic-trusted-reference")
        val wallet = payment("wallet-key", second).copy(transactionReference = bank.transactionReference)
        assertNotNull(engine.post(bank))
        assertNull(engine.post(wallet))
        assertNotNull(engine.post(wallet.copy(transactionReference = "synthetic-different-reference")))
    }

    @Test
    fun crossSourceTimeMatchRequiresKnownMatchingMerchantAmountAndCurrency() {
        val engine = engine()
        val bank = payment("bank-key").copy(transactionAt = start)
        val wallet = payment("wallet-key", second).copy(transactionAt = start)
        assertNotNull(engine.post(bank))
        assertNull(engine.post(wallet))
        assertNotNull(engine.post(wallet.copy(transactionAt = start.plusSeconds(1))))
        assertNotNull(engine.post(wallet.copy(body = "Card payment: PLN 21.43 at Acorn Market")))
        assertNotNull(engine.post(wallet.copy(body = "Card payment: EUR 12.34 at Acorn Market")))
        assertNotNull(engine.post(wallet.copy(body = "Card payment: PLN 12.34 at Pine Market")))
        val unknownBank = requireNotNull(engine.post(bank.copy(body = "Card payment: PLN 41.23")))
        val unknownWallet = requireNotNull(engine.post(wallet.copy(body = "Card payment: PLN 41.23")))
        assertNull(unknownBank.merchant)
        assertNull(unknownWallet.merchant)
    }

    @Test
    fun crossSourceTimeMatchDoesNotDedupOutsideWindow() {
        val engine = engine(active.copy(dedupWindow = Duration.ofSeconds(10)))
        assertNotNull(engine.post(payment("bank-key").copy(transactionAt = start)))
        clock.advance(Duration.ofSeconds(11))
        assertNotNull(engine.post(payment("wallet-key", second).copy(transactionAt = start, eventAt = clock.instant())))
    }

    @Test
    fun acknowledgeAndDismissHideSuggestionsButKeepDedupUntilDeletedOrCleared() {
        val engine = engine()
        val firstInput = payment("ack")
        val secondInput = payment("dismiss", amount = "23.45")
        val ack = requireNotNull(engine.post(firstInput))
        val dismiss = requireNotNull(engine.post(secondInput))
        assertEquals(SuggestionStatus.PENDING, ack.status)
        assertTrue(engine.acknowledgeSuggestion(ack.id))
        assertTrue(engine.dismissSuggestion(dismiss.id))
        assertTrue(engine.getPendingSuggestions().isEmpty())
        assertFalse(engine.acknowledgeSuggestion("unknown-id"))
        assertFalse(engine.dismissSuggestion("unknown-id"))
        assertFalse(engine.deleteSuggestion("unknown-id"))

        val restarted = reopen()
        assertTrue(restarted.getPendingSuggestions().isEmpty())
        assertNull(restarted.post(firstInput))
        assertNull(restarted.post(secondInput))
        assertTrue(restarted.deleteSuggestion(ack.id))
        assertFalse(restarted.deleteSuggestion(ack.id))
        assertNotNull(restarted.post(firstInput))  // No restart or clock change needed.
        restarted.clearSuggestions()
        assertTrue(restarted.getPendingSuggestions().isEmpty())
        assertTrue(reopen().getPendingSuggestions().isEmpty())
        assertNotNull(reopen().post(firstInput))
        assertNotNull(reopen().post(secondInput))
    }

    @Test
    fun retentionUsesDetectedAtAcrossRestartAndExpiresDedupMetadata() {
        val retention = Duration.ofMinutes(10)
        val engine = engine(active.copy(retention = retention, dedupWindow = Duration.ofHours(1)))
        val stale = payment("stale").copy(transactionAt = start.plus(Duration.ofDays(1)))
        val hidden = payment("hidden", amount = "34.56")
        val fresh = payment("fresh", amount = "23.45").copy(transactionAt = start.minus(Duration.ofDays(1)))
        val expired = requireNotNull(engine.post(stale))
        val acknowledged = requireNotNull(engine.post(hidden))
        assertTrue(engine.acknowledgeSuggestion(acknowledged.id))
        clock.advance(retention.minusSeconds(1))
        val remaining = requireNotNull(engine.post(fresh))
        assertEquals(clock.instant(), remaining.detectedAt)
        assertEquals(fresh.transactionAt, remaining.transactionDate)
        clock.advance(Duration.ofSeconds(2))

        val restarted = reopen()
        assertEquals(listOf(remaining), restarted.getPendingSuggestions())
        assertFalse(restarted.deleteSuggestion(expired.id))
        assertFalse(restarted.deleteSuggestion(acknowledged.id))
        assertNotNull(restarted.post(stale.copy(eventAt = clock.instant())))
        assertNotNull(restarted.post(hidden.copy(eventAt = clock.instant())))
    }

    @Test
    fun concurrentIngestDedupsAtomicallyWithoutLosingDistinctKeys() {
        val engine = engine()
        val inputs = List(4) { payment("shared") } + List(4) { payment("distinct-$it") }
        val pool = Executors.newFixedThreadPool(inputs.size)
        val ready = CountDownLatch(inputs.size)
        val go = CountDownLatch(1)
        try {
            val tasks = inputs.map { input ->
                pool.submit<Suggestion?> {
                    ready.countDown()
                    check(go.await(10, TimeUnit.SECONDS)) { "start barrier timed out" }
                    engine.post(input)
                }
            }
            assertTrue("workers did not reach start barrier", ready.await(10, TimeUnit.SECONDS))
            go.countDown()
            val results = tasks.map { it.get(10, TimeUnit.SECONDS) }
            assertEquals(1, results.take(4).count { it != null })
            assertTrue(results.drop(4).all { it != null })
            val accepted = results.filterNotNull()
            assertEquals(5, accepted.map { it.id }.toSet().size)
            assertEquals(accepted.toSet(), engine.getPendingSuggestions().toSet())
            assertEquals(accepted.toSet(), reopen().getPendingSuggestions().toSet())
        } finally {
            go.countDown()
            pool.shutdownNow()
            pool.awaitTermination(10, TimeUnit.SECONDS)
        }
    }

    @Test
    fun diskNeverContainsRawNotificationTextOrSyntheticSecrets() {
        val accepted = payment("PRIVATE_PLATFORM_KEY_Z7").copy(
            sourceLabel = "PRIVATE_SOURCE_LABEL_Z7",
            bigText = "PRIVATE_EXPANDED_TEXT_Z7",
            additionalText = listOf("PRIVATE_ACCOUNT_MARKER_Z7"),
            transactionReference = "PRIVATE_REFERENCE_Z7"
        )
        val rejected = NotificationInput(first, title = "Sign-in code", body = "Synthetic OTP: 709318624117")
        val forbidden = listOf(
            accepted.title!!, accepted.body!!, accepted.bigText!!, accepted.sourceLabel!!,
            accepted.notificationKey!!, accepted.transactionReference!!, accepted.additionalText.single(),
            rejected.title!!, rejected.body!!, "709318624117"
        )
        val engine = engine()
        val suggestion = requireNotNull(engine.post(accepted))
        assertNull(engine.post(rejected))
        val restarted = reopen()
        assertEquals(listOf(suggestion), restarted.getPendingSuggestions())
        assertDiskOmits(forbidden)
        assertTrue(restarted.dismissSuggestion(suggestion.id))
        assertNull(reopen().post(accepted))
        assertDiskOmits(forbidden)
        restarted.clearSuggestions()
        assertDiskOmits(forbidden)
    }

    private fun assertDiskOmits(forbidden: List<String>) {
        Files.walk(directory).use { paths ->
            paths.filter { Files.isRegularFile(it) }.forEach { path ->
                // A one-byte decoding preserves bytes even in binary stores and unaligned UTF-16 fields.
                val contents = String(Files.readAllBytes(path), Charsets.ISO_8859_1)
                for ((index, marker) in forbidden.withIndex()) {
                    for (encoding in listOf(Charsets.UTF_8, Charsets.UTF_16LE, Charsets.UTF_16BE)) {
                        val encoded = String(marker.toByteArray(encoding), Charsets.ISO_8859_1)
                        assertFalse("raw marker #$index persisted in $path ($encoding)", encoded in contents)
                    }
                }
            }
        }
    }

    private class TestClock private constructor(
        private val now: AtomicReference<Instant>,
        private val zone: ZoneId
    ) : Clock() {
        constructor(start: Instant) : this(AtomicReference(start), ZoneOffset.UTC)
        override fun instant(): Instant = now.get()
        override fun getZone(): ZoneId = zone
        override fun withZone(zone: ZoneId): Clock = TestClock(now, zone)
        fun advance(duration: Duration) { now.updateAndGet { it.plus(duration) } }
    }
}
