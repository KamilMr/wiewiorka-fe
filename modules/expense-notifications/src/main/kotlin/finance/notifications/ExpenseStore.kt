package finance.notifications

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.math.BigDecimal
import java.nio.channels.Channels
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.nio.file.StandardOpenOption.CREATE_NEW
import java.nio.file.StandardOpenOption.READ
import java.nio.file.StandardOpenOption.WRITE
import java.security.SecureRandom
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.zip.CRC32
import java.util.zip.CheckedInputStream
import java.util.zip.CheckedOutputStream
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

// A row is below 4 KiB given the encoded field limits (including modified UTF-8).
internal const val MAX_STORED_SUGGESTIONS = 512
private const val MAX_QUEUE_BYTES = 2L * 1024 * 1024

internal class ExpenseStore(directory: Path) {
    private val directory = try {
        directory.toRealPath()
    } catch (_: NoSuchFileException) {
        Files.createDirectories(directory).toRealPath()
    }
    private val configFile = this.directory.resolve("configuration.bin")
    private val queueFile = this.directory.resolve("suggestions.bin")

    // Instances reopen the current snapshot for every operation. Canonicalizing the directory
    // also makes relative and symlink aliases share a lock. Stripes bound lock registry size.
    val lock = locks[Math.floorMod(this.directory.hashCode(), locks.size)]

    fun readConfig(): Configuration? = read(configFile, CONFIG_MAGIC, { validatedConfig(Configuration()) }) {
        validatedConfig(Configuration(
            enabled = flag(),
            sourceMode = enumValueOf(readUTF()),
            allowedSources = readSet(MAX_CONFIG_SOURCES) { readUTF() },
            excludedSources = readSet(MAX_CONFIG_SOURCES) { readUTF() },
            minConfidence = readDouble(),
            transactionTypes = readSet(TransactionType.entries.size) { enumValueOf<TransactionType>(readUTF()) },
            languages = readSet(Language.entries.size) { enumValueOf<Language>(readUTF()) },
            defaultCurrency = optional { readUTF() },
            dedupWindow = duration(),
            retention = duration(),
        ))
    }

    fun writeConfig(value: Configuration) = write(configFile, CONFIG_MAGIC) {
        writeBoolean(value.enabled)
        writeUTF(value.sourceMode.name)
        writeSet(value.allowedSources) { writeUTF(it) }
        writeSet(value.excludedSources) { writeUTF(it) }
        writeDouble(value.minConfidence)
        writeSet(value.transactionTypes) { writeUTF(it.name) }
        writeSet(value.languages) { writeUTF(it.name) }
        optional(value.defaultCurrency) { writeUTF(it) }
        duration(value.dedupWindow)
        duration(value.retention)
    }

    fun readQueue(): StoredQueue? = read(queueFile, QUEUE_MAGIC, { StoredQueue() }, MAX_QUEUE_BYTES) {
        val key = optional { fixedBytes() }
        val count = readInt()
        require(count in 0..MAX_STORED_SUGGESTIONS && (count == 0) == (key == null))
        val rows = mutableListOf<StoredSuggestion>()
        val ids = HashSet<String>()
        repeat(count) {
            val row = readSuggestion()
            require(ids.add(row.suggestion.id))
            rows.add(row)
        }
        StoredQueue(key, rows)
    }

    fun writeQueue(value: StoredQueue) = write(queueFile, QUEUE_MAGIC, MAX_QUEUE_BYTES) {
        require(value.rows.size <= MAX_STORED_SUGGESTIONS)
        optional(value.key) { write(it) }
        writeInt(value.rows.size)
        value.rows.forEach { writeSuggestion(it) }
    }

