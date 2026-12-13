package app.pickday.journal.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import java.util.concurrent.ConcurrentHashMap

/** Both launcher components use the same worker as the Capacitor sync bridge. */
abstract class JournalWidgetProvider(private val isFrame: Boolean) : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            WidgetIconMapper.ACTION_CYCLE_MEMORY -> {
                val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
                if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return
                // Each tap advances exactly one instance, including rapid successive taps.
                dispatch(context) { WidgetRefreshScheduler.updateInstances(it, isFrame, intArrayOf(id), cycle = true) }
            }
            WidgetRefreshScheduler.ACTION_MIDNIGHT_REFRESH,
            Intent.ACTION_DATE_CHANGED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            -> dispatch(context, "all") { WidgetRefreshScheduler.updateAllProviders(it) }
            else -> super.onReceive(context, intent)
        }
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        if (ids.isEmpty()) return
        dispatch(context, "update:$isFrame:${ids.joinToString()}") {
            WidgetRefreshScheduler.updateInstances(it, isFrame, ids)
            // The first update follows enablement. Both providers share one midnight alarm.
            WidgetRefreshScheduler.ensureMidnightRefreshState(it)
        }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        // Read the latest system options on the worker so drag-resizes don't queue stale sizes.
        dispatch(context, "size:$id") { WidgetRefreshScheduler.updateInstances(it, isFrame, intArrayOf(id)) }
    }

    override fun onDeleted(context: Context, ids: IntArray) {
        dispatch(context) { app -> ids.forEach { WidgetPrefsStore.clearMemoryCursor(app, it) } }
    }

    override fun onDisabled(context: Context) {
        dispatch(context, "alarm") { WidgetRefreshScheduler.ensureMidnightRefreshState(it) }
    }

    private fun dispatch(context: Context, key: String? = null, task: (Context) -> Unit) {
        if (key != null && !queued.add(key)) return
        val pending = goAsync()
        val app = context.applicationContext
        WidgetRefreshScheduler.executor.execute {
            // Events arriving while drawing get one more pass with the latest state.
            if (key != null) queued.remove(key)
            try {
                task(app)
            } catch (error: Exception) {
                Log.w("PickdayWidget", "Widget refresh failed", error)
            } finally {
                pending?.finish()
            }
        }
    }

    private companion object {
        val queued: MutableSet<String> = ConcurrentHashMap.newKeySet()
    }
}
