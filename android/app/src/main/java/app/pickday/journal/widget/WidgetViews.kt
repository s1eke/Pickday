package app.pickday.journal.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Bundle
import android.util.TypedValue.COMPLEX_UNIT_DIP
import android.util.TypedValue.COMPLEX_UNIT_SP
import android.view.View
import android.widget.RemoteViews
import app.pickday.journal.PickdayPolaroidWidgetProvider
import app.pickday.journal.PickdayWidgetProvider
import app.pickday.journal.R
import kotlin.math.roundToInt

/** Always bind every mutable field: launchers can reapply a layout to an existing view tree. */
object WidgetViews {
    private val dots = intArrayOf(
        R.id.widget_dot_0, R.id.widget_dot_1, R.id.widget_dot_2, R.id.widget_dot_3,
        R.id.widget_dot_4, R.id.widget_dot_5, R.id.widget_dot_6,
    )

    fun build(
        context: Context,
        appWidgetId: Int,
        isFrame: Boolean,
        options: Bundle?,
        resolved: ResolvedWidgetState,
    ): RemoteViews {
        fun dimension(key: String, fallback: Int) = options?.getInt(key)?.takeIf { it > 0 } ?: fallback
        // Use minimum extents so the same layout fits both orientations without a second bitmap.
        val size = WidgetSize(
            dimension(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, if (isFrame) 156 else 320),
            dimension(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 156),
            isFrame,
        )
        val text = WidgetPresentation.from(resolved, size)
        val layout = if (isFrame) R.layout.widget_polaroid else R.layout.widget_pickday
        val locked = resolved.privacyLocked
        val card = resolved.activeCard.takeUnless { locked }
        val art = card?.let { WidgetCardCanvasRenderer.render(context, it, size, resolved.canCycleMemory) }
        val largeFont = context.resources.configuration.fontScale > 1.25f

        return RemoteViews(context.packageName, layout).apply {
            if (art != null) {
                setImageViewBitmap(R.id.widget_art, art)
            } else {
                setImageViewResource(R.id.widget_art, if (locked) R.drawable.widget_sealed else R.drawable.widget_pressed_daisy)
            }
            setTextViewText(R.id.widget_caption, text.caption)
            setTextViewText(R.id.widget_meta, text.meta)
            if (!isFrame) {
                fun dp(value: Int) = (value * context.resources.displayMetrics.density).roundToInt()
                setViewPadding(R.id.widget_body, dp(6), dp(6), dp(if (locked) 6 else 44), dp(9))
                val smallText = size.compact || largeFont
                setTextViewTextSize(R.id.widget_caption, COMPLEX_UNIT_SP, if (smallText) 12f else 14f)
                setTextViewTextSize(R.id.widget_meta, COMPLEX_UNIT_SP, if (smallText) 10f else 11f)
                show(R.id.widget_meta, !largeFont || size.height >= 154)
                bindCalendar(size, resolved, text, largeFont)
                show(R.id.widget_ticket, !locked && art == null)
                show(R.id.widget_tape, !locked && !size.tight && card?.visualKind != "page")
                setInt(R.id.widget_caption, "setMaxLines", if (size.height >= 176 && !largeFont) 2 else 1)
                val weather = WidgetIconMapper.weatherIcon(card?.weather)
                val mood = WidgetIconMapper.moodIcon(card?.mood)
                bindIcon(R.id.widget_weather, weather.takeIf { size.height >= 120 })
                bindIcon(R.id.widget_mood, mood.takeIf { size.height >= 140 || (size.height >= 120 && weather == null) })
            }
            bindActions(context, appWidgetId, isFrame, resolved)
        }
    }

    private fun RemoteViews.bindCalendar(
        size: WidgetSize, state: ResolvedWidgetState, text: WidgetPresentation, largeFont: Boolean,
    ) {
        val today = text.today
        val weekday = WidgetFormatters.formatChineseWeekday(today)
        setTextViewText(R.id.widget_day, today.dayOfMonth.toString().padStart(2, '0'))
        setViewLayoutHeight(R.id.widget_day, size.dayHeight, COMPLEX_UNIT_DIP)
        setTextViewText(R.id.widget_month, "${today.monthValue}月 · $weekday")
        setTextViewText(R.id.widget_streak, text.streak)
        show(R.id.widget_streak, !size.tight && !largeFont && text.streak.isNotEmpty())
        val recent = state.recent7Days.takeUnless { state.privacyLocked }.orEmpty()
        show(R.id.widget_week, recent.size == dots.size)
        setViewLayoutWidth(R.id.widget_week, size.weekWidth, COMPLEX_UNIT_DIP)
        setContentDescription(R.id.widget_week, if (recent.isEmpty()) null else "近七天记录了 ${recent.count { it.recorded }} 天")
        dots.forEachIndexed { index, id ->
            val recorded = recent.getOrNull(index)?.recorded == true
            setImageViewResource(id, when {
                index == dots.lastIndex -> if (recorded) R.drawable.widget_dot_today_filled else R.drawable.widget_dot_today_ring
                recorded -> R.drawable.widget_dot_filled
                else -> R.drawable.widget_dot_empty
            })
        }
    }

    private fun RemoteViews.bindActions(context: Context, id: Int, frame: Boolean, state: ResolvedWidgetState) {
        val tag = if (frame) "polaroid" else "desk"
        val offset = if (frame) 450_000 else 420_000
        val locked = state.privacyLocked
        val cycle = !locked && state.canCycleMemory
        setOnClickPendingIntent(R.id.widget_root, WidgetIconMapper.buildLaunchPendingIntent(
            context, tag, offset, id, WidgetIconMapper.SLOT_MAIN_CARD,
            if (locked) "today" else state.tapTargetAction, state.tapTargetDate.takeUnless { locked },
        ))
        show(R.id.widget_camera, !locked)
        setOnClickPendingIntent(R.id.widget_camera, if (locked) null else WidgetIconMapper.buildLaunchPendingIntent(
            context, tag, offset, id, WidgetIconMapper.SLOT_CAPTURE, "capture",
        ))
        show(R.id.widget_cycle, cycle)
        val provider = if (frame) PickdayPolaroidWidgetProvider::class.java else PickdayWidgetProvider::class.java
        setOnClickPendingIntent(R.id.widget_cycle, if (!cycle) null else WidgetIconMapper.buildCycleMemoryPendingIntent(
            context, provider, tag, offset, id,
        ))
    }

    private fun RemoteViews.bindIcon(id: Int, icon: WidgetIconMapper.Icon?) {
        show(id, icon != null)
        setContentDescription(id, icon?.description)
        setImageViewResource(id, icon?.drawable ?: 0)
    }

    private fun RemoteViews.show(id: Int, visible: Boolean) {
        setViewVisibility(id, if (visible) View.VISIBLE else View.GONE)
    }
}
