package app.pickday.journal

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Android home screen widget provider for Pickday (拾光).
 * Displays streak/total pages, today's status & snippet, and quick entry points to today's page or capture.
 */
class PickdayWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context?, appWidgetManager: AppWidgetManager?, appWidgetIds: IntArray?) {
        if (context == null || appWidgetManager == null || appWidgetIds == null) {
            return
        }
        for (appWidgetId in appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId)
        }
    }

    companion object {
        const val PREFS_NAME = "pickday_widget_prefs"
        const val KEY_STREAK = "streak"
        const val KEY_TODAY_RECORDED = "todayRecorded"
        const val KEY_TODAY_SNIPPET = "todaySnippet"
        const val KEY_TODAY_DATE = "todayDate"
        const val KEY_TOTAL_PAGES = "totalPages"

        private const val ACTION_WIDGET_TODAY = "app.pickday.journal.WIDGET_ACTION_TODAY"
        private const val ACTION_WIDGET_CAPTURE = "app.pickday.journal.WIDGET_ACTION_CAPTURE"
        private const val REQUEST_CODE_TODAY = 42001
        private const val REQUEST_CODE_CAPTURE = 42002

        fun todayDateString(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

        fun updateAllWidgets(context: Context?) {
            if (context == null) {
                return
            }
            val manager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, PickdayWidgetProvider::class.java)
            val ids = manager.getAppWidgetIds(component)
            if (ids == null || ids.isEmpty()) {
                return
            }
            for (id in ids) {
                updateAppWidget(context, manager, id)
            }
        }

        private fun updateAppWidget(context: Context, manager: AppWidgetManager, appWidgetId: Int) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val streak = maxOf(0, prefs.getInt(KEY_STREAK, 0))
            val savedDate = prefs.getString(KEY_TODAY_DATE, "")
            val isSameDay = todayDateString() == savedDate
            val todayRecorded = isSameDay && prefs.getBoolean(KEY_TODAY_RECORDED, false)
            val snippet = if (isSameDay) prefs.getString(KEY_TODAY_SNIPPET, "").orEmpty().trim() else ""
            val totalPages = maxOf(0, prefs.getInt(KEY_TOTAL_PAGES, 0))

            val views = RemoteViews(context.packageName, R.layout.widget_pickday)

            val badgeText = when {
                streak > 0 -> "连续 $streak 天"
                totalPages > 0 -> "共 $totalPages 页"
                else -> "拾起微光"
            }
            views.setTextViewText(R.id.widget_badge, badgeText)

            if (todayRecorded) {
                views.setTextViewText(R.id.widget_status, "今天已记一笔")
                views.setTextViewText(
                    R.id.widget_snippet,
                    snippet.ifEmpty { "点开看看今天收藏的小确幸" },
                )
            } else {
                views.setTextViewText(R.id.widget_status, "今天还没有记录")
                views.setTextViewText(R.id.widget_snippet, "拍一张贴进手账，留住今天的小确幸")
            }

            views.setOnClickPendingIntent(
                R.id.widget_root,
                buildLaunchPendingIntent(context, ACTION_WIDGET_TODAY, "today", REQUEST_CODE_TODAY),
            )
            views.setOnClickPendingIntent(
                R.id.widget_capture_btn,
                buildLaunchPendingIntent(context, ACTION_WIDGET_CAPTURE, "capture", REQUEST_CODE_CAPTURE),
            )

            manager.updateAppWidget(appWidgetId, views)
        }

        private fun buildLaunchPendingIntent(
            context: Context,
            intentAction: String,
            pickdayAction: String,
            requestCode: Int,
        ): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                action = intentAction
                putExtra(MainActivity.EXTRA_PICKDAY_ACTION, pickdayAction)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
