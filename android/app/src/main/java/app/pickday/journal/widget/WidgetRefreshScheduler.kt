package app.pickday.journal.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.util.Log
import app.pickday.journal.PickdayPolaroidWidgetProvider
import app.pickday.journal.PickdayWidgetProvider
import java.time.LocalDate
import java.time.ZoneId

/**
 * Coordinates midnight rollover AlarmManager scheduling (non-exact, zero special permissions),
 * active-widget detection across both providers, and cross-provider refresh broadcasts.
 */
object WidgetRefreshScheduler {
    private const val TAG = "PickdayWidgetRefresh"
    const val ACTION_MIDNIGHT_REFRESH = "app.pickday.journal.WIDGET_MIDNIGHT_REFRESH"
    private const val REQUEST_CODE_MIDNIGHT = 43001

    fun isNightMode(context: Context): Boolean {
        val uiMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        return uiMode == Configuration.UI_MODE_NIGHT_YES
    }

    fun hasAnyActiveWidgets(context: Context): Boolean {
        val manager = AppWidgetManager.getInstance(context)
        val deskIds = manager.getAppWidgetIds(ComponentName(context, PickdayWidgetProvider::class.java))
        if (deskIds != null && deskIds.isNotEmpty()) return true
        val polaroidIds = manager.getAppWidgetIds(ComponentName(context, PickdayPolaroidWidgetProvider::class.java))
        return polaroidIds != null && polaroidIds.isNotEmpty()
    }

    fun updateAllProviders(context: Context?) {
        if (context == null) return
        PickdayWidgetProvider.updateAllWidgets(context)
        PickdayPolaroidWidgetProvider.updateAllWidgets(context)
        ensureMidnightRefreshState(context)
    }

    fun ensureMidnightRefreshState(context: Context?) {
        if (context == null) return
        if (hasAnyActiveWidgets(context)) {
            scheduleNextMidnight(context)
        } else {
            cancelMidnightRefresh(context)
        }
    }

    fun scheduleNextMidnight(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = buildMidnightPendingIntent(
            context,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        ) ?: return

        val nextMidnightMs = LocalDate.now()
            .plusDays(1)
            .atStartOfDay()
            .plusSeconds(5)
            .atZone(ZoneId.systemDefault())
            .toInstant()
            .toEpochMilli()

        try {
            alarmManager.cancel(pi)
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextMidnightMs, pi)
        } catch (primary: Throwable) {
            Log.w(TAG, "Primary midnight alarm failed, falling back to inexact set", primary)
            runCatching {
                alarmManager.set(AlarmManager.RTC_WAKEUP, nextMidnightMs, pi)
            }
        }
    }

    fun cancelMidnightRefresh(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val pi = buildMidnightPendingIntent(
            context,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
        ) ?: return
        alarmManager?.let { runCatching { it.cancel(pi) } }
        runCatching { pi.cancel() }
    }

    private fun buildMidnightPendingIntent(context: Context, flags: Int): PendingIntent? {
        val intent = Intent(context, PickdayWidgetProvider::class.java).apply {
            action = ACTION_MIDNIGHT_REFRESH
        }
        return PendingIntent.getBroadcast(context, REQUEST_CODE_MIDNIGHT, intent, flags)
    }
}
