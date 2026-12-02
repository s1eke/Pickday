package app.pickday.journal

import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.system.Os
import android.util.Log
import com.getcapacitor.Bridge
import com.getcapacitor.JSObject
import com.getcapacitor.plugin.WebView as CapWebViewPlugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/**
 * Android OTA manager for Pickday:
 * - Content-addressed blob store (`files/pickday_ota/blobs/<sha256>`) with hard-linked release dirs
 * - Zero-download reuse of unchanged APK built-in assets (models & ONNX wasm) and cached blobs
 * - Boot-time & live 15s rollback watchdog to prevent white-screen bricking
 * - Automatic cleanup whenever a newer APK binary is installed
 */
object OtaManager {

    private const val TAG = "PickdayOta"
    private const val PREFS_NAME = "PickdayOtaPrefs"
    private const val OTA_ROOT_DIR = "pickday_ota"
    private const val BLOBS_DIR = "blobs"
    private const val RELEASES_DIR = "releases"
    private const val TMP_DIR = "tmp"

    private const val KEY_BINARY_SIGNATURE = "binary_signature"
    private const val KEY_ACTIVE_RELEASE_ID = "active_release_id"
    private const val KEY_ACTIVE_VERSION = "active_version"
    private const val KEY_ACTIVE_BUNDLE_HASH = "active_bundle_hash"
    private const val KEY_PREV_RELEASE_ID = "previous_release_id"
    private const val KEY_PREV_VERSION = "previous_version"
    private const val KEY_PREV_BUNDLE_HASH = "previous_bundle_hash"
    private const val KEY_STAGED_RELEASE_ID = "staged_release_id"
    private const val KEY_STAGED_VERSION = "staged_version"
    private const val KEY_STAGED_BUNDLE_HASH = "staged_bundle_hash"
    private const val KEY_PENDING_RELEASE_ID = "pending_release_id"
    private const val KEY_PENDING_VERSION = "pending_version"
    private const val KEY_PENDING_BUNDLE_HASH = "pending_bundle_hash"
    private const val KEY_PENDING_BOOT_ATTEMPTS = "pending_boot_attempts"
    private const val KEY_FAILED_RELEASE_ID = "failed_release_id"
    private const val KEY_LAST_ROLLED_BACK_ID = "last_rolled_back_release_id"
    private const val KEY_LAST_UPDATED_AT = "last_updated_at"

    private const val WATCHDOG_TIMEOUT_MS = 15_000L
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 25_000
    private const val BUFFER_SIZE = 32 * 1024

    private val mainHandler = Handler(Looper.getMainLooper())
    private val gcExecutor = Executors.newSingleThreadExecutor()
    private val downloadInFlight = AtomicBoolean(false)
    private var watchdogRunnable: Runnable? = null

    data class ProgressEvent(
        val phase: String,
        val completedFiles: Int,
        val totalFiles: Int,
        val downloadedBytes: Long,
        val totalDownloadBytes: Long,
        val percent: Int,
    )

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun capPrefs(ctx: Context) =
        ctx.getSharedPreferences(CapWebViewPlugin.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE)

    private fun otaRoot(ctx: Context): File = File(ctx.filesDir, OTA_ROOT_DIR)
    private fun blobsDir(ctx: Context): File = File(otaRoot(ctx), BLOBS_DIR)
    private fun releasesDir(ctx: Context): File = File(otaRoot(ctx), RELEASES_DIR)
    private fun tmpDir(ctx: Context): File = File(otaRoot(ctx), TMP_DIR)

    private fun releaseDir(ctx: Context, releaseId: String): File {
        require(OtaCore.isValidReleaseId(releaseId)) { "Invalid releaseId: $releaseId" }
        return File(releasesDir(ctx), releaseId)
    }

    private fun isReleaseDirValid(ctx: Context, releaseId: String?): Boolean {
        if (releaseId.isNullOrBlank() || !OtaCore.isValidReleaseId(releaseId)) return false
        val dir = File(releasesDir(ctx), releaseId)
        val indexFile = File(dir, "index.html")
        val manifestFile = File(dir, OtaCore.MANIFEST_FILENAME)
        return dir.isDirectory && indexFile.isFile && indexFile.length() > 0L && manifestFile.isFile
    }

    private fun setCapacitorServerPath(ctx: Context, path: String, syncCommit: Boolean = false) {
        val editor = capPrefs(ctx).edit().putString(CapWebViewPlugin.CAP_SERVER_PATH, path)
        if (syncCommit) editor.commit() else editor.apply()
    }

    fun getNativeBinaryInfo(ctx: Context): Pair<Long, String> {
        return try {
            val info = ctx.packageManager.getPackageInfo(
                ctx.packageName,
                PackageManager.PackageInfoFlags.of(0),
            )
            Pair(info.longVersionCode, info.versionName ?: "")
        } catch (e: Exception) {
            Log.w(TAG, "Failed to read package info", e)
            Pair(1L, "")
        }
    }

