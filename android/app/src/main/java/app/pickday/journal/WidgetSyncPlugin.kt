package app.pickday.journal

import android.content.Context
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Capacitor plugin that syncs Pickday journal summary state to Android home screen widgets.
 */
@CapacitorPlugin(name = "PickdayWidget")
class WidgetSyncPlugin : Plugin() {

    @PluginMethod
    fun syncState(call: PluginCall) {
        val ctx = context ?: run {
            call.reject("missing_context")
            return
        }
        val streak = maxOf(0, call.getInt("streak", 0) ?: 0)
        val todayRecorded = call.getBoolean("todayRecorded", false) == true
        val rawSnippet = call.getString("todaySnippet", "").orEmpty().trim()
        val snippet = if (rawSnippet.length > MAX_SNIPPET_LENGTH) {
            "${rawSnippet.substring(0, MAX_SNIPPET_LENGTH)}…"
        } else {
            rawSnippet
        }
        val totalPages = maxOf(0, call.getInt("totalPages", 0) ?: 0)

        val prefs = ctx.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putInt(PickdayWidgetProvider.KEY_STREAK, streak)
            .putBoolean(PickdayWidgetProvider.KEY_TODAY_RECORDED, todayRecorded)
            .putString(PickdayWidgetProvider.KEY_TODAY_SNIPPET, snippet)
            .putString(PickdayWidgetProvider.KEY_TODAY_DATE, PickdayWidgetProvider.todayDateString())
            .putInt(PickdayWidgetProvider.KEY_TOTAL_PAGES, totalPages)
            .apply()

        PickdayWidgetProvider.updateAllWidgets(ctx)

        val ret = JSObject().apply {
            put("ok", true)
        }
        call.resolve(ret)
    }

    companion object {
        private const val MAX_SNIPPET_LENGTH = 80
    }
}
