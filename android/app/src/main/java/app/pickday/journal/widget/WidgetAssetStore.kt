package app.pickday.journal.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.Log
import java.io.File
import java.io.FileOutputStream

/**
 * Atomic, crash-safe internal file store (`filesDir/widget_cache/`) for widget sticker & page thumbnail assets.
 * Enforces strict key validation, byte caps, orphan pruning, immediate privacy purge, and bounded Bitmap decoding.
 */
object WidgetAssetStore {
    private const val TAG = "PickdayWidgetAsset"
    private const val CACHE_DIR_NAME = "widget_cache"
    private const val TMP_SUFFIX = ".tmp"

    fun cacheDir(context: Context): File = File(context.filesDir, CACHE_DIR_NAME)

    fun listCachedKeys(context: Context): List<String> {
        val dir = cacheDir(context)
        if (!dir.exists() || !dir.isDirectory) return emptyList()
        val files = dir.listFiles() ?: return emptyList()
        val keys = ArrayList<String>(files.size)
        for (f in files) {
            if (!f.isFile || f.length() <= 0L) continue
            val name = f.name
            if (name.endsWith(TMP_SUFFIX)) continue
            val safe = WidgetFormatters.sanitizeAssetKey(name) ?: continue
            keys.add(safe)
        }
        keys.sort()
        return keys
    }

    fun saveBase64Asset(context: Context, rawKey: String?, base64: String?): Boolean {
        val key = WidgetFormatters.sanitizeAssetKey(rawKey) ?: return false
        if (base64.isNullOrBlank()) return false
        val bytes = try {
            val cleaned = base64.substringAfter("base64,", base64).trim()
            Base64.decode(cleaned, Base64.DEFAULT)
        } catch (t: Throwable) {
            Log.w(TAG, "Invalid base64 for asset key=$key", t)
            return false
        }
        if (bytes.isEmpty() || bytes.size > WidgetIpcBudget.MAX_ASSET_UPLOAD_BYTES) {
            Log.w(TAG, "Rejecting asset key=$key size=${bytes.size}")
            return false
        }
        // Verify it is actually a decodable image before committing to disk
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            Log.w(TAG, "Rejecting undecodable image asset key=$key")
            return false
        }
        return saveBytesAtomic(context, key, bytes)
    }

    fun saveBytesAtomic(context: Context, key: String, bytes: ByteArray): Boolean {
        val safeKey = WidgetFormatters.sanitizeAssetKey(key) ?: return false
        if (bytes.isEmpty() || bytes.size > WidgetIpcBudget.MAX_ASSET_UPLOAD_BYTES) return false
        val dir = cacheDir(context)
        if (!dir.exists() && !dir.mkdirs()) {
            Log.w(TAG, "Failed to create widget_cache dir")
            return false
        }
        val target = File(dir, safeKey)
        val tmp = File(dir, "$safeKey$TMP_SUFFIX")
        return try {
            FileOutputStream(tmp).use { out ->
                out.write(bytes)
                out.flush()
                runCatching { out.fd.sync() }
            }
            if (target.exists() && !tmp.renameTo(target)) {
                target.delete()
                if (!tmp.renameTo(target)) {
                    tmp.delete()
                    return false
                }
            } else if (!target.exists() && !tmp.renameTo(target)) {
                tmp.delete()
                return false
            }
            true
        } catch (t: Throwable) {
            Log.w(TAG, "Failed atomic write for asset key=$safeKey", t)
            runCatching { tmp.delete() }
            false
        }
    }

    fun pruneExcept(context: Context, keepKeys: Set<String>) {
        val dir = cacheDir(context)
        if (!dir.exists() || !dir.isDirectory) return
        val files = dir.listFiles() ?: return
        for (f in files) {
            if (!f.isFile) continue
            val name = f.name
            if (name.endsWith(TMP_SUFFIX) || name !in keepKeys) {
                runCatching { f.delete() }
            }
        }
    }

    fun purgeAll(context: Context) {
        val dir = cacheDir(context)
        if (!dir.exists() || !dir.isDirectory) return
        val files = dir.listFiles() ?: return
        for (f in files) {
            runCatching { f.delete() }
        }
    }

    fun decodeBitmapSafe(
        context: Context,
        rawKey: String?,
        maxSidePx: Int = WidgetIpcBudget.MAX_ASSET_DECODE_SIDE_PX,
    ): Bitmap? {
        val key = WidgetFormatters.sanitizeAssetKey(rawKey) ?: return null
        val file = File(cacheDir(context), key)
        if (!file.exists() || !file.isFile || file.length() <= 0L) return null

        return runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            val w = bounds.outWidth
            val h = bounds.outHeight
            if (w <= 0 || h <= 0) return@runCatching null

            var sampleSize = 1
            while ((w / sampleSize) > maxSidePx || (h / sampleSize) > maxSidePx) {
                sampleSize *= 2
            }

            val opts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            BitmapFactory.decodeFile(file.absolutePath, opts)
        }.onFailure { err ->
            Log.w(TAG, "Safe decode failed for widget asset key=$key", err)
        }.getOrNull()
    }
}