    /**
     * Must run in MainActivity.onCreate() BEFORE super.onCreate(savedInstanceState).
     * Reconciles APK binary upgrades, pending crash rollbacks, staged update promotion, and serverBasePath.
     */
    fun prepareBoot(ctx: Context) {
        val appCtx = ctx.applicationContext
        val p = prefs(appCtx)
        val (versionCode, versionName) = getNativeBinaryInfo(appCtx)
        val currentSig = "$versionCode:$versionName"
        val savedSig = p.getString(KEY_BINARY_SIGNATURE, null)

        // 1. Fresh install or newly installed APK binary -> always boot built-in assets & clear old OTA files.
        if (savedSig != currentSig) {
            Log.i(TAG, "Binary signature changed ($savedSig -> $currentSig); resetting OTA state to built-in")
            p.edit()
                .clear()
                .putString(KEY_BINARY_SIGNATURE, currentSig)
                .commit()
            setCapacitorServerPath(appCtx, "", syncCommit = true)
            gcExecutor.execute { deleteRecursivelyQuietly(otaRoot(appCtx)) }
            return
        }

        // 2. Pending OTA bundle awaiting confirmation -> rollback if prior boot crashed before notifyReady().
        val pendingId = p.getString(KEY_PENDING_RELEASE_ID, null)
        if (!pendingId.isNullOrBlank()) {
            val attempts = p.getInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
            if (attempts >= 1 || !isReleaseDirValid(appCtx, pendingId)) {
                Log.w(TAG, "Rolling back unconfirmed OTA release $pendingId (attempts=$attempts)")
                performRollbackPrefs(appCtx, pendingId)
                return
            }
            p.edit().putInt(KEY_PENDING_BOOT_ATTEMPTS, attempts + 1).commit()
            setCapacitorServerPath(appCtx, releaseDir(appCtx, pendingId).absolutePath, syncCommit = true)
            return
        }

        // 3. Verified staged release (downloaded earlier, user didn't restart yet) -> auto-promote on next cold boot.
        val stagedId = p.getString(KEY_STAGED_RELEASE_ID, null)
        if (!stagedId.isNullOrBlank()) {
            if (isReleaseDirValid(appCtx, stagedId)) {
                val stagedVer = p.getString(KEY_STAGED_VERSION, "") ?: ""
                val stagedHash = p.getString(KEY_STAGED_BUNDLE_HASH, "") ?: ""
                val curActiveId = p.getString(KEY_ACTIVE_RELEASE_ID, null)
                val curActiveVer = p.getString(KEY_ACTIVE_VERSION, null)
                val curActiveHash = p.getString(KEY_ACTIVE_BUNDLE_HASH, null)

                val ed = p.edit()
                    .putString(KEY_PENDING_RELEASE_ID, stagedId)
                    .putString(KEY_PENDING_VERSION, stagedVer)
                    .putString(KEY_PENDING_BUNDLE_HASH, stagedHash)
                    .putInt(KEY_PENDING_BOOT_ATTEMPTS, 1)
                    .remove(KEY_STAGED_RELEASE_ID)
                    .remove(KEY_STAGED_VERSION)
                    .remove(KEY_STAGED_BUNDLE_HASH)

                if (!curActiveId.isNullOrBlank() && curActiveId != stagedId) {
                    ed.putString(KEY_PREV_RELEASE_ID, curActiveId)
                        .putString(KEY_PREV_VERSION, curActiveVer)
                        .putString(KEY_PREV_BUNDLE_HASH, curActiveHash)
                }
                ed.commit()
                setCapacitorServerPath(appCtx, releaseDir(appCtx, stagedId).absolutePath, syncCommit = true)
                Log.i(TAG, "Promoted staged OTA release $stagedId on cold boot")
                return
            } else {
                p.edit()
                    .remove(KEY_STAGED_RELEASE_ID)
                    .remove(KEY_STAGED_VERSION)
                    .remove(KEY_STAGED_BUNDLE_HASH)
                    .commit()
            }
        }

        // 4. Confirmed active OTA release -> verify directory integrity; otherwise fall back to built-in.
        val activeId = p.getString(KEY_ACTIVE_RELEASE_ID, null)
        if (!activeId.isNullOrBlank()) {
            if (isReleaseDirValid(appCtx, activeId)) {
                setCapacitorServerPath(appCtx, releaseDir(appCtx, activeId).absolutePath, syncCommit = true)
            } else {
                Log.w(TAG, "Active OTA release dir missing ($activeId); falling back to built-in assets")
                p.edit()
                    .remove(KEY_ACTIVE_RELEASE_ID)
                    .remove(KEY_ACTIVE_VERSION)
                    .remove(KEY_ACTIVE_BUNDLE_HASH)
                    .commit()
                setCapacitorServerPath(appCtx, "", syncCommit = true)
            }
        } else {
            setCapacitorServerPath(appCtx, "", syncCommit = true)
        }
    }

