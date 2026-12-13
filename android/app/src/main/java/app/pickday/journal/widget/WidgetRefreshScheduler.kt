package app.pickday.journal.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Log
import android.widget.RemoteViews
import app.pickday.journal.PickdayPolaroidWidgetProvider
import app.pickday.journal.PickdayWidgetProvider
import app.pickday.journal.R
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.Executor
import java.util.concurrent.Executors

/**
 * Publishes updates for both widgets on a single worker and maintains their shared midnight alarm.
 */
object WidgetRefreshScheduler {
    private const val TAG = "PickdayWidgetRefresh"
    const val ACTION_MIDNIGHT_REFRESH = "app.pickday.journal.WIDGET_MIDNIGHT_REFRESH"
    private const val REQUEST_CODE_MIDNIGHT = 43001

    // The plugin and receivers live in the same process. Keep writes, cursor changes and
    // publishing on this worker so a pre-lock render can't overtake a completed lock sync.
    internal val executor: Executor = Executors.newSingleThreadExecutor { Thread(it, "PickdayWidgets") }

    private fun activeIds(context: Context, manager: AppWidgetManager, isFrame: Boolean): IntArray {
        val provider = if (isFrame) PickdayPolaroidWidgetProvider::class.java else PickdayWidgetProvider::class.java
        return manager.getAppWidgetIds(ComponentName(context, provider)) ?: intArrayOf()
    }

    /** Runs inline on the widget worker. The sync bridge replies only after publishing both sizes. */
    fun updateAllProviders(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val desk = activeIds(context, manager, false)
        val frames = activeIds(context, manager, true)
        if (desk.isEmpty() && frames.isEmpty()) {
            cancelMidnightRefresh(context)
            return
        }
        val state = WidgetPrefsStore.loadState(context)
        val today = LocalDate.now()
        val deskUpdated = publish(context, manager, false, desk, state, today)
        val framesUpdated = publish(context, manager, true, frames, state, today)
        scheduleNextMidnight(context)
        // The bridge may cache the fingerprint on success. Report failures only after covering
        // every instance, so a failed render can't leave another instance showing private data.
        check(deskUpdated && framesUpdated) { "Incomplete widget update" }
    }

    internal fun updateInstances(context: Context, isFrame: Boolean, ids: IntArray, cycle: Boolean = false) {
        val manager = AppWidgetManager.getInstance(context)
        val installed = activeIds(context, manager, isFrame)
        // Ignore late messages for deleted IDs, including stale launcher click intents.
        val live = ids.filter { it in installed }.toIntArray()
        if (live.isEmpty()) return
        publish(context, manager, isFrame, live, WidgetPrefsStore.loadState(context), LocalDate.now(), cycle)
    }

    private fun publish(
        context: Context,
        manager: AppWidgetManager,
        isFrame: Boolean,
        ids: IntArray,
        state: WidgetSyncState,
        today: LocalDate,
        cycle: Boolean = false,
    ): Boolean {
        var complete = true
        for (id in ids) {
            try {
                val cursor = if (state.privacyLocked) 0 else WidgetPrefsStore.getMemoryCursor(context, id)
                var resolved = WidgetStateResolver.resolve(state, today, cursor)
                if (cycle && resolved.canCycleMemory) {
                    val next = WidgetStateResolver.nextMemoryCursor(cursor, resolved.memories.size)
                    resolved = WidgetStateResolver.resolve(state, today, next)
                }
                val views = WidgetViews.build(context, id, isFrame, manager.getAppWidgetOptions(id), resolved)
                manager.updateAppWidget(id, views)
                if (cycle && resolved.canCycleMemory) {
                    WidgetPrefsStore.setMemoryCursor(context, id, resolved.memoryIndex)
                }
            } catch (error: Exception) {
                complete = false
                Log.w(TAG, "Failed to publish widget $id", error)
                // A different layout forces reinflation instead of reusing a previous private bitmap.
                runCatching { manager.updateAppWidget(id, RemoteViews(context.packageName, R.layout.widget_placeholder)) }
                    .onFailure { Log.w(TAG, "Failed to clear widget $id", it) }
            }
        }
        return complete
    }

    internal fun ensureMidnightRefreshState(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        if (activeIds(context, manager, false).isNotEmpty() || activeIds(context, manager, true).isNotEmpty()) {
            scheduleNextMidnight(context)
        } else {
            cancelMidnightRefresh(context)
        }
    }

    private fun scheduleNextMidnight(context: Context) {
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
            // The same PendingIntent replaces any previous alarm without a cancellation gap.
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextMidnightMs, pi)
        } catch (primary: Throwable) {
            Log.w(TAG, "Primary midnight alarm failed, falling back to inexact set", primary)
            runCatching {
                alarmManager.set(AlarmManager.RTC_WAKEUP, nextMidnightMs, pi)
            }
        }
    }

    private fun cancelMidnightRefresh(context: Context) {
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
