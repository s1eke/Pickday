package app.pickday.journal

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.webkit.MimeTypeMap
import android.webkit.WebView
import android.widget.Toast
import app.pickday.journal.widget.WidgetDeepLink
import app.pickday.journal.widget.WidgetFormatters
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeActivity
import com.getcapacitor.ServerPath
import com.getcapacitor.WebViewListener
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : BridgeActivity() {

    private val shareExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val pendingSharedPaths = mutableListOf<String>()
    private var pendingWidgetLink: WidgetDeepLink? = null
    private var webViewPageLoaded = false
    private var lastHandledShareIntent: Intent? = null
    private var lastHandledWidgetIntent: Intent? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // Capacitor 会在 super.onCreate 中读取旧的持久路径。每次启动都只加载 APK 内置资源。
        LegacyOtaCleanup.prepare(applicationContext, shareExecutor)
        bridgeBuilder.setServerPath(ServerPath(ServerPath.PathType.ASSET_PATH, Bridge.DEFAULT_WEB_ASSET_DIR))
        registerPlugin(BundledWebViewPlugin::class.java)
        registerPlugin(SubjectCutoutPlugin::class.java)
        registerPlugin(ReminderPlugin::class.java)
        registerPlugin(WidgetSyncPlugin::class.java)
        super.onCreate(savedInstanceState)

        bridge?.addWebViewListener(
            object : WebViewListener() {
                override fun onPageLoaded(webView: WebView?) {
                    val url = webView?.url
                    if (url.isNullOrEmpty() || url == "about:blank") {
                        return
                    }
                    runOnUiThread {
                        webViewPageLoaded = true
                        dispatchPendingSharedPaths()
                        dispatchPendingWidgetAction()
                    }
                }
            },
        )

        handleShareIntent(intent)
        handleWidgetActionIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
        handleWidgetActionIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        if (webViewPageLoaded) {
            if (pendingSharedPaths.isNotEmpty()) {
                dispatchPendingSharedPaths()
            }
            if (pendingWidgetLink != null) {
                dispatchPendingWidgetAction()
            }
        }
    }

    override fun onDestroy() {
        shareExecutor.shutdown()
        super.onDestroy()
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent == null || intent === lastHandledShareIntent) {
            return
        }
        val action = intent.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) {
            return
        }
        val type = intent.type
        if (type == null || (!type.startsWith("image/") && type != "*/*")) {
            return
        }

        val uris = extractImageUris(intent, action)
        if (uris.isEmpty()) {
            return
        }
        lastHandledShareIntent = intent

        val cappedUris = uris.take(MAX_SHARED_IMAGES)
        if (uris.size > cappedUris.size) {
            Toast.makeText(this, getString(R.string.share_limit, MAX_SHARED_IMAGES), Toast.LENGTH_LONG).show()
        }
        shareExecutor.execute {
            val copiedPaths = copySharedUrisToCache(cappedUris)
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                val skipped = cappedUris.size - copiedPaths.size
                if (skipped > 0) {
                    Toast.makeText(this, getString(R.string.share_failed, skipped), Toast.LENGTH_LONG).show()
                }
                pendingSharedPaths.addAll(copiedPaths)
                dispatchPendingSharedPaths()
            }
        }
    }

    private fun extractImageUris(intent: Intent, action: String): List<Uri> {
        // EXTRA_STREAM 和 ClipData 有时只部分重叠。合并去重，并多保留一项供超量提示。
        val result = linkedSetOf<Uri>()
        when (action) {
            Intent.ACTION_SEND -> {
                val single = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                if (single != null) {
                    result.add(single)
                }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val multiple = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                if (multiple != null) {
                    for (uri in multiple) {
                        if (uri != null) result.add(uri)
                        if (result.size > MAX_SHARED_IMAGES) break
                    }
                }
            }
        }

        // 部分第三方相册通过 ClipData 传递共享图片 URI
        val clipData = intent.clipData
        if (clipData != null && result.size <= MAX_SHARED_IMAGES) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i)?.uri?.let { result.add(it) }
                if (result.size > MAX_SHARED_IMAGES) break
            }
        }

        return result.toList()
    }

    private fun copySharedUrisToCache(uris: List<Uri>): List<String> {
        val outPaths = mutableListOf<String>()
        val targetCacheDir = File(cacheDir, SHARED_DIR_NAME)
        if (!targetCacheDir.exists() && !targetCacheDir.mkdirs()) {
            Log.w(TAG, "Failed to create shared_imports cache directory")
            return outPaths
        }
        cleanupOldCacheFiles(targetCacheDir)

        val resolver = contentResolver
        val now = System.currentTimeMillis()
        var idx = 0
        for (uri in uris) {
            val mime = runCatching { resolver.getType(uri) }.getOrNull()
            if (mime != null && !mime.startsWith("image/")) {
                continue
            }

            val ext = resolveExtension(mime)
            val filename = "shared_${now}_${UUID.randomUUID().toString().substring(0, 8)}_${idx}.$ext"
            idx++
            val destFile = File(targetCacheDir, filename)
            var ok = false

            try {
                resolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(destFile).use { output ->
                        val buffer = ByteArray(COPY_BUFFER_SIZE)
                        var total = 0L
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            total += read
                        }
                        output.flush()
                        ok = total > 0L
                    }
                } ?: continue
            } catch (e: Exception) {
                Log.w(TAG, "Failed to copy shared URI: $uri", e)
            }

            if (ok) {
                outPaths.add(destFile.absolutePath)
            } else if (destFile.exists()) {
                // 清理失败或空文件
                destFile.delete()
            }
        }
        return outPaths
    }

    private fun cleanupOldCacheFiles(cacheDir: File) {
        val files = cacheDir.listFiles() ?: return
        val cutoff = System.currentTimeMillis() - CACHE_TTL_MS
        for (file in files) {
            if (file.isFile && file.lastModified() < cutoff) {
                file.delete()
            }
        }
    }

    private fun resolveExtension(mime: String?): String {
        val ext = mime?.let {
            MimeTypeMap.getSingleton().getExtensionFromMimeType(it.lowercase(Locale.US))
        }
        return if (ext != null && EXTENSION_REGEX.matches(ext)) ext else "jpg"
    }

    private fun dispatchPendingSharedPaths() {
        if (pendingSharedPaths.isEmpty() || !webViewPageLoaded) {
            return
        }
        val currentBridge = bridge ?: return
        if (currentBridge.webView == null) {
            return
        }

        val batch = pendingSharedPaths.toList()
        pendingSharedPaths.clear()

        val jsonArray = JSONArray().apply {
            batch.forEach(::put)
        }

        val js = "(function(paths){" +
            "window.__PICKDAY_SHARED_PATHS__=(window.__PICKDAY_SHARED_PATHS__||[]).concat(paths);" +
            "window.dispatchEvent(new CustomEvent('pickday:shared-images',{detail:paths}));" +
            "})($jsonArray);"

        currentBridge.eval(js, null)
    }

    private fun handleWidgetActionIntent(intent: Intent?) {
        if (intent == null || intent === lastHandledWidgetIntent) {
            return
        }
        val rawAction = intent.getStringExtra(EXTRA_PICKDAY_ACTION)
        val rawDate = intent.getStringExtra(EXTRA_PICKDAY_DATE)
        val link = WidgetFormatters.parseWidgetDeepLink(rawAction, rawDate) ?: return

        lastHandledWidgetIntent = intent
        // Consume both extras immediately so Recents resume never replays stale widget actions
        intent.removeExtra(EXTRA_PICKDAY_ACTION)
        intent.removeExtra(EXTRA_PICKDAY_DATE)

        pendingWidgetLink = link
        runOnUiThread { dispatchPendingWidgetAction() }
    }

    private fun dispatchPendingWidgetAction() {
        val link = pendingWidgetLink ?: return
        if (!webViewPageLoaded) {
            return
        }
        val currentBridge = bridge ?: return
        if (currentBridge.webView == null) {
            return
        }

        pendingWidgetLink = null

        val payload = JSONObject().apply {
            put("action", link.action)
            if (!link.date.isNullOrBlank()) {
                put("date", link.date)
            }
        }

        val js = "(function(act){" +
            "window.__PICKDAY_WIDGET_ACTION__=act;" +
            "window.dispatchEvent(new CustomEvent('pickday:widget-action',{detail:act}));" +
            "})($payload);"

        currentBridge.eval(js, null)
    }

    companion object {
        const val EXTRA_PICKDAY_ACTION = "pickday_action"
        const val EXTRA_PICKDAY_DATE = "pickday_date"
        private const val TAG = "PickdayShare"
        private const val SHARED_DIR_NAME = "shared_imports"
        // 按顺序流式复制，最多接收 4 批；每批 6 张由编辑器管理。
        private const val MAX_SHARED_IMAGES = 24
        private const val CACHE_TTL_MS = 24L * 60L * 60L * 1000L
        private const val COPY_BUFFER_SIZE = 16 * 1024
        private val EXTENSION_REGEX = Regex("[a-z0-9]{2,5}")
    }
}