    private fun performRollbackPrefs(ctx: Context, brokenReleaseId: String): String? {
        val p = prefs(ctx)
        val prevId = p.getString(KEY_PREV_RELEASE_ID, null)
        val prevVer = p.getString(KEY_PREV_VERSION, null)
        val prevHash = p.getString(KEY_PREV_BUNDLE_HASH, null)
        val canRestorePrev = !prevId.isNullOrBlank() && prevId != brokenReleaseId && isReleaseDirValid(ctx, prevId)

        val ed = p.edit()
            .remove(KEY_PENDING_RELEASE_ID)
            .remove(KEY_PENDING_VERSION)
            .remove(KEY_PENDING_BUNDLE_HASH)
            .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
            .putString(KEY_FAILED_RELEASE_ID, brokenReleaseId)
            .putString(KEY_LAST_ROLLED_BACK_ID, brokenReleaseId)

        val fallbackPath: String?
        if (canRestorePrev) {
            ed.putString(KEY_ACTIVE_RELEASE_ID, prevId)
                .putString(KEY_ACTIVE_VERSION, prevVer)
                .putString(KEY_ACTIVE_BUNDLE_HASH, prevHash)
            fallbackPath = releaseDir(ctx, prevId!!).absolutePath
            setCapacitorServerPath(ctx, fallbackPath, syncCommit = true)
            Log.i(TAG, "Rolled back from $brokenReleaseId to previous release $prevId")
        } else {
            ed.remove(KEY_ACTIVE_RELEASE_ID)
                .remove(KEY_ACTIVE_VERSION)
                .remove(KEY_ACTIVE_BUNDLE_HASH)
            fallbackPath = null
            setCapacitorServerPath(ctx, "", syncCommit = true)
            Log.i(TAG, "Rolled back from $brokenReleaseId to built-in APK assets")
        }
        ed.commit()
        return fallbackPath
    }

    fun hasPendingConfirmation(ctx: Context): Boolean {
        return !prefs(ctx.applicationContext).getString(KEY_PENDING_RELEASE_ID, null).isNullOrBlank()
    }

    /**
     * Arms a 15s live rollback watchdog whenever a pending OTA release is booting.
     * If the new bundle renders cleanly and calls notifyReady(), the watchdog is cancelled.
     * If it white-screens, the watchdog automatically reloads the previous working bundle.
     */
    fun armWatchdogIfPending(ctx: Context, bridgeProvider: () -> Bridge?) {
        val appCtx = ctx.applicationContext
        cancelWatchdog()
        val pendingId = prefs(appCtx).getString(KEY_PENDING_RELEASE_ID, null)
        if (pendingId.isNullOrBlank()) return

        val task = Runnable {
            val stillPending = prefs(appCtx).getString(KEY_PENDING_RELEASE_ID, null)
            if (stillPending.isNullOrBlank() || stillPending != pendingId) return@Runnable
            Log.w(TAG, "OTA watchdog timeout (${WATCHDOG_TIMEOUT_MS}ms) for $pendingId; rolling back live")
            val fallbackPath = performRollbackPrefs(appCtx, pendingId)
            val bridge = bridgeProvider() ?: return@Runnable
            val activity = bridge.activity ?: return@Runnable
            if (activity.isFinishing || activity.isDestroyed) return@Runnable
            activity.runOnUiThread {
                runCatching { bridge.webView?.clearCache(true) }
                if (fallbackPath != null) {
                    bridge.setServerBasePath(fallbackPath)
                } else {
                    bridge.setServerAssetPath("public")
                }
            }
        }
        watchdogRunnable = task
        mainHandler.postDelayed(task, WATCHDOG_TIMEOUT_MS)
    }

    fun cancelWatchdog() {
        watchdogRunnable?.let { mainHandler.removeCallbacks(it) }
        watchdogRunnable = null
    }

    fun notifyReady(ctx: Context): JSObject {
        val appCtx = ctx.applicationContext
        cancelWatchdog()
        val p = prefs(appCtx)
        val pendingId = p.getString(KEY_PENDING_RELEASE_ID, null)
        if (!pendingId.isNullOrBlank() && isReleaseDirValid(appCtx, pendingId)) {
            val pendingVer = p.getString(KEY_PENDING_VERSION, "") ?: ""
            val pendingHash = p.getString(KEY_PENDING_BUNDLE_HASH, "") ?: ""
            p.edit()
                .putString(KEY_ACTIVE_RELEASE_ID, pendingId)
                .putString(KEY_ACTIVE_VERSION, pendingVer)
                .putString(KEY_ACTIVE_BUNDLE_HASH, pendingHash)
                .putLong(KEY_LAST_UPDATED_AT, System.currentTimeMillis())
                .remove(KEY_PENDING_RELEASE_ID)
                .remove(KEY_PENDING_VERSION)
                .remove(KEY_PENDING_BUNDLE_HASH)
                .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
                .remove(KEY_FAILED_RELEASE_ID)
                .commit()
            setCapacitorServerPath(appCtx, releaseDir(appCtx, pendingId).absolutePath, syncCommit = false)
            Log.i(TAG, "Confirmed OTA release $pendingId ($pendingVer)")
            scheduleGc(appCtx)
        }
        return getStatus(appCtx)
    }

