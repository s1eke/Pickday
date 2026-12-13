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

    data class Icon(val drawable: Int, val description: String)

    fun weatherIcon(key: String?): Icon? = when (key?.trim()?.lowercase()) {
        "sunny" -> Icon(R.drawable.ic_weather_sunny, "晴天")
        "partly-cloudy" -> Icon(R.drawable.ic_weather_partly_cloudy, "多云")
        "cloudy" -> Icon(R.drawable.ic_weather_cloudy, "阴天")
        "rainy" -> Icon(R.drawable.ic_weather_rainy, "小雨")
        "stormy" -> Icon(R.drawable.ic_weather_stormy, "雷雨")
        "snowy" -> Icon(R.drawable.ic_weather_snowy, "下雪")
        "foggy" -> Icon(R.drawable.ic_weather_foggy, "起雾")
        "rainbow" -> Icon(R.drawable.ic_weather_rainbow, "彩虹")
        else -> null
    }

    fun moodIcon(key: String?): Icon? = when (key?.trim()?.lowercase()) {
        "happy" -> Icon(R.drawable.ic_mood_happy, "开心")
        "loved" -> Icon(R.drawable.ic_mood_loved, "喜欢")
        "cool" -> Icon(R.drawable.ic_mood_cool, "得意")
        "yummy" -> Icon(R.drawable.ic_mood_yummy, "嘴馋")
        "sleepy" -> Icon(R.drawable.ic_mood_sleepy, "困困")
        "yawn" -> Icon(R.drawable.ic_mood_yawn, "哈欠")
        "sad" -> Icon(R.drawable.ic_mood_sad, "难过")
        "angry" -> Icon(R.drawable.ic_mood_angry, "生气")
        "sick" -> Icon(R.drawable.ic_mood_sick, "生病")
        "mindblown" -> Icon(R.drawable.ic_mood_mindblown, "震撼")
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
