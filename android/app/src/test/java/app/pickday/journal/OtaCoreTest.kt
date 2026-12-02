package app.pickday.journal

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OtaCoreTest {

    private fun hash(seed: String): String = OtaCore.sha256Hex(seed.toByteArray())

    private fun sampleManifest(
        version: String = "0.2.0.abc1234",
        minNative: Long = 2000L,
        bundleSeed: String = "bundle-v2",
        releaseId: String = "0.2.0.abc1234-12345678",
        files: Map<String, OtaCore.FileEntry> = mapOf(
            "index.html" to OtaCore.FileEntry("index.html", hash("index-v2"), 1261L),
            "assets/index-new.js" to OtaCore.FileEntry("assets/index-new.js", hash("js-v2"), 900_000L),
            "assets/ort-wasm.wasm" to OtaCore.FileEntry("assets/ort-wasm.wasm", hash("wasm-v1"), 14_848_852L),
            "models/vision-encoder.onnx" to OtaCore.FileEntry("models/vision-encoder.onnx", hash("vision-v1"), 25_209_140L),
        ),
    ): OtaCore.Manifest = OtaCore.Manifest(
        schemaVersion = OtaCore.SCHEMA_VERSION,
        version = version,
        minNativeVersionCode = minNative,
        bundleHash = hash(bundleSeed),
        releaseId = releaseId,
        files = files,
    )

    @Test
    fun safeRelativePath_acceptsNormalAssetsAndRejectsTraversal() {
        assertTrue(OtaCore.isValidSafeRelativePath("index.html"))
        assertTrue(OtaCore.isValidSafeRelativePath("assets/index-DQRLEpFL.js"))
        assertTrue(OtaCore.isValidSafeRelativePath("models/vision-encoder.onnx"))

        assertFalse(OtaCore.isValidSafeRelativePath(""))
        assertFalse(OtaCore.isValidSafeRelativePath("/index.html"))
        assertFalse(OtaCore.isValidSafeRelativePath("assets/../secret.txt"))
        assertFalse(OtaCore.isValidSafeRelativePath("assets\\index.js"))
        assertFalse(OtaCore.isValidSafeRelativePath(".env"))
        assertFalse(OtaCore.isValidSafeRelativePath("assets/.hidden"))
        assertFalse(OtaCore.isValidSafeRelativePath("assets//double.js"))
    }

    @Test
    fun validateManifest_rejectsInvalidSchemasMissingIndexAndBadHashes() {
        assertNull(OtaCore.validateManifest(sampleManifest()))

        val noIndex = sampleManifest(
            files = mapOf("assets/a.js" to OtaCore.FileEntry("assets/a.js", hash("a"), 10L)),
        )
        assertEquals("missing_index_html", OtaCore.validateManifest(noIndex))

        val badSha = sampleManifest(
            files = mapOf("index.html" to OtaCore.FileEntry("index.html", "not-a-sha", 10L)),
        )
        assertNotNull(OtaCore.validateManifest(badSha))

        val badSchema = sampleManifest().copy(schemaVersion = 99)
        assertNotNull(OtaCore.validateManifest(badSchema))
    }

    @Test
    fun evaluateUpdate_enforcesNativeVersionGateAndRollbackSkip() {
        val remote = sampleManifest(minNative = 2001L)

        // Old APK (2000) must NOT hot-update to manifest requiring native 2001
        assertEquals(
            OtaCore.CheckDecision.NEEDS_NATIVE_UPDATE,
            OtaCore.evaluateUpdate(
                remote = remote,
                nativeVersionCode = 2000L,
                runningBundleHash = hash("bundle-v1"),
                stagedReleaseId = null,
                stagedBundleHash = null,
                failedReleaseId = null,
            ),
        )

        // Matching running bundle hash -> UP_TO_DATE
        assertEquals(
            OtaCore.CheckDecision.UP_TO_DATE,
            OtaCore.evaluateUpdate(
                remote = remote,
                nativeVersionCode = 2001L,
                runningBundleHash = remote.bundleHash,
                stagedReleaseId = null,
                stagedBundleHash = null,
                failedReleaseId = null,
            ),
        )

        // Already staged -> STAGED_READY
        assertEquals(
            OtaCore.CheckDecision.STAGED_READY,
            OtaCore.evaluateUpdate(
                remote = remote,
                nativeVersionCode = 2001L,
                runningBundleHash = hash("bundle-v1"),
                stagedReleaseId = remote.releaseId,
                stagedBundleHash = remote.bundleHash,
                failedReleaseId = null,
            ),
        )

        // Previously rolled-back release -> skipped in silent mode, allowed when forced
        assertEquals(
            OtaCore.CheckDecision.SKIPPED_FAILED_RELEASE,
            OtaCore.evaluateUpdate(
                remote = remote,
                nativeVersionCode = 2001L,
                runningBundleHash = hash("bundle-v1"),
                stagedReleaseId = null,
                stagedBundleHash = null,
                failedReleaseId = remote.releaseId,
                force = false,
            ),
        )
        assertEquals(
            OtaCore.CheckDecision.UPDATE_AVAILABLE,
            OtaCore.evaluateUpdate(
                remote = remote,
                nativeVersionCode = 2001L,
                runningBundleHash = hash("bundle-v1"),
                stagedReleaseId = null,
                stagedBundleHash = null,
                failedReleaseId = remote.releaseId,
                force = true,
            ),
        )
    }

    @Test
    fun planDownload_reusesLargeModelsFromBuiltInOrBlobCacheAndDownloadsOnlyDiff() {
        val remote = sampleManifest()
        val builtInFiles = mapOf(
            "index.html" to OtaCore.FileEntry("index.html", hash("index-v1"), 1200L),
            "assets/ort-wasm.wasm" to OtaCore.FileEntry("assets/ort-wasm.wasm", hash("wasm-v1"), 14_848_852L),
            "models/vision-encoder.onnx" to OtaCore.FileEntry("models/vision-encoder.onnx", hash("vision-v1"), 25_209_140L),
        )
        val cachedBlobs = mapOf(
            hash("wasm-v1") to 14_848_852L,
        )

        val plan = OtaCore.planDownload(remote, cachedBlobs, builtInFiles)

        assertEquals(2, plan.downloadFiles)
        assertEquals(1261L + 900_000L, plan.downloadBytes)
        assertEquals(2, plan.reusedFiles)
        assertEquals(14_848_852L + 25_209_140L, plan.reusedBytes)

        val byPath = plan.items.associateBy { it.entry.path }
        assertEquals(OtaCore.FileSource.REMOTE_DOWNLOAD, byPath["index.html"]?.source)
        assertEquals(OtaCore.FileSource.REMOTE_DOWNLOAD, byPath["assets/index-new.js"]?.source)
        assertEquals(OtaCore.FileSource.BLOB_CACHE, byPath["assets/ort-wasm.wasm"]?.source)
        assertEquals(OtaCore.FileSource.BUILTIN_ASSET, byPath["models/vision-encoder.onnx"]?.source)
    }

    @Test
    fun originAndUrlBuilders_normalizeTrailingSlashesAndEncodeSegments() {
        assertEquals(
            "https://updates.invalid",
            OtaCore.normalizeOrigin("https://updates.invalid/"),
        )
        assertEquals(
            OtaCore.DEFAULT_ORIGIN,
            OtaCore.normalizeOrigin("http://insecure.local"),
        )
        assertEquals(
            "https://updates.invalid/ota-manifest.json?t=12345",
            OtaCore.buildManifestUrl("https://updates.invalid/", 12345L),
        )
        assertEquals(
            "https://updates.invalid/models/vision-encoder.onnx",
            OtaCore.buildFileUrl("https://updates.invalid/", "models/vision-encoder.onnx"),
        )
    }
}