    fun getStatus(ctx: Context): JSObject {
        val appCtx = ctx.applicationContext
        val p = prefs(appCtx)
        val (nativeVersionCode, nativeVersionName) = getNativeBinaryInfo(appCtx)
        val builtIn = readBuiltInManifest(appCtx)

        val pendingId = p.getString(KEY_PENDING_RELEASE_ID, null)?.takeIf { isReleaseDirValid(appCtx, it) }
        val activeId = p.getString(KEY_ACTIVE_RELEASE_ID, null)?.takeIf { isReleaseDirValid(appCtx, it) }
        val stagedId = p.getString(KEY_STAGED_RELEASE_ID, null)?.takeIf { isReleaseDirValid(appCtx, it) }

        val runningReleaseId = pendingId ?: activeId
        val runningVersion = when {
            pendingId != null -> p.getString(KEY_PENDING_VERSION, "") ?: ""
            activeId != null -> p.getString(KEY_ACTIVE_VERSION, "") ?: ""
            else -> builtIn?.version ?: nativeVersionName
        }
        val runningBundleHash = when {
            pendingId != null -> p.getString(KEY_PENDING_BUNDLE_HASH, "") ?: ""
            activeId != null -> p.getString(KEY_ACTIVE_BUNDLE_HASH, "") ?: ""
            else -> builtIn?.bundleHash ?: ""
        }

        return JSObject().apply {
            put("nativeVersionCode", nativeVersionCode)
            put("nativeVersionName", nativeVersionName)
            put("builtInVersion", builtIn?.version ?: nativeVersionName)
            put("builtInBundleHash", builtIn?.bundleHash ?: "")
            put("isOtaActive", runningReleaseId != null)
            put("runningReleaseId", runningReleaseId ?: "")
            put("runningVersion", runningVersion)
            put("runningBundleHash", runningBundleHash)
            put("stagedReleaseId", stagedId ?: "")
            put("stagedVersion", if (stagedId != null) (p.getString(KEY_STAGED_VERSION, "") ?: "") else "")
            put("stagedBundleHash", if (stagedId != null) (p.getString(KEY_STAGED_BUNDLE_HASH, "") ?: "") else "")
            put("lastRolledBackReleaseId", p.getString(KEY_LAST_ROLLED_BACK_ID, "") ?: "")
            put("lastUpdatedAt", p.getLong(KEY_LAST_UPDATED_AT, 0L))
        }
    }

    fun checkUpdate(ctx: Context, originRaw: String?, force: Boolean): JSObject {
        val appCtx = ctx.applicationContext
        val origin = OtaCore.normalizeOrigin(originRaw)
        val remote = fetchRemoteManifest(origin)
        val p = prefs(appCtx)
        val (nativeVersionCode, _) = getNativeBinaryInfo(appCtx)
        val builtIn = readBuiltInManifest(appCtx)

        val runningHash = resolveRunningBundleHash(appCtx, builtIn)
        val stagedId = p.getString(KEY_STAGED_RELEASE_ID, null)?.takeIf { isReleaseDirValid(appCtx, it) }
        val stagedHash = if (stagedId != null) p.getString(KEY_STAGED_BUNDLE_HASH, null) else null
        val failedId = p.getString(KEY_FAILED_RELEASE_ID, null)

        val decision = OtaCore.evaluateUpdate(
            remote = remote,
            nativeVersionCode = nativeVersionCode,
            runningBundleHash = runningHash,
            stagedReleaseId = stagedId,
            stagedBundleHash = stagedHash,
            failedReleaseId = failedId,
            force = force,
        )

        val plan = OtaCore.planDownload(
            remote = remote,
            availableBlobSizes = scanBlobSizes(appCtx),
            builtInFiles = builtIn?.files ?: emptyMap(),
        )

        return JSObject().apply {
            put("decision", decision.name.lowercase())
            put("remoteVersion", remote.version)
            put("remoteReleaseId", remote.releaseId)
            put("remoteBundleHash", remote.bundleHash)
            put("minNativeVersionCode", remote.minNativeVersionCode)
            put("nativeVersionCode", nativeVersionCode)
            put("downloadFiles", plan.downloadFiles)
            put("downloadBytes", plan.downloadBytes)
            put("reusedFiles", plan.reusedFiles)
            put("reusedBytes", plan.reusedBytes)
            put("totalFiles", plan.totalFiles)
            put("totalBytes", plan.totalBytes)
        }
    }

