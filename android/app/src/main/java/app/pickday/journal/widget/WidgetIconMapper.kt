package app.pickday.journal.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import app.pickday.journal.MainActivity
import app.pickday.journal.R

/**
 * Maps Pickday WeatherKey / MoodKey tokens to crisp vector drawables and constructs
 * collision-free per-instance PendingIntents for deep links & in-widget broadcasts.
 */
object WidgetIconMapper {
    const val ACTION_CYCLE_MEMORY = "app.pickday.journal.WIDGET_ACTION_CYCLE_MEMORY"
    private const val ACTION_WIDGET_LAUNCH = "app.pickday.journal.WIDGET_ACTION_LAUNCH"

    const val SLOT_MAIN_CARD = 1
    const val SLOT_CAPTURE = 2
    const val SLOT_CYCLE = 3

    fun weatherIconRes(key: String?): Int? = when (key?.trim()?.lowercase()) {
        "sunny" -> R.drawable.ic_weather_sunny
        "partly-cloudy" -> R.drawable.ic_weather_partly_cloudy
        "cloudy" -> R.drawable.ic_weather_cloudy
        "rainy" -> R.drawable.ic_weather_rainy
        "stormy" -> R.drawable.ic_weather_stormy
        "snowy" -> R.drawable.ic_weather_snowy
        "foggy" -> R.drawable.ic_weather_foggy
        "rainbow" -> R.drawable.ic_weather_rainbow
        else -> null
    }

    fun moodIconRes(key: String?): Int? = when (key?.trim()?.lowercase()) {
        "happy" -> R.drawable.ic_mood_happy
        "loved" -> R.drawable.ic_mood_loved
        "cool" -> R.drawable.ic_mood_cool
        "yummy" -> R.drawable.ic_mood_yummy
        "sleepy" -> R.drawable.ic_mood_sleepy
        "yawn" -> R.drawable.ic_mood_yawn
        "sad" -> R.drawable.ic_mood_sad
        "angry" -> R.drawable.ic_mood_angry
        "sick" -> R.drawable.ic_mood_sick
        "mindblown" -> R.drawable.ic_mood_mindblown
        else -> null
    }

    fun buildLaunchPendingIntent(
        context: Context,
        providerTag: String,
        providerOffset: Int,
        appWidgetId: Int,
        slot: Int,
        pickdayAction: String,
        targetDate: String? = null,
    ): PendingIntent {
        val safeLink = WidgetFormatters.parseWidgetDeepLink(pickdayAction, targetDate)
            ?: WidgetDeepLink(action = "today", date = null)
        val uriStr = WidgetFormatters.buildDeepLinkUriString(
            providerTag = providerTag,
            appWidgetId = appWidgetId,
            action = safeLink.action,
            date = safeLink.date,
        )
        val intent = Intent(context, MainActivity::class.java).apply {
            action = ACTION_WIDGET_LAUNCH
            data = Uri.parse(uriStr)
            putExtra(MainActivity.EXTRA_PICKDAY_ACTION, safeLink.action)
            if (!safeLink.date.isNullOrBlank()) {
                putExtra(MainActivity.EXTRA_PICKDAY_DATE, safeLink.date)
            }
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val reqCode = WidgetFormatters.computeRequestCode(providerOffset, appWidgetId, slot)
        return PendingIntent.getActivity(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun buildCycleMemoryPendingIntent(
        context: Context,
        providerClass: Class<*>,
        providerTag: String,
        providerOffset: Int,
        appWidgetId: Int,
    ): PendingIntent {
        val intent = Intent(context, providerClass).apply {
            action = ACTION_CYCLE_MEMORY
            data = Uri.parse("pickday://widget/$providerTag/$appWidgetId/cycle")
            putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
        }
        val reqCode = WidgetFormatters.computeRequestCode(providerOffset, appWidgetId, SLOT_CYCLE)
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