    private fun <T> read(
        path: Path,
        magic: Int,
        missing: () -> T,
        maxBytes: Long = Long.MAX_VALUE,
        decode: DataInputStream.() -> T,
    ): T? = try {
        // A crash before rename may leave an uncommitted snapshot. It is never a fallback.
        Files.deleteIfExists(stagingPath(path))
        val channel = try {
            FileChannel.open(path, READ)
        } catch (_: NoSuchFileException) {
            null
        }
        if (channel == null) missing() else channel.use {
            require(it.size() <= maxBytes)
            val checked = CheckedInputStream(BufferedInputStream(Channels.newInputStream(it)), CRC32())
            DataInputStream(checked).use {
                require(it.readInt() == magic && it.readInt() == VERSION)
                val value = it.decode()
                val checksum = checked.checksum.value.toInt()
                require(it.readInt() == checksum && it.read() == -1)
                value
            }
        }
    } catch (_: IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun write(
        path: Path,
        magic: Int,
        maxBytes: Long = Long.MAX_VALUE,
        encode: DataOutputStream.() -> Unit,
    ) {
        val staging = stagingPath(path)
        Files.deleteIfExists(staging)
        try {
            FileChannel.open(staging, CREATE_NEW, WRITE).use { channel ->
                val checked = CheckedOutputStream(BufferedOutputStream(Channels.newOutputStream(channel)), CRC32())
                DataOutputStream(checked).use { output ->
                    output.writeInt(magic)
                    output.writeInt(VERSION)
                    output.encode()
                    output.writeInt(checked.checksum.value.toInt())
                    output.flush()
                    require(channel.size() <= maxBytes)
                    channel.force(true)
                }
            }
            // No non-atomic fallback: an unsupported filesystem must not publish partial data.
            Files.move(staging, path, ATOMIC_MOVE, REPLACE_EXISTING)
            try {
                FileChannel.open(directory, READ).use { it.force(true) }
            } catch (_: IOException) {
                // Some JVM/filesystem combinations cannot open or sync directories. The
                // synced file and atomic rename still protect against process interruption.
            }
        } finally {
            Files.deleteIfExists(staging)
        }
    }

    private fun stagingPath(path: Path) = path.resolveSibling("${path.fileName}.tmp")

    private companion object {
        const val CONFIG_MAGIC = 0x45584346 // EXCF
        const val QUEUE_MAGIC = 0x45585155 // EXQU
        const val VERSION = 1
        val locks = Array(64) { Any() }
    }
}

internal data class StoredQueue(val key: ByteArray? = null, val rows: List<StoredSuggestion> = emptyList()) {
    fun withRows(rows: List<StoredSuggestion>) = if (rows.isEmpty()) StoredQueue() else copy(rows = rows)
}

internal data class StoredSuggestion(
    val suggestion: Suggestion,
    val platformIdentity: ByteArray?,
    val reference: ByteArray?,
    val explicitTransactionAt: Instant?,
)

private const val DIGEST_BYTES = 32
private val random = SecureRandom()

internal fun newReceiptKey(): ByteArray = ByteArray(DIGEST_BYTES).also(random::nextBytes)

internal fun receiptDigest(key: ByteArray, namespace: String, value: String?): ByteArray? {
    if (value.isNullOrBlank() || value.length > 8192) return null
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    mac.update(namespace.toByteArray(Charsets.UTF_8))
    mac.update(0.toByte())
    // Feed UTF-16 code units verbatim so even malformed surrogate pairs stay distinct.
    for (char in value) {
        mac.update((char.code ushr 8).toByte())
        mac.update(char.code.toByte())
    }
    return mac.doFinal()
}

private fun DataInputStream.readSuggestion(): StoredSuggestion {
    val id = readUTF()
    require(id.length == 36 && UUID.fromString(id).toString() == id)
    val amountText = readUTF()
    require(amountText.length <= 64)
    val amount = BigDecimal(amountText)
    require(isStoredAmount(amount))
    val currency = readUTF()
    require(isCurrencyCode(currency))
    val merchant = optional { readUTF() }
    require(isStoredMerchant(merchant))
    val transactionDate = optional { instant() }
    val detectedAt = instant()
    val source = readUTF()
    require(isSourcePackage(source))
    val type = enumValueOf<TransactionType>(readUTF())
    val confidence = readDouble()
    require(confidence in 0.0..1.0)
    val status = enumValueOf<SuggestionStatus>(readUTF())
    return StoredSuggestion(
        Suggestion(id, amount, currency, merchant, transactionDate, detectedAt, source, type, confidence, status),
        optional { fixedBytes() }, optional { fixedBytes() }, optional { instant() },
    )
}

internal fun isStoredAmount(amount: BigDecimal): Boolean =
    amount.signum() > 0 && amount.scale() in -32..32 && amount.toString().length <= 64

internal fun isStoredMerchant(merchant: String?): Boolean =
    merchant == null || merchant.length <= 1024 && merchant.isNotBlank()

private fun DataOutputStream.writeSuggestion(row: StoredSuggestion) {
    val s = row.suggestion
    writeUTF(s.id)
    writeUTF(s.amount.toString())
    writeUTF(s.currency)
    optional(s.merchant) { writeUTF(it) }
    optional(s.transactionDate) { instant(it) }
    instant(s.detectedAt)
    writeUTF(s.sourcePackage)
    writeUTF(s.transactionType.name)
    writeDouble(s.confidence)
    writeUTF(s.status.name)
    optional(row.platformIdentity) { write(it) }
    optional(row.reference) { write(it) }
    optional(row.explicitTransactionAt) { instant(it) }
}

private fun DataInputStream.flag() = when (readUnsignedByte()) {
    0 -> false
    1 -> true
    else -> throw IllegalArgumentException("Invalid stored flag")
}

private inline fun <T> DataInputStream.optional(readValue: DataInputStream.() -> T): T? =
    if (flag()) readValue() else null

private inline fun <T> DataOutputStream.optional(value: T?, writeValue: DataOutputStream.(T) -> Unit) {
    writeBoolean(value != null)
    if (value != null) writeValue(value)
}

private inline fun <T> DataInputStream.readSet(limit: Int, readValue: DataInputStream.() -> T): Set<T> {
    val count = readInt()
    require(count in 0..limit)
    return buildSet { repeat(count) { require(add(readValue())) } }
}

private inline fun <T> DataOutputStream.writeSet(value: Set<T>, writeValue: DataOutputStream.(T) -> Unit) {
    writeInt(value.size)
    value.forEach { writeValue(it) }
}

private fun DataInputStream.fixedBytes() = ByteArray(DIGEST_BYTES).also { readFully(it) }
private fun DataInputStream.nanos() = readInt().also { require(it in 0..999_999_999) }
private fun DataInputStream.duration() = Duration.ofSeconds(readLong(), nanos().toLong())
private fun DataInputStream.instant(): Instant {
    val seconds = readLong()
    require(seconds in Instant.MIN.epochSecond..Instant.MAX.epochSecond)
    return Instant.ofEpochSecond(seconds, nanos().toLong())
}

private fun DataOutputStream.duration(value: Duration) {
    writeLong(value.seconds)
    writeInt(value.nano)
}

private fun DataOutputStream.instant(value: Instant) {
    writeLong(value.epochSecond)
    writeInt(value.nano)
}
