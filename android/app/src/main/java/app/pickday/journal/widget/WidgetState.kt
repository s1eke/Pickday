package app.pickday.journal.widget

import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * Pure Kotlin models, sanitizers, IPC budget constants, and formatting helpers for Pickday V2 widgets.
 * Intentionally free of android.* and org.json.* dependencies so JVM JUnit 4 tests run directly.
 */

enum class WidgetVisualMode {
    TODAY_RECORDED,
    MEMORY_THROWBACK,
    FIRST_TIME_EMPTY,
    PRIVACY_LOCKED,
}

data class WidgetMemoryCard(
    val date: String,
    val snippet: String = "",
    val stickerLabel: String? = null,
    val paper: String = "grid",
    val weather: String = "",
    val mood: String = "",
    val stickerCount: Int = 0,
    val isAnniversary: Boolean = false,
    val yearsAgo: Int = 0,
    val visualKey: String? = null,
    val visualKind: String? = null, // "sticker" | "page" | null
    // V2 Sticker-First additive fields (all backward-compatible with V1 payloads)
    val source: String? = null, // "today" | "memory" | "library" | null
    val hasUserSticker: Boolean = false,
    val collageKeys: List<String> = emptyList(),
)

data class WidgetDayDot(
    val date: String,
    val recorded: Boolean,
    val mood: String? = null,
)

data class WidgetSyncState(
    val schemaVersion: Int = SCHEMA_VERSION,
    val syncedDate: String = "",
    val privacyLocked: Boolean = false,
    val streak: Int = 0,
    val totalPages: Int = 0,
    val todayRecorded: Boolean = false,
    val todaySnippet: String = "",
    val todayCard: WidgetMemoryCard? = null,
    val memories: List<WidgetMemoryCard> = emptyList(),
    val recent7Days: List<WidgetDayDot> = emptyList(),
    val keepAssetKeys: List<String> = emptyList(),
    // V2 Sticker-First additive fields
    val deck: List<WidgetMemoryCard> = emptyList(),
    val userStickerCount: Int = 0,
) {
    companion object {
        const val SCHEMA_VERSION = 2
        const val MAX_MEMORIES = 8
        const val MAX_DECK_SIZE = 8
        const val MAX_COLLAGE_KEYS = 3
        const val MAX_SNIPPET_LEN = 72
        const val MAX_LABEL_LEN = 16
    }
}

data class ResolvedWidgetState(
    val mode: WidgetVisualMode,
    val currentDate: String,
    val privacyLocked: Boolean,
    val effectiveTodayRecorded: Boolean,
    val effectiveStreak: Int,
    val totalPages: Int,
    val activeCard: WidgetMemoryCard?,
    val memories: List<WidgetMemoryCard>,
    val memoryIndex: Int,
    val canCycleMemory: Boolean,
    val recent7Days: List<WidgetDayDot>,
    val tapTargetAction: String,
    val tapTargetDate: String?,
)

data class WidgetDeepLink(
    val action: String,
    val date: String? = null,
)

object WidgetIpcBudget {
    const val DESK_STAGE_W = 300
    const val DESK_STAGE_H = 280
    const val POLAROID_STAGE_W = 272
    const val POLAROID_STAGE_H = 272
    const val MAX_SINGLE_BITMAP_BYTES = 350_000
    const val MAX_ASSET_DECODE_SIDE_PX = 512
    const val MAX_ASSET_UPLOAD_BYTES = 96 * 1024

    fun estimateArgb8888Bytes(width: Int, height: Int): Int {
        if (width <= 0 || height <= 0) return 0
        return width * height * 4
    }

    fun isWithinRemoteViewsBudget(width: Int, height: Int): Boolean {
        val bytes = estimateArgb8888Bytes(width, height)
        return bytes in 1..MAX_SINGLE_BITMAP_BYTES
    }
}

object WidgetFormatters {
    private val ASSET_KEY_REGEX = Regex("^[a-zA-Z0-9._-]{1,64}$")
    private val ISO_DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val WHITESPACE_REGEX = Regex("[\\r\\n\\s]+")
    private val ALLOWED_PAPERS = setOf("grid", "dot", "line", "plain", "kraft", "pink")
    private val ALLOWED_VISUAL_KINDS = setOf("sticker", "page")
    private val ALLOWED_CARD_SOURCES = setOf("today", "memory", "library")

