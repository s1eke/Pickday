package app.pickday.journal

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.Calendar

/**
 * Daily local reminder receiver for Pickday (拾光).
 * Shows a warm local notification and schedules the next day's reminder without requiring exact alarm permission.
 */
class ReminderReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context?, intent: Intent?) {
        if (context == null || intent == null) {
            return
        }
        val action = intent.action
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val enabled = prefs.getBoolean(KEY_ENABLED, false)
        val hour = clamp(prefs.getInt(KEY_HOUR, DEFAULT_HOUR), 0, 23)
        val minute = clamp(prefs.getInt(KEY_MINUTE, DEFAULT_MINUTE), 0, 59)

        when (action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            -> {
                if (enabled) {
                    ensureNotificationChannel(context)
                    scheduleNext(context, hour, minute, false)
                }
            }
            ACTION_DAILY_REMINDER -> {
                if (enabled) {
                    showNotification(context)
                    scheduleNext(context, hour, minute, true)
                }
            }
        }
    }

    private fun showNotification(context: Context) {
        ensureNotificationChannel(context)

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            Log.d(TAG, "Skipping reminder notification: POST_NOTIFICATIONS not granted")
            return
        }

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            action = "app.pickday.journal.REMINDER_OPEN"
            putExtra(MainActivity.EXTRA_PICKDAY_ACTION, "today")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
        }

        val contentIntent = PendingIntent.getActivity(
            context,
            REQUEST_CODE_OPEN,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val message = "今天遇到什么小确幸了吗？拍一张贴进手账吧"
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("拾光提醒")
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setColor(0xFFE58F6B.toInt())
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(contentIntent)

        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build())
        } catch (se: SecurityException) {
            Log.w(TAG, "Notification permission denied when posting reminder", se)
        } catch (t: Throwable) {
            Log.w(TAG, "Failed to post reminder notification", t)
        }
    }

    companion object {
        private const val TAG = "PickdayReminder"
        const val PREFS_NAME = "pickday_reminder_prefs"
        const val KEY_ENABLED = "enabled"
        const val KEY_HOUR = "hour"
        const val KEY_MINUTE = "minute"
        const val DEFAULT_HOUR = 21
        const val DEFAULT_MINUTE = 0

        const val CHANNEL_ID = "pickday_daily_reminder"
        const val CHANNEL_NAME = "每日拾光提醒"
        const val ACTION_DAILY_REMINDER = "app.pickday.journal.ACTION_DAILY_REMINDER"

        private const val REQUEST_CODE_ALARM = 41001
        private const val REQUEST_CODE_OPEN = 41002
        private const val NOTIFICATION_ID = 41003

        fun clamp(value: Int, min: Int, max: Int): Int = value.coerceIn(min, max)

        fun ensureNotificationChannel(context: Context?) {
            if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                return
            }
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "每天定时提醒记录生活里的小确幸"
            }
            manager.createNotificationChannel(channel)
        }

        fun scheduleNext(context: Context?, hour: Int, minute: Int, forceNextDay: Boolean) {
            if (context == null) {
                return
            }
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return

            val safeHour = clamp(hour, 0, 23)
            val safeMinute = clamp(minute, 0, 59)

            val now = System.currentTimeMillis()
            val cal = Calendar.getInstance().apply {
                timeInMillis = now
                set(Calendar.HOUR_OF_DAY, safeHour)
                set(Calendar.MINUTE, safeMinute)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }

            val minFuture = if (forceNextDay) now + 60_000L else now + 5_000L
            if (cal.timeInMillis <= minFuture) {
                cal.add(Calendar.DAY_OF_YEAR, 1)
            }

            val pi = buildAlarmPendingIntent(
                context,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            ) ?: return

            val triggerAt = cal.timeInMillis
            try {
                alarmManager.cancel(pi)
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            } catch (primaryErr: Throwable) {
                Log.w(TAG, "Primary alarm scheduling failed, falling back to inexact repeating", primaryErr)
                try {
                    alarmManager.setInexactRepeating(AlarmManager.RTC_WAKEUP, triggerAt, AlarmManager.INTERVAL_DAY, pi)
                } catch (fallbackErr: Throwable) {
                    Log.w(TAG, "Fallback alarm scheduling failed", fallbackErr)
                }
            }
        }

        fun cancel(context: Context?) {
            if (context == null) {
                return
            }
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val pi = buildAlarmPendingIntent(
                context,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            ) ?: return

            alarmManager?.let { manager ->
                runCatching { manager.cancel(pi) }
            }
            pi.cancel()
        }

        private fun buildAlarmPendingIntent(context: Context, flags: Int): PendingIntent? {
            val intent = Intent(context, ReminderReceiver::class.java).apply {
                action = ACTION_DAILY_REMINDER
            }
            return PendingIntent.getBroadcast(context, REQUEST_CODE_ALARM, intent, flags)
        }
    }
}
