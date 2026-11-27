package app.pickday.journal;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Capacitor plugin exposing daily local reminder configuration & scheduling on Android.
 */
@CapacitorPlugin(
    name = "PickdayReminder",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class ReminderPlugin extends Plugin {

    @PluginMethod
    public void getConfig(PluginCall call) {
        Context context = getContext();
        SharedPreferences prefs = context.getSharedPreferences(ReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(ReminderReceiver.KEY_ENABLED, false);
        int hour = ReminderReceiver.clamp(prefs.getInt(ReminderReceiver.KEY_HOUR, ReminderReceiver.DEFAULT_HOUR), 0, 23);
        int minute = ReminderReceiver.clamp(
            prefs.getInt(ReminderReceiver.KEY_MINUTE, ReminderReceiver.DEFAULT_MINUTE),
            0,
            59
        );

        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        ret.put("hour", hour);
        ret.put("minute", minute);
        call.resolve(ret);
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        Context context = getContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        int hour = ReminderReceiver.clamp(call.getInt("hour", ReminderReceiver.DEFAULT_HOUR), 0, 23);
        int minute = ReminderReceiver.clamp(call.getInt("minute", ReminderReceiver.DEFAULT_MINUTE), 0, 59);

        SharedPreferences prefs = context.getSharedPreferences(ReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE);

        if (!enabled) {
            prefs
                .edit()
                .putBoolean(ReminderReceiver.KEY_ENABLED, false)
                .putInt(ReminderReceiver.KEY_HOUR, hour)
                .putInt(ReminderReceiver.KEY_MINUTE, minute)
                .apply();
            ReminderReceiver.cancel(context);

            JSObject ret = new JSObject();
            ret.put("enabled", false);
            ret.put("hour", hour);
            ret.put("minute", minute);
            call.resolve(ret);
            return;
        }

        // On Android 13+, defer enabling & scheduling until POST_NOTIFICATIONS is actually granted.
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        ) {
            prefs
                .edit()
                .putBoolean(ReminderReceiver.KEY_ENABLED, false)
                .putInt(ReminderReceiver.KEY_HOUR, hour)
                .putInt(ReminderReceiver.KEY_MINUTE, minute)
                .apply();
            ReminderReceiver.cancel(context);
            requestPermissionForAlias("notifications", call, "notificationsPermissionCallback");
            return;
        }

        prefs
            .edit()
            .putBoolean(ReminderReceiver.KEY_ENABLED, true)
            .putInt(ReminderReceiver.KEY_HOUR, hour)
            .putInt(ReminderReceiver.KEY_MINUTE, minute)
            .apply();
        ReminderReceiver.ensureNotificationChannel(context);
        ReminderReceiver.scheduleNext(context, hour, minute, false);

        JSObject ret = new JSObject();
        ret.put("enabled", true);
        ret.put("hour", hour);
        ret.put("minute", minute);
        ret.put("permissionGranted", true);
        call.resolve(ret);
    }

    @PermissionCallback
    private void notificationsPermissionCallback(PluginCall call) {
        Context context = getContext();
        SharedPreferences prefs = context.getSharedPreferences(ReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        int defaultHour = prefs.getInt(ReminderReceiver.KEY_HOUR, ReminderReceiver.DEFAULT_HOUR);
        int defaultMinute = prefs.getInt(ReminderReceiver.KEY_MINUTE, ReminderReceiver.DEFAULT_MINUTE);
        int hour = ReminderReceiver.clamp(call.getInt("hour", defaultHour), 0, 23);
        int minute = ReminderReceiver.clamp(call.getInt("minute", defaultMinute), 0, 59);
        boolean granted = getPermissionState("notifications") == PermissionState.GRANTED;

        prefs
            .edit()
            .putBoolean(ReminderReceiver.KEY_ENABLED, granted)
            .putInt(ReminderReceiver.KEY_HOUR, hour)
            .putInt(ReminderReceiver.KEY_MINUTE, minute)
            .apply();

        if (granted) {
            ReminderReceiver.ensureNotificationChannel(context);
            ReminderReceiver.scheduleNext(context, hour, minute, false);
        } else {
            ReminderReceiver.cancel(context);
        }

        JSObject ret = new JSObject();
        ret.put("enabled", granted);
        ret.put("hour", hour);
        ret.put("minute", minute);
        ret.put("permissionGranted", granted);
        call.resolve(ret);
    }
}
