package app.pickday.journal

import android.Manifest
import android.content.Context
import android.os.Build
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * Capacitor plugin exposing daily local reminder configuration & scheduling on Android.
 */
@CapacitorPlugin(
    name = "PickdayReminder",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS],
        ),
    ],
)
class ReminderPlugin : Plugin() {

    @PluginMethod
    fun getConfig(call: PluginCall) {
        val ctx = context ?: run {
            call.reject("missing_context")
            return
        }
        val prefs = ctx.getSharedPreferences(ReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE)
        val enabled = prefs.getBoolean(ReminderReceiver.KEY_ENABLED, false)
        val hour = ReminderReceiver.clamp(prefs.getInt(ReminderReceiver.KEY_HOUR, ReminderReceiver.DEFAULT_HOUR), 0, 23)
        val minute = ReminderReceiver.clamp(
            prefs.getInt(ReminderReceiver.KEY_MINUTE, ReminderReceiver.DEFAULT_MINUTE),
            0,
            59,
        )

        val ret = JSObject().apply {
            put("enabled", enabled)
            put("hour", hour)
            put("minute", minute)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun setConfig(call: PluginCall) {
        val ctx = context ?: run {
            call.reject("missing_context")
            return
        }
        val enabled = call.getBoolean("enabled", false) == true
        val hour = ReminderReceiver.clamp(
            call.getInt("hour", ReminderReceiver.DEFAULT_HOUR) ?: ReminderReceiver.DEFAULT_HOUR,
            0,
            23,
        )
        val minute = ReminderReceiver.clamp(
            call.getInt("minute", ReminderReceiver.DEFAULT_MINUTE) ?: ReminderReceiver.DEFAULT_MINUTE,
            0,
            59,
        )

        val prefs = ctx.getSharedPreferences(ReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE)

        if (!enabled) {
            prefs.edit()
                .putBoolean(ReminderReceiver.KEY_ENABLED, false)
                .putInt(ReminderReceiver.KEY_HOUR, hour)
                .putInt(ReminderReceiver.KEY_MINUTE, minute)
                .apply()
            ReminderReceiver.cancel(ctx)

            val ret = JSObject().apply {
                put("enabled", false)
                put("hour", hour)
                put("minute", minute)
            }
            call.resolve(ret)
            return
        }

        // On Android 13+, defer enabling & scheduling until POST_NOTIFICATIONS is actually granted.
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        ) {
            prefs.edit()
                .putBoolean(ReminderReceiver.KEY_ENABLED, false)
                .putInt(ReminderReceiver.KEY_HOUR, hour)
                .putInt(ReminderReceiver.KEY_MINUTE, minute)
                .apply()
            ReminderReceiver.cancel(ctx)
            requestPermissionForAlias("notifications", call, "notificationsPermissionCallback")
            return
        }

        prefs.edit()
            .putBoolean(ReminderReceiver.KEY_ENABLED, true)
            .putInt(ReminderReceiver.KEY_HOUR, hour)
            .putInt(ReminderReceiver.KEY_MINUTE, minute)
            .apply()
        ReminderReceiver.ensureNotificationChannel(ctx)
        ReminderReceiver.scheduleNext(ctx, hour, minute, false)

        val ret = JSObject().apply {
            put("enabled", true)
            put("hour", hour)
            put("minute", minute)
            put("permissionGranted", true)
        }
        call.resolve(ret)
    }

    @PermissionCallback
    private fun notificationsPermissionCallback(call: PluginCall) {
        val ctx = context ?: run {
            call.reject("missing_context")
            return
        }
        val prefs = ctx.getSharedPreferences(ReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE)
        val defaultHour = prefs.getInt(ReminderReceiver.KEY_HOUR, ReminderReceiver.DEFAULT_HOUR)
        val defaultMinute = prefs.getInt(ReminderReceiver.KEY_MINUTE, ReminderReceiver.DEFAULT_MINUTE)
        val hour = ReminderReceiver.clamp(call.getInt("hour", defaultHour) ?: defaultHour, 0, 23)
        val minute = ReminderReceiver.clamp(call.getInt("minute", defaultMinute) ?: defaultMinute, 0, 59)
        val granted = getPermissionState("notifications") == PermissionState.GRANTED

        prefs.edit()
            .putBoolean(ReminderReceiver.KEY_ENABLED, granted)
            .putInt(ReminderReceiver.KEY_HOUR, hour)
            .putInt(ReminderReceiver.KEY_MINUTE, minute)
            .apply()

        if (granted) {
            ReminderReceiver.ensureNotificationChannel(ctx)
            ReminderReceiver.scheduleNext(ctx, hour, minute, false)
        } else {
            ReminderReceiver.cancel(ctx)
        }

        val ret = JSObject().apply {
            put("enabled", granted)
            put("hour", hour)
            put("minute", minute)
            put("permissionGranted", granted)
        }
        call.resolve(ret)
    }
}
