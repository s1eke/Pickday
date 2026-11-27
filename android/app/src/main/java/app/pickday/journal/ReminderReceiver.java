package app.pickday.journal;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.util.Calendar;

/**
 * Daily local reminder receiver for Pickday (拾光).
 * Shows a warm local notification and schedules the next day's reminder without requiring exact alarm permission.
 */
public class ReminderReceiver extends BroadcastReceiver {

    private static final String TAG = "PickdayReminder";
    public static final String PREFS_NAME = "pickday_reminder_prefs";
    public static final String KEY_ENABLED = "enabled";
    public static final String KEY_HOUR = "hour";
    public static final String KEY_MINUTE = "minute";
    public static final int DEFAULT_HOUR = 21;
    public static final int DEFAULT_MINUTE = 0;

    public static final String CHANNEL_ID = "pickday_daily_reminder";
    public static final String CHANNEL_NAME = "每日拾光提醒";
    public static final String ACTION_DAILY_REMINDER = "app.pickday.journal.ACTION_DAILY_REMINDER";

    private static final int REQUEST_CODE_ALARM = 41001;
    private static final int REQUEST_CODE_OPEN = 41002;
    private static final int NOTIFICATION_ID = 41003;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) {
            return;
        }
        String action = intent.getAction();
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(KEY_ENABLED, false);
        int hour = clamp(prefs.getInt(KEY_HOUR, DEFAULT_HOUR), 0, 23);
        int minute = clamp(prefs.getInt(KEY_MINUTE, DEFAULT_MINUTE), 0, 59);

        if (
            Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action) ||
            Intent.ACTION_TIME_CHANGED.equals(action) ||
            Intent.ACTION_TIMEZONE_CHANGED.equals(action)
        ) {
            if (enabled) {
                ensureNotificationChannel(context);
                scheduleNext(context, hour, minute, false);
            }
            return;
        }

        if (!ACTION_DAILY_REMINDER.equals(action) || !enabled) {
            return;
        }

        showNotification(context);
        scheduleNext(context, hour, minute, true);
    }

    public static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    public static void ensureNotificationChannel(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("每天定时提醒记录生活里的小确幸");
        manager.createNotificationChannel(channel);
    }

    public static void scheduleNext(Context context, int hour, int minute, boolean forceNextDay) {
        if (context == null) {
            return;
        }
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) {
            return;
        }

        int safeHour = clamp(hour, 0, 23);
        int safeMinute = clamp(minute, 0, 59);

        Calendar cal = Calendar.getInstance();
        long now = System.currentTimeMillis();
        cal.setTimeInMillis(now);
        cal.set(Calendar.HOUR_OF_DAY, safeHour);
        cal.set(Calendar.MINUTE, safeMinute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);

        long minFuture = forceNextDay ? now + 60_000L : now + 5_000L;
        if (cal.getTimeInMillis() <= minFuture) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }

        PendingIntent pi = buildAlarmPendingIntent(context, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (pi == null) {
            return;
        }

        long triggerAt = cal.getTimeInMillis();
        try {
            alarmManager.cancel(pi);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            } else {
                alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            }
        } catch (Throwable primaryErr) {
            Log.w(TAG, "Primary alarm scheduling failed, falling back to inexact repeating", primaryErr);
            try {
                alarmManager.setInexactRepeating(AlarmManager.RTC_WAKEUP, triggerAt, AlarmManager.INTERVAL_DAY, pi);
            } catch (Throwable fallbackErr) {
                Log.w(TAG, "Fallback alarm scheduling failed", fallbackErr);
            }
        }
    }

    public static void cancel(Context context) {
        if (context == null) {
            return;
        }
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = buildAlarmPendingIntent(context, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (pi != null) {
            if (alarmManager != null) {
                try {
                    alarmManager.cancel(pi);
                } catch (Throwable ignored) {}
            }
            pi.cancel();
        }
    }

    private static PendingIntent buildAlarmPendingIntent(Context context, int flags) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ACTION_DAILY_REMINDER);
        return PendingIntent.getBroadcast(context, REQUEST_CODE_ALARM, intent, flags);
    }

    private void showNotification(Context context) {
        ensureNotificationChannel(context);

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            Log.d(TAG, "Skipping reminder notification: POST_NOTIFICATIONS not granted");
            return;
        }

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setAction("app.pickday.journal.REMINDER_OPEN");
        launchIntent.putExtra(MainActivity.EXTRA_PICKDAY_ACTION, "today");
        launchIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );

        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            REQUEST_CODE_OPEN,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("拾光提醒")
            .setContentText("今天遇到什么小确幸了吗？拍一张贴进手账吧")
            .setStyle(
                new NotificationCompat.BigTextStyle().bigText("今天遇到什么小确幸了吗？拍一张贴进手账吧")
            )
            .setColor(0xFFE58F6B)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build());
        } catch (SecurityException se) {
            Log.w(TAG, "Notification permission denied when posting reminder", se);
        } catch (Throwable t) {
            Log.w(TAG, "Failed to post reminder notification", t);
        }
    }
}
