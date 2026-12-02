package app.pickday.journal

import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Capacitor plugin exposing Pickday's EdgeOne incremental OTA hot-updater on Android.
 */
@CapacitorPlugin(name = "PickdayOta")
class OtaUpdaterPlugin : Plugin() {

    private val worker: ExecutorService = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun getStatus(call: PluginCall) {
        val ctx = context ?: run {
            call.reject("missing_context")
            return
        }
        try {
            call.resolve(OtaManager.getStatus(ctx))
        } catch (e: Exception) {
            call.reject(e.message ?: "status_failed")
        }
    }

    @PluginMethod
    fun checkUpdate(call: PluginCall) {
        val ctx = context?.applicationContext ?: run {
            call.reject("missing_context")
            return
        }
        val origin = call.getString("origin")
        val force = call.getBoolean("force", false) == true

        worker.execute {
            try {
                val res = OtaManager.checkUpdate(ctx, origin, force)
                call.resolve(res)
            } catch (e: Exception) {
                Log.w(TAG, "checkUpdate failed", e)
                call.reject(e.message ?: "check_failed")
            }
        }
    }

    @PluginMethod
    fun downloadUpdate(call: PluginCall) {
        val ctx = context?.applicationContext ?: run {
            call.reject("missing_context")
            return
        }
        val origin = call.getString("origin")
        val force = call.getBoolean("force", false) == true

        worker.execute {
            try {
                val res = OtaManager.downloadUpdate(ctx, origin, force) { progress ->
                    val payload = JSObject().apply {
                        put("phase", progress.phase)
                        put("completedFiles", progress.completedFiles)
                        put("totalFiles", progress.totalFiles)
                        put("downloadedBytes", progress.downloadedBytes)
                        put("totalDownloadBytes", progress.totalDownloadBytes)
                        put("percent", progress.percent)
                    }
                    notifyListeners("otaProgress", payload)
                }
                call.resolve(res)
            } catch (e: Exception) {
                Log.w(TAG, "downloadUpdate failed", e)
                call.reject(e.message ?: "download_failed")
            }
        }
    }

    @PluginMethod
    fun applyUpdate(call: PluginCall) {
        val ctx = context?.applicationContext ?: run {
            call.reject("missing_context")
            return
        }
        val currentBridge = bridge ?: run {
            call.reject("missing_bridge")
            return
        }
        try {
            val res = OtaManager.applyUpdate(ctx, currentBridge)
            call.resolve(res)
        } catch (e: Exception) {
            Log.w(TAG, "applyUpdate failed", e)
            call.reject(e.message ?: "apply_failed")
        }
    }

    @PluginMethod
    fun notifyReady(call: PluginCall) {
        val ctx = context?.applicationContext ?: run {
            call.reject("missing_context")
            return
        }
        try {
            val res = OtaManager.notifyReady(ctx)
            call.resolve(res)
        } catch (e: Exception) {
            Log.w(TAG, "notifyReady failed", e)
            call.reject(e.message ?: "notify_ready_failed")
        }
    }

    @PluginMethod
    fun resetToBuiltIn(call: PluginCall) {
        val ctx = context?.applicationContext ?: run {
            call.reject("missing_context")
            return
        }
        val currentBridge = bridge ?: run {
            call.reject("missing_bridge")
            return
        }
        try {
            val res = OtaManager.resetToBuiltIn(ctx, currentBridge)
            call.resolve(res)
        } catch (e: Exception) {
            Log.w(TAG, "resetToBuiltIn failed", e)
            call.reject(e.message ?: "reset_failed")
        }
    }

    override fun handleOnDestroy() {
        worker.shutdown()
        super.handleOnDestroy()
    }

    companion object {
        private const val TAG = "PickdayOtaPlugin"
    }
}
