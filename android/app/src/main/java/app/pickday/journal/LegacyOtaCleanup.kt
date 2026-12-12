package app.pickday.journal

import android.content.Context
import android.util.Log
import com.getcapacitor.plugin.WebView as CapWebView
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.util.concurrent.Executor

internal object LegacyOtaCleanup {
    private const val OLD_CACHE = "pickday_ota"

    fun prepare(context: Context, worker: Executor) {
        val prefs = context.getSharedPreferences(CapWebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.contains(CapWebView.CAP_SERVER_PATH)) {
            // apply 立即更新进程内状态，Bridge 在同一进程中读取。保留其他 WebView 设置和手账数据。
            prefs.edit().remove(CapWebView.CAP_SERVER_PATH).apply()
        }
        context.deleteSharedPreferences("PickdayOtaPrefs")

        // 旧资源已无法启动。大模型与多版本缓存放到后台清理，失败时下次启动再试。
        val files = context.filesDir.toPath()
        if (Files.exists(files.resolve(OLD_CACHE), LinkOption.NOFOLLOW_LINKS)) {
            worker.execute {
                try {
                    deleteCache(files)
                } catch (e: Exception) {
                    Log.w("LegacyOtaCleanup", "Unable to remove unused web assets", e)
                }
            }
        }
    }

    fun deleteCache(filesDir: Path) {
        // 只删除固定子目录，不使用旧偏好中的路径。Files.walk 默认不跟随符号链接。
        val cache = filesDir.resolve(OLD_CACHE)
        if (!Files.exists(cache, LinkOption.NOFOLLOW_LINKS)) return
        Files.walk(cache).use { paths ->
            paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
        }
    }
}
