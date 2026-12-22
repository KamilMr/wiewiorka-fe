package finance.notifications

import java.math.BigDecimal
import java.util.Locale
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

@RunWith(Parameterized::class)
class NotificationCorpusTest(private val row: Row) {
    data class Row(
        val location: String,
        val id: String,
        val source: String,
        val language: Language,
        val title: String?,
        val body: String?,
        val type: TransactionType?,
        val amount: BigDecimal?,
        val currency: String?,
        val merchant: String?,
        val reason: String?
    ) {
        override fun toString() = "$location $language/$id"
    }

    @Test
    fun matchesExpectedDetection() {
        val result = ExpenseAnalyzer().analyzeNotification(
            NotificationInput(sourcePackage = row.source, title = row.title, body = row.body),
            Configuration(languages = setOf(Language.PL, Language.EN))
        )
        val context = "$row: ${row.reason.orEmpty()}"
        if (row.type == null) {
            assertNull(context, result)
            return
        }
        assertNotNull("$context: expected a detection", result)
        val detection = result!!
        assertEquals(context, row.type, detection.transactionType)
        assertEquals("$context: amount expected ${row.amount}, got ${detection.amount}",
            0, requireNotNull(row.amount).compareTo(detection.amount))
        assertEquals(context, row.currency, detection.currency)
        assertEquals(context, row.merchant, detection.merchant)
    }

    companion object {
        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun cases(): Collection<Array<Any>> = listOf("pl.tsv", "en.tsv").flatMap { name ->
            val resource = requireNotNull(NotificationCorpusTest::class.java.getResourceAsStream("/$name")) {
                "Missing UTF-8 test resource /$name"
            }
            resource.bufferedReader(Charsets.UTF_8).useLines { lines ->
                lines.mapIndexedNotNull { index, line ->
                    if (line.isBlank()) return@mapIndexedNotNull null
                    val location = "$name:${index + 1}"
                    val fields = line.split('\t')
                    require(fields.size == 10) { "$location: expected 10 TSV columns, got ${fields.size}" }
                    fun value(column: Int) = fields[column].takeUnless { it == "~" }?.replace("\\n", "\n")
                    val row = try {
                        Row(
                            location, fields[0], fields[1], Language.valueOf(fields[2].uppercase(Locale.ROOT)),
                            value(3), value(4), value(5)?.takeUnless { it == "NONE" }?.let { TransactionType.valueOf(it) },
                            value(6)?.let { BigDecimal(it) }, value(7), value(8), value(9)
                        )
                    } catch (error: IllegalArgumentException) {
                        throw IllegalArgumentException("$location: invalid corpus row", error)
                    }
                    require(row.id.isNotBlank() && row.source.isNotBlank()) { "$location: missing id or source" }
                    require(row.type == null || (row.amount != null && row.currency != null)) {
                        "$location: a positive row needs an amount and currency"
                    }
                    arrayOf<Any>(row)
                }.toList().also { require(it.isNotEmpty()) { "/$name contains no test rows" } }
            }
        }
    }
}