    fun sanitizeAssetKey(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed == "." || trimmed.contains("..")) return null
        return if (ASSET_KEY_REGEX.matches(trimmed)) trimmed else null
    }

    fun sanitizeCardSource(raw: String?): String? {
        val v = raw?.trim()?.lowercase().orEmpty()
        return if (v in ALLOWED_CARD_SOURCES) v else null
    }

    fun sanitizeCollageKeys(
        rawKeys: List<String>,
        primaryKey: String?,
        visualKind: String?,
    ): List<String> {
        if (visualKind != "sticker") return emptyList()
        val out = LinkedHashSet<String>(WidgetSyncState.MAX_COLLAGE_KEYS)
        val cleanPrimary = sanitizeAssetKey(primaryKey)
        if (cleanPrimary != null) {
            out.add(cleanPrimary)
        }
        for (raw in rawKeys) {
            if (out.size >= WidgetSyncState.MAX_COLLAGE_KEYS) break
            val safe = sanitizeAssetKey(raw) ?: continue
            out.add(safe)
        }
        return out.toList()
    }

    fun parseIsoDate(raw: String?): LocalDate? {
        val trimmed = raw?.trim().orEmpty()
        if (!ISO_DATE_REGEX.matches(trimmed)) return null
        return try {
            LocalDate.parse(trimmed)
        } catch (_: Throwable) {
            null
        }
    }

    fun sanitizeDate(raw: String?): String? = parseIsoDate(raw)?.toString()

    /** Safely slices at most [maxLen] UTF-16 code units without splitting a surrogate pair. */
    fun safePrefix(text: String, maxLen: Int): String {
        if (maxLen <= 0 || text.isEmpty()) return ""
        if (text.length <= maxLen) return text
        var end = maxLen
        if (end > 0 && Character.isHighSurrogate(text[end - 1])) {
            end--
        }
        return text.substring(0, end)
    }

    fun sanitizeSnippet(raw: String?, maxLen: Int = WidgetSyncState.MAX_SNIPPET_LEN): String {
        val collapsed = raw.orEmpty().replace(WHITESPACE_REGEX, " ").trim()
        if (collapsed.isEmpty() || maxLen <= 0) return ""
        return if (collapsed.length > maxLen) {
            safePrefix(collapsed, maxLen).trimEnd() + "…"
        } else {
            collapsed
        }
    }

    fun sanitizeLabel(raw: String?, maxLen: Int = WidgetSyncState.MAX_LABEL_LEN): String? {
        val collapsed = raw.orEmpty().replace(WHITESPACE_REGEX, " ").trim()
        if (collapsed.isEmpty() || maxLen <= 0) return null
        return if (collapsed.length > maxLen) {
            safePrefix(collapsed, maxLen).trimEnd().ifEmpty { null }
        } else {
            collapsed
        }
    }

    fun sanitizePaper(raw: String?): String {
        val v = raw?.trim()?.lowercase().orEmpty()
        return if (v in ALLOWED_PAPERS) v else "grid"
    }

    fun sanitizeVisualKind(raw: String?): String? {
        val v = raw?.trim()?.lowercase().orEmpty()
        return if (v in ALLOWED_VISUAL_KINDS) v else null
    }

    fun formatChineseMonthDay(date: LocalDate): String = "${date.monthValue}月${date.dayOfMonth}日"

    fun formatChineseWeekday(date: LocalDate): String = when (date.dayOfWeek) {
        DayOfWeek.MONDAY -> "周一"
        DayOfWeek.TUESDAY -> "周二"
        DayOfWeek.WEDNESDAY -> "周三"
        DayOfWeek.THURSDAY -> "周四"
        DayOfWeek.FRIDAY -> "周五"
        DayOfWeek.SATURDAY -> "周六"
        DayOfWeek.SUNDAY -> "周日"
    }

    fun formatCompactDate(date: LocalDate): String =
        "%02d.%02d".format(date.monthValue, date.dayOfMonth)

    fun formatFullDotDate(date: LocalDate): String =
        "%04d.%02d.%02d".format(date.year, date.monthValue, date.dayOfMonth)

    fun formatShortYearDotDate(date: LocalDate): String =
        "%02d·%02d·%02d".format(date.year % 100, date.monthValue, date.dayOfMonth)

    fun formatRelativePast(past: LocalDate, now: LocalDate): String {
        val days = ChronoUnit.DAYS.between(past, now)
        return when {
            days <= 0L -> formatFullDotDate(past)
            days == 1L -> "昨天"
            days in 2L..6L -> "${days}天前"
            days in 7L..27L -> "${days / 7L}周前"
            days in 28L..364L -> "${maxOf(1L, days / 30L)}个月前"
            else -> formatFullDotDate(past)
        }
    }

    fun parseWidgetDeepLink(action: String?, date: String?): WidgetDeepLink? {
        return when (action?.trim()) {
            "capture" -> WidgetDeepLink(action = "capture", date = null)
            "today" -> WidgetDeepLink(action = "today", date = null)
            "stickers" -> WidgetDeepLink(action = "stickers", date = null)
            "openDate" -> {
                val safeDate = sanitizeDate(date)
                if (safeDate != null) {
                    WidgetDeepLink(action = "openDate", date = safeDate)
                } else {
                    WidgetDeepLink(action = "today", date = null)
                }
            }
            else -> null
        }
    }

    fun buildDeepLinkUriString(
        providerTag: String,
        appWidgetId: Int,
        action: String,
        date: String?,
    ): String {
        val safeDate = sanitizeDate(date).orEmpty()
        return "pickday://widget/$providerTag/$appWidgetId/$action/$safeDate"
    }

    fun computeRequestCode(providerOffset: Int, appWidgetId: Int, slot: Int): Int {
        val raw = providerOffset + ((appWidgetId and 0xFFFF) shl 4) + (slot and 0xF)
        return raw and 0x7FFFFFFF
    }
}
