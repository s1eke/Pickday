package app.pickday.journal

import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest

/**
 * Pure Kotlin OTA manifest domain models, validation rules, URL builder, and incremental diff planner.
 * Kept free of Android framework dependencies so every edge case can be verified in JVM unit tests.
 */
object OtaCore {

    const val SCHEMA_VERSION = 1
    const val DEFAULT_ORIGIN = "https://updates.invalid"
    const val MANIFEST_FILENAME = "ota-manifest.json"
    const val MAX_MANIFEST_BYTES = 2 * 1024 * 1024L

    private val SHA256_REGEX = Regex("^[0-9a-f]{64}$")
    private val RELEASE_ID_REGEX = Regex("^[a-zA-Z0-9._-]{1,96}$")

    data class FileEntry(
        val path: String,
        val sha256: String,
        val size: Long,
    )

    data class Manifest(
        val schemaVersion: Int,
        val version: String,
        val minNativeVersionCode: Long,
        val bundleHash: String,
        val releaseId: String,
        val files: Map<String, FileEntry>,
    )

    enum class FileSource {
        BLOB_CACHE,
        BUILTIN_ASSET,
        REMOTE_DOWNLOAD,
    }

    data class PlannedFile(
        val entry: FileEntry,
        val source: FileSource,
    )

    data class DownloadPlan(
        val items: List<PlannedFile>,
        val downloadFiles: Int,
        val downloadBytes: Long,
        val reusedFiles: Int,
        val reusedBytes: Long,
    ) {
        val totalFiles: Int get() = items.size
        val totalBytes: Long get() = downloadBytes + reusedBytes
    }

    enum class CheckDecision {
        UP_TO_DATE,
        UPDATE_AVAILABLE,
        STAGED_READY,
        NEEDS_NATIVE_UPDATE,
        SKIPPED_FAILED_RELEASE,
    }

    fun isValidSafeRelativePath(path: String): Boolean {
        if (path.isEmpty() || path.length > 256) return false
        if (path.startsWith("/") || path.endsWith("/") || path.contains("\\")) return false
        for (ch in path) {
            if (ch.code < 0x20 || ch.code == 0x7F) return false
        }
        val segments = path.split('/')
        for (seg in segments) {
            if (seg.isEmpty() || seg == "." || seg == ".." || seg.startsWith(".")) {
                return false
            }
        }
        return true
    }

    fun isValidSha256(value: String): Boolean = SHA256_REGEX.matches(value)

    fun isValidReleaseId(value: String): Boolean = RELEASE_ID_REGEX.matches(value)

    fun normalizeOrigin(raw: String?): String {
        val trimmed = raw?.trim().orEmpty().trimEnd('/')
        if (trimmed.startsWith("https://") && trimmed.length > "https://".length) {
            return trimmed
        }
        return DEFAULT_ORIGIN
    }

    fun buildManifestUrl(origin: String, cacheBuster: Long): String {
        val cleanOrigin = normalizeOrigin(origin)
        return "$cleanOrigin/$MANIFEST_FILENAME?t=$cacheBuster"
    }

    fun buildFileUrl(origin: String, relPath: String): String {
        require(isValidSafeRelativePath(relPath)) { "Unsafe relative path: $relPath" }
        val cleanOrigin = normalizeOrigin(origin)
        val encoded = relPath.split('/').joinToString("/") { segment ->
            URLEncoder.encode(segment, StandardCharsets.UTF_8.name()).replace("+", "%20")
        }
        return "$cleanOrigin/$encoded"
    }

    fun validateManifest(manifest: Manifest): String? {
        if (manifest.schemaVersion != SCHEMA_VERSION) {
            return "unsupported_schema_version:${manifest.schemaVersion}"
        }
        if (manifest.version.isBlank() || manifest.version.length > 64) {
            return "invalid_version"
        }
        if (manifest.minNativeVersionCode < 1L) {
            return "invalid_min_native_version_code"
        }
        if (!isValidSha256(manifest.bundleHash)) {
            return "invalid_bundle_hash"
        }
        if (!isValidReleaseId(manifest.releaseId)) {
            return "invalid_release_id"
        }
        if (manifest.files.isEmpty()) {
            return "empty_files"
        }
        if (!manifest.files.containsKey("index.html")) {
            return "missing_index_html"
        }
        for ((key, entry) in manifest.files) {
            if (key != entry.path || !isValidSafeRelativePath(entry.path)) {
                return "unsafe_file_path:$key"
            }
            if (!isValidSha256(entry.sha256)) {
                return "invalid_file_sha256:$key"
            }
            if (entry.size < 0L) {
                return "invalid_file_size:$key"
            }
        }
        return null
    }

    fun evaluateUpdate(
        remote: Manifest,
        nativeVersionCode: Long,
        runningBundleHash: String?,
        stagedReleaseId: String?,
        stagedBundleHash: String?,
        failedReleaseId: String?,
        force: Boolean = false,
    ): CheckDecision {
        if (remote.minNativeVersionCode > nativeVersionCode) {
            return CheckDecision.NEEDS_NATIVE_UPDATE
        }
        if (!runningBundleHash.isNullOrBlank() && remote.bundleHash == runningBundleHash) {
            return CheckDecision.UP_TO_DATE
        }
        if (
            !stagedReleaseId.isNullOrBlank() &&
            !stagedBundleHash.isNullOrBlank() &&
            stagedBundleHash == remote.bundleHash
        ) {
            return CheckDecision.STAGED_READY
        }
        if (!force && !failedReleaseId.isNullOrBlank() && failedReleaseId == remote.releaseId) {
            return CheckDecision.SKIPPED_FAILED_RELEASE
        }
        return CheckDecision.UPDATE_AVAILABLE
    }

    fun planDownload(
        remote: Manifest,
        availableBlobSizes: Map<String, Long>,
        builtInFiles: Map<String, FileEntry>,
    ): DownloadPlan {
        val items = ArrayList<PlannedFile>(remote.files.size)
        var downloadFiles = 0
        var downloadBytes = 0L
        var reusedFiles = 0
        var reusedBytes = 0L

        val sortedEntries = remote.files.values.sortedBy { it.path }
        for (entry in sortedEntries) {
            val cachedBlobSize = availableBlobSizes[entry.sha256]
            val builtIn = builtInFiles[entry.path]
            val source = when {
                cachedBlobSize != null && cachedBlobSize == entry.size -> FileSource.BLOB_CACHE
                builtIn != null && builtIn.sha256 == entry.sha256 && builtIn.size == entry.size -> FileSource.BUILTIN_ASSET
                else -> FileSource.REMOTE_DOWNLOAD
            }
            items.add(PlannedFile(entry, source))
            if (source == FileSource.REMOTE_DOWNLOAD) {
                downloadFiles++
                downloadBytes += entry.size
            } else {
                reusedFiles++
                reusedBytes += entry.size
            }
        }

        return DownloadPlan(
            items = items,
            downloadFiles = downloadFiles,
            downloadBytes = downloadBytes,
            reusedFiles = reusedFiles,
            reusedBytes = reusedBytes,
        )
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return bytesToHex(digest)
    }

    fun bytesToHex(bytes: ByteArray): String {
        val hexChars = CharArray(bytes.size * 2)
        val digits = "0123456789abcdef"
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xFF
            hexChars[i * 2] = digits[v ushr 4]
            hexChars[i * 2 + 1] = digits[v and 0x0F]
        }
        return String(hexChars)
    }
}
