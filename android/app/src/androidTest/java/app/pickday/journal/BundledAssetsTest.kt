package app.pickday.journal

import android.content.Context
import android.net.Uri
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.Bridge
import com.getcapacitor.plugin.WebView as CapWebView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class BundledAssetsTest {
    @Test
    fun ignoresRestoredServerPathEvenWhenApkVersionIsUnchanged() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val web = app.getSharedPreferences(CapWebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE)
        ActivityScenario.launch(MainActivity::class.java).use { activity ->
            // 重建前写入仍存在的目录，覆盖同版本恢复的情况。不能因旧路径删除这个目录。
            val other = app.cacheDir
            web.edit().putString(CapWebView.CAP_SERVER_PATH, other.absolutePath).commit()
            app.getSharedPreferences("PickdayOtaPrefs", Context.MODE_PRIVATE)
                .edit().putString("staged_release_id", "legacy").commit()
            activity.recreate()
            activity.onActivity { current ->
                val bridge = current.bridge
                assertEquals(Bridge.DEFAULT_WEB_ASSET_DIR, bridge.serverBasePath)
                assertNull(bridge.getPlugin("PickdayOta"))
                val plugin = bridge.getPlugin("WebView")
                assertEquals(BundledWebViewPlugin::class.java, plugin.pluginClass)
                val methods = plugin.methods.map { it.name }
                assertTrue("getServerBasePath" in methods)
                assertFalse(methods.any { it in setOf("setServerBasePath", "persistServerBasePath", "setServerAssetPath") })
                assertNull(plugin.instance.shouldOverrideLoad(Uri.EMPTY))
                assertFalse(web.contains(CapWebView.CAP_SERVER_PATH))
                assertTrue(app.getSharedPreferences("PickdayOtaPrefs", Context.MODE_PRIVATE).all.isEmpty())
                assertTrue(other.isDirectory)
            }
        }
    }
}
