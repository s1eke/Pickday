package app.pickday.journal

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

// Capacitor 先注册内置插件，再按名称注册应用插件。仅保留查询，关闭从 JS 切换及保存资源路径的入口。
@CapacitorPlugin(name = "WebView")
class BundledWebViewPlugin : Plugin() {
    @PluginMethod
    fun getServerBasePath(call: PluginCall) {
        call.resolve(JSObject().apply { put("path", bridge.serverBasePath) })
    }
}