    fun downloadUpdate(
        ctx: Context,
        originRaw: String?,
        force: Boolean,
        onProgress: (ProgressEvent) -> Unit,
    ): JSObject {
        val appCtx = ctx.applicationContext
        if (!downloadInFlight.compareAndSet(false, true)) {
            throw IllegalStateException("update_already_in_progress")
        }
        try {
            val origin = OtaCore.normalizeOrigin(originRaw)
            val remote = fetchRemoteManifest(origin)
            val p = prefs(appCtx)
            val (nativeVersionCode, _) = getNativeBinaryInfo(appCtx)
            val builtIn = readBuiltInManifest(appCtx)

            val runningHash = resolveRunningBundleHash(appCtx, builtIn)
            val stagedId = p.getString(KEY_STAGED_RELEASE_ID, null)?.takeIf { isReleaseDirValid(appCtx, it) }
            val stagedHash = if (stagedId != null) p.getString(KEY_STAGED_BUNDLE_HASH, null) else null
            val failedId = p.getString(KEY_FAILED_RELEASE_ID, null)

            val decision = OtaCore.evaluateUpdate(
                remote = remote,
                nativeVersionCode = nativeVersionCode,
                runningBundleHash = runningHash,
                stagedReleaseId = stagedId,
                stagedBundleHash = stagedHash,
                failedReleaseId = failedId,
                force = force,
            )

            when (decision) {
                OtaCore.CheckDecision.UP_TO_DATE -> {
                    return JSObject().apply {
                        put("status", "up_to_date")
                        put("remoteVersion", remote.version)
                        put("remoteReleaseId", remote.releaseId)
                    }
                }
                OtaCore.CheckDecision.NEEDS_NATIVE_UPDATE -> {
                    return JSObject().apply {
                        put("status", "needs_native_update")
                        put("remoteVersion", remote.version)
                        put("remoteReleaseId", remote.releaseId)
                        put("minNativeVersionCode", remote.minNativeVersionCode)
                        put("nativeVersionCode", nativeVersionCode)
                    }
                }
                OtaCore.CheckDecision.SKIPPED_FAILED_RELEASE -> {
                    return JSObject().apply {
                        put("status", "skipped_failed")
                        put("remoteVersion", remote.version)
                        put("remoteReleaseId", remote.releaseId)
                    }
                }
                OtaCore.CheckDecision.STAGED_READY -> {
                    return JSObject().apply {
                        put("status", "ready")
                        put("releaseId", stagedId)
                        put("version", remote.version)
                        put("downloadFiles", 0)
                        put("downloadBytes", 0L)
                        put("reusedFiles", remote.files.size)
                        put("reusedBytes", remote.files.values.sumOf { it.size })
                    }
                }
                OtaCore.CheckDecision.UPDATE_AVAILABLE -> Unit
            }

            ensureDir(blobsDir(appCtx))
            ensureDir(releasesDir(appCtx))
            ensureDir(tmpDir(appCtx))

            val plan = OtaCore.planDownload(
                remote = remote,
                availableBlobSizes = scanBlobSizes(appCtx),
                builtInFiles = builtIn?.files ?: emptyMap(),
            )

            val stageDir = File(tmpDir(appCtx), "stage_${remote.releaseId}_${System.currentTimeMillis()}")
            deleteRecursivelyQuietly(stageDir)
            ensureDir(stageDir)
            val stageCanonical = stageDir.canonicalPath

            var completedFiles = 0
            var downloadedBytes = 0L
            var actualRemoteFiles = 0
            var actualRemoteBytes = 0L
            var lastEmitAt = 0L

            fun emitProgress(phase: String, forceEmit: Boolean = false) {
                val now = System.currentTimeMillis()
                if (!forceEmit && now - lastEmitAt < 90L) return
                lastEmitAt = now
                val pct = if (plan.downloadBytes > 0L) {
                    ((downloadedBytes * 100L) / plan.downloadBytes).toInt().coerceIn(0, 100)
                } else if (plan.totalFiles > 0) {
                    ((completedFiles * 100) / plan.totalFiles).coerceIn(0, 100)
                } else {
                    100
                }
                onProgress(
                    ProgressEvent(
                        phase = phase,
                        completedFiles = completedFiles,
                        totalFiles = plan.totalFiles,
                        downloadedBytes = downloadedBytes,
                        totalDownloadBytes = plan.downloadBytes,
                        percent = pct,
                    ),
                )
            }

            try {
                emitProgress("preparing", forceEmit = true)

                for (planned in plan.items) {
                    val entry = planned.entry
                    val blobFile = File(blobsDir(appCtx), entry.sha256)

                    when (planned.source) {
                        OtaCore.FileSource.BLOB_CACHE -> {
                            if (!blobFile.isFile || blobFile.length() != entry.size) {
                                downloadFileToBlob(appCtx, origin, entry, blobFile) { delta ->
                                    downloadedBytes += delta
                                    emitProgress("downloading")
                                }
                                actualRemoteFiles++
                                actualRemoteBytes += entry.size
                            }
                        }
                        OtaCore.FileSource.BUILTIN_ASSET -> {
                            val copied = copyBuiltInAssetToBlob(appCtx, entry, blobFile)
                            if (!copied) {
                                downloadFileToBlob(appCtx, origin, entry, blobFile) { delta ->
                                    downloadedBytes += delta
                                    emitProgress("downloading")
                                }
                                actualRemoteFiles++
                                actualRemoteBytes += entry.size
                            }
                        }
                        OtaCore.FileSource.REMOTE_DOWNLOAD -> {
                            downloadFileToBlob(appCtx, origin, entry, blobFile) { delta ->
                                downloadedBytes += delta
                                emitProgress("downloading")
                            }
                            actualRemoteFiles++
                            actualRemoteBytes += entry.size
                        }
                    }

                    val targetFile = File(stageDir, entry.path)
                    val targetParent = targetFile.parentFile
                    if (targetParent != null) ensureDir(targetParent)
                    val canonicalTarget = targetFile.canonicalPath
                    if (!canonicalTarget.startsWith("$stageCanonical${File.separator}")) {
                        throw SecurityException("Path escape detected: ${entry.path}")
                    }
                    linkOrCopyFile(blobFile, targetFile)

                    completedFiles++
                    emitProgress("downloading", forceEmit = completedFiles == plan.totalFiles)
                }

                // Write verified manifest copy into the release directory for auditing & GC reference tracking.
                val manifestOut = File(stageDir, OtaCore.MANIFEST_FILENAME)
                manifestOut.writeText(serializeManifest(remote), StandardCharsets.UTF_8)

                val indexFile = File(stageDir, "index.html")
                if (!indexFile.isFile || indexFile.length() == 0L) {
                    throw IOException("staged_index_html_missing")
                }

                val finalReleaseDir = releaseDir(appCtx, remote.releaseId)
                if (finalReleaseDir.exists()) {
                    deleteRecursivelyQuietly(finalReleaseDir)
                }
                if (!stageDir.renameTo(finalReleaseDir)) {
                    copyDirectory(stageDir, finalReleaseDir)
                    deleteRecursivelyQuietly(stageDir)
                }

                p.edit()
                    .putString(KEY_STAGED_RELEASE_ID, remote.releaseId)
                    .putString(KEY_STAGED_VERSION, remote.version)
                    .putString(KEY_STAGED_BUNDLE_HASH, remote.bundleHash)
                    .commit()

                emitProgress("ready", forceEmit = true)
                Log.i(
                    TAG,
                    "Staged OTA release ${remote.releaseId} (${remote.version}): downloaded $actualRemoteFiles files ($actualRemoteBytes bytes), reused ${plan.totalFiles - actualRemoteFiles} files",
                )

                return JSObject().apply {
                    put("status", "ready")
                    put("releaseId", remote.releaseId)
                    put("version", remote.version)
                    put("downloadFiles", actualRemoteFiles)
                    put("downloadBytes", actualRemoteBytes)
                    put("reusedFiles", plan.totalFiles - actualRemoteFiles)
                    put("reusedBytes", (plan.totalBytes - actualRemoteBytes).coerceAtLeast(0L))
                }
            } catch (e: Exception) {
                deleteRecursivelyQuietly(stageDir)
                throw e
            }
        } finally {
            downloadInFlight.set(false)
        }
    }

