package app.pickday.journal.widget

import java.time.LocalDate
import kotlin.math.sqrt

/** The launcher supplies dp, the IPC cap is in bytes. Keep one ARGB image per instance. */
data class WidgetSize(val width: Int, val height: Int, val frame: Boolean) {
    val compact = if (frame) WidgetStateResolver.isPolaroidCompact(width, height)
        else WidgetStateResolver.isDeskCompact(width, height)
    val tight = WidgetStateResolver.isDeskTightHeight(height)
    val dayHeight = (height * 0.39f).coerceIn(32f, 82f)
    val weekWidth = (width * 0.26f).coerceIn(48f, 80f)

    fun stagePixels(): Pair<Int, Int> {
        // Match the XML photo well or the space between the calendar and controls.
        val w = if (frame) width - 14 else (width * 0.68f).toInt() - 51
        val h = height - if (frame) 51 else 52
        val aspect = (w.coerceAtLeast(1).toFloat() / h.coerceAtLeast(1)).coerceIn(0.5f, 3f)
        val pixels = if (frame) WidgetIpcBudget.POLAROID_STAGE_W * WidgetIpcBudget.POLAROID_STAGE_H
            else WidgetIpcBudget.DESK_STAGE_W * WidgetIpcBudget.DESK_STAGE_H
        val px = sqrt(pixels * aspect).toInt()
        return px to pixels / px
    }
}

data class WidgetPresentation(
    val today: LocalDate,
    val caption: String,
    val meta: String,
    val streak: String = "",
) {
    companion object {
        fun from(state: ResolvedWidgetState, size: WidgetSize): WidgetPresentation {
            val today = requireNotNull(WidgetFormatters.parseIsoDate(state.currentDate))
            if (state.privacyLocked) return WidgetPresentation(today, "手账已锁定", "轻点解锁")
            val streak = when {
                state.effectiveStreak > 0 -> "连续 ${state.effectiveStreak} 天"
                state.recent7Days.any { it.recorded } -> "近七天"
                else -> ""
            }
            val card = state.activeCard
                ?: return WidgetPresentation(today, if (size.frame) "拍一张" else "拍下今天", "开始记录", streak)
            val date = WidgetFormatters.parseIsoDate(card.date)
            val isToday = state.mode == WidgetVisualMode.TODAY_RECORDED
            val fallback = when {
                card.source == "library" -> "我的贴纸"
                isToday -> "今日手账"
                else -> "往日手账"
            }
            val title = if (size.frame) card.stickerLabel ?: card.snippet else card.snippet.ifBlank { card.stickerLabel.orEmpty() }
            val caption = title.ifBlank { fallback }
            val meta = when {
                date == null -> "贴纸簿"
                card.isAnniversary && !size.frame && !size.compact -> "${card.yearsAgo} 年前的今天"
                isToday && !size.frame && caption != fallback -> fallback
                date.year == today.year -> WidgetFormatters.formatCompactDate(date)
                size.frame && size.width < 144 -> WidgetFormatters.formatShortYearDotDate(date)
                else -> WidgetFormatters.formatFullDotDate(date)
            }
            return WidgetPresentation(today, caption, meta, streak)
        }
    }
}