    fun applyUpdate(ctx: Context, bridge: Bridge): JSObject {
        val appCtx = ctx.applicationContext
        val p = prefs(appCtx)
        val stagedId = p.getString(KEY_STAGED_RELEASE_ID, null)
        if (stagedId.isNullOrBlank() || !isReleaseDirValid(appCtx, stagedId)) {
            throw IllegalStateException("no_staged_update")
        }

        val stagedVer = p.getString(KEY_STAGED_VERSION, "") ?: ""
        val stagedHash = p.getString(KEY_STAGED_BUNDLE_HASH, "") ?: ""
        val curActiveId = p.getString(KEY_ACTIVE_RELEASE_ID, null)
        val curActiveVer = p.getString(KEY_ACTIVE_VERSION, null)
        val curActiveHash = p.getString(KEY_ACTIVE_BUNDLE_HASH, null)

        val targetDir = releaseDir(appCtx, stagedId)

        val ed = p.edit()
            .putString(KEY_PENDING_RELEASE_ID, stagedId)
            .putString(KEY_PENDING_VERSION, stagedVer)
            .putString(KEY_PENDING_BUNDLE_HASH, stagedHash)
            .putInt(KEY_PENDING_BOOT_ATTEMPTS, 1)
            .remove(KEY_STAGED_RELEASE_ID)
            .remove(KEY_STAGED_VERSION)
            .remove(KEY_STAGED_BUNDLE_HASH)
            .remove(KEY_FAILED_RELEASE_ID)

        if (!curActiveId.isNullOrBlank() && curActiveId != stagedId) {
            ed.putString(KEY_PREV_RELEASE_ID, curActiveId)
                .putString(KEY_PREV_VERSION, curActiveVer)
                .putString(KEY_PREV_BUNDLE_HASH, curActiveHash)
        }
        ed.commit()
        setCapacitorServerPath(appCtx, targetDir.absolutePath, syncCommit = true)

        armWatchdogIfPending(appCtx) { bridge }

        val activity = bridge.activity
        activity.runOnUiThread {
            // Clear WebView HTTP resource cache only (preserves IndexedDB / localStorage user data)
            runCatching { bridge.webView?.clearCache(true) }
            bridge.setServerBasePath(targetDir.absolutePath)
        }

        return JSObject().apply {
            put("applied", true)
            put("releaseId", stagedId)
            put("version", stagedVer)
        }
    }

    fun resetToBuiltIn(ctx: Context, bridge: Bridge): JSObject {
        val appCtx = ctx.applicationContext
        cancelWatchdog()
        val p = prefs(appCtx)
        val (versionCode, versionName) = getNativeBinaryInfo(appCtx)
        p.edit()
            .clear()
            .putString(KEY_BINARY_SIGNATURE, "$versionCode:$versionName")
            .commit()
        setCapacitorServerPath(appCtx, "", syncCommit = true)

        val activity = bridge.activity
        activity.runOnUiThread {
            runCatching { bridge.webView?.clearCache(true) }
            bridge.setServerAssetPath("public")
        }

        gcExecutor.execute { deleteRecursivelyQuietly(otaRoot(appCtx)) }
        return JSObject().apply { put("reset", true) }
    }

    private fun resolveRunningBundleHash(ctx: Context, builtIn: OtaCore.Manifest?): String? {
        val p = prefs(ctx)
        val pendingId = p.getString(KEY_PENDING_RELEASE_ID, null)
        if (!pendingId.isNullOrBlank() && isReleaseDirValid(ctx, pendingId)) {
            return p.getString(KEY_PENDING_BUNDLE_HASH, null)
        }
        val activeId = p.getString(KEY_ACTIVE_RELEASE_ID, null)
        if (!activeId.isNullOrBlank() && isReleaseDirValid(ctx, activeId)) {
            return p.getString(KEY_ACTIVE_BUNDLE_HASH, null)
        }
        return builtIn?.bundleHash
    }

    private fun readBuiltInManifest(ctx: Context): OtaCore.Manifest? {
        return try {
            ctx.assets.open("public/${OtaCore.MANIFEST_FILENAME}").use { input ->
                val text = input.readBytes().toString(StandardCharsets.UTF_8)
                parseManifestJson(text)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun fetchRemoteManifest(origin: String): OtaCore.Manifest {
        val urlStr = OtaCore.buildManifestUrl(origin, System.currentTimeMillis())
        val conn = openHttpConnection(urlStr)
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IOException("manifest_http_$code")
            }
            val bytes = readLimitedBytes(conn.inputStream, OtaCore.MAX_MANIFEST_BYTES)
            val text = bytes.toString(StandardCharsets.UTF_8)
            return parseManifestJson(text)
        } finally {
            conn.disconnect()
        }
    }

    private fun parseManifestJson(rawJson: String): OtaCore.Manifest {
        val root = JSONObject(rawJson)
        val schemaVersion = root.optInt("schemaVersion", -1)
        val version = root.optString("version", "").trim()
        val minNativeVersionCode = root.optLong("minNativeVersionCode", -1L)
        val bundleHash = root.optString("bundleHash", "").trim().lowercase()
        val releaseId = root.optString("releaseId", "").trim()
        val filesObj = root.optJSONObject("files") ?: throw IOException("manifest_missing_files")

        val files = LinkedHashMap<String, OtaCore.FileEntry>()
        val keys = filesObj.keys()
        while (keys.hasNext()) {
            val path = keys.next()
            val item = filesObj.optJSONObject(path) ?: throw IOException("manifest_invalid_entry:$path")
            val sha256 = item.optString("sha256", "").trim().lowercase()
            val size = item.optLong("size", -1L)
            files[path] = OtaCore.FileEntry(path = path, sha256 = sha256, size = size)
        }

        val manifest = OtaCore.Manifest(
            schemaVersion = schemaVersion,
            version = version,
            minNativeVersionCode = minNativeVersionCode,
            bundleHash = bundleHash,
            releaseId = releaseId,
            files = files,
        )
        val validationError = OtaCore.validateManifest(manifest)
        if (validationError != null) {
            throw IOException("manifest_invalid:$validationError")
        }
        return manifest
    }

    private fun serializeManifest(manifest: OtaCore.Manifest): String {
        val filesObj = JSONObject()
        for ((path, entry) in manifest.files) {
            filesObj.put(
                path,
                JSONObject().apply {
                    put("sha256", entry.sha256)
                    put("size", entry.size)
                },
            )
        }
        return JSONObject().apply {
            put("schemaVersion", manifest.schemaVersion)
            put("version", manifest.version)
            put("minNativeVersionCode", manifest.minNativeVersionCode)
            put("bundleHash", manifest.bundleHash)
            put("releaseId", manifest.releaseId)
            put("files", filesObj)
        }.toString()
    }

    private fun scanBlobSizes(ctx: Context): Map<String, Long> {
        val dir = blobsDir(ctx)
        val list = dir.listFiles() ?: return emptyMap()
        val result = HashMap<String, Long>(list.size)
        for (f in list) {
            if (f.isFile && OtaCore.isValidSha256(f.name)) {
                result[f.name] = f.length()
            }
        }
        return result
    }

    private fun copyBuiltInAssetToBlob(ctx: Context, entry: OtaCore.FileEntry, blobFile: File): Boolean {
        val partFile = File(tmpDir(ctx), "asset_${entry.sha256}_${System.nanoTime()}.part")
        return try {
            ctx.assets.open("public/${entry.path}").use { input ->
                val (digestHex, bytesWritten) = streamAndHashToFile(input, partFile, null)
                if (digestHex != entry.sha256 || bytesWritten != entry.size) {
                    partFile.delete()
                    return false
                }
            }
            promotePartToBlob(partFile, blobFile)
            true
        } catch (_: Exception) {
            partFile.delete()
            false
        }
    }

    private fun downloadFileToBlob(
        ctx: Context,
        origin: String,
        entry: OtaCore.FileEntry,
        blobFile: File,
        onBytes: (Long) -> Unit,
    ) {
        val urlStr = OtaCore.buildFileUrl(origin, entry.path)
        val partFile = File(tmpDir(ctx), "dl_${entry.sha256}_${System.nanoTime()}.part")
        val conn = openHttpConnection(urlStr)
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IOException("file_http_${code}:${entry.path}")
            }
            val (digestHex, bytesWritten) = conn.inputStream.use { input ->
                streamAndHashToFile(input, partFile, onBytes)
            }
            if (bytesWritten != entry.size) {
                throw IOException("file_size_mismatch:${entry.path}:$bytesWritten!=${entry.size}")
            }
            if (digestHex != entry.sha256) {
                throw IOException("file_sha256_mismatch:${entry.path}")
            }
            promotePartToBlob(partFile, blobFile)
        } catch (e: Exception) {
            partFile.delete()
            throw e
        } finally {
            conn.disconnect()
        }
    }

    private fun streamAndHashToFile(
        input: InputStream,
        dest: File,
        onBytes: ((Long) -> Unit)?,
    ): Pair<String, Long> {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(BUFFER_SIZE)
        var total = 0L
        FileOutputStream(dest).use { out ->
            while (true) {
                val read = input.read(buf)
                if (read == -1) break
                md.update(buf, 0, read)
                out.write(buf, 0, read)
                total += read
                onBytes?.invoke(read.toLong())
            }
            out.flush()
        }
        return Pair(OtaCore.bytesToHex(md.digest()), total)
    }

    private fun promotePartToBlob(partFile: File, blobFile: File) {
        if (blobFile.exists()) {
            partFile.delete()
            return
        }
        if (!partFile.renameTo(blobFile)) {
            copyFile(partFile, blobFile)
            partFile.delete()
        }
    }

    private fun linkOrCopyFile(sourceBlob: File, targetFile: File) {
        if (targetFile.exists()) targetFile.delete()
        try {
            Os.link(sourceBlob.absolutePath, targetFile.absolutePath)
        } catch (_: Exception) {
            copyFile(sourceBlob, targetFile)
        }
    }

    private fun copyFile(src: File, dst: File) {
        FileInputStream(src).use { input ->
            FileOutputStream(dst).use { out ->
                val buf = ByteArray(BUFFER_SIZE)
                while (true) {
                    val read = input.read(buf)
                    if (read == -1) break
                    out.write(buf, 0, read)
                }
                out.flush()
            }
        }
    }

    private fun copyDirectory(src: File, dst: File) {
        ensureDir(dst)
        val children = src.listFiles() ?: return
        for (child in children) {
            val target = File(dst, child.name)
            if (child.isDirectory) {
                copyDirectory(child, target)
            } else {
                linkOrCopyFile(child, target)
            }
        }
    }

    private fun openHttpConnection(urlStr: String): HttpURLConnection {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            instanceFollowRedirects = true
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            useCaches = false
            setRequestProperty("Cache-Control", "no-cache")
            setRequestProperty("Pragma", "no-cache")
        }
        return conn
    }

    private fun readLimitedBytes(input: InputStream, maxBytes: Long): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0L
        while (true) {
            val read = input.read(buf)
            if (read == -1) break
            total += read
            if (total > maxBytes) {
                throw IOException("response_too_large")
            }
            out.write(buf, 0, read)
        }
        return out.toByteArray()
    }

    private fun scheduleGc(ctx: Context) {
        gcExecutor.execute {
            runCatching { runGc(ctx) }.onFailure { Log.w(TAG, "OTA GC failed", it) }
        }
    }

    private fun runGc(ctx: Context) {
        if (downloadInFlight.get()) return
        val p = prefs(ctx)
        val keepReleases = setOfNotNull(
            p.getString(KEY_ACTIVE_RELEASE_ID, null),
            p.getString(KEY_PREV_RELEASE_ID, null),
            p.getString(KEY_STAGED_RELEASE_ID, null),
            p.getString(KEY_PENDING_RELEASE_ID, null),
        ).filter { it.isNotBlank() }.toSet()

        val relRoot = releasesDir(ctx)
        val keepBlobs = HashSet<String>()

        relRoot.listFiles()?.forEach { dir ->
            if (!dir.isDirectory) {
                dir.delete()
                return@forEach
            }
            if (dir.name !in keepReleases) {
                deleteRecursivelyQuietly(dir)
            } else {
                val mf = File(dir, OtaCore.MANIFEST_FILENAME)
                if (mf.isFile) {
                    runCatching {
                        val parsed = parseManifestJson(mf.readText(StandardCharsets.UTF_8))
                        for (entry in parsed.files.values) {
                            keepBlobs.add(entry.sha256)
                        }
                    }
                }
            }
        }

        // Only sweep blobs if we have an exact reference set (avoid deleting if a kept release manifest failed to parse)
        if (keepReleases.isEmpty() || keepBlobs.isNotEmpty()) {
            blobsDir(ctx).listFiles()?.forEach { blob ->
                if (!blob.isFile || blob.name !in keepBlobs) {
                    blob.delete()
                }
            }
        }

        deleteRecursivelyQuietly(tmpDir(ctx))
    }

    private fun ensureDir(dir: File) {
        if (!dir.exists() && !dir.mkdirs() && !dir.isDirectory) {
            throw IOException("mkdirs_failed:${dir.absolutePath}")
        }
    }

    private fun deleteRecursivelyQuietly(file: File) {
        runCatching {
            if (file.exists()) {
                file.deleteRecursively()
            }
        }
    }
}
