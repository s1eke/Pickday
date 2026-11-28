package app.pickday.journal

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import app.pickday.journal.widget.ResolvedWidgetState
import app.pickday.journal.widget.WidgetCardCanvasRenderer
import app.pickday.journal.widget.WidgetFormatters
import app.pickday.journal.widget.WidgetIconMapper
import app.pickday.journal.widget.WidgetPrefsStore
import app.pickday.journal.widget.WidgetRefreshScheduler
import app.pickday.journal.widget.WidgetStateResolver
import app.pickday.journal.widget.WidgetVisualMode
import java.time.LocalDate

/**
 * Flagship V2 4x2 Android home screen widget provider for Pickday (拾光 · 今日手账卡).
 * Multi-sticker frameless collage stage (~47% width) + decluttered editorial quote & all-state cycling.
 */
class PickdayWidgetProvider : AppWidgetProvider() {

    override fun onReceive(context: Context?, intent: Intent?) {
        super.onReceive(context, intent)
        if (context == null || intent == null) return

        when (intent.action) {
            WidgetIconMapper.ACTION_CYCLE_MEMORY -> {
                val appWidgetId = intent.getIntExtra(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID,
                )
                if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                    val state = WidgetPrefsStore.loadState(context)
                    val currentCursor = WidgetPrefsStore.getMemoryCursor(context, appWidgetId)
                    val resolved = WidgetStateResolver.resolve(state, LocalDate.now(), currentCursor)
                    if (resolved.canCycleMemory) {
                        val nextCursor = WidgetStateResolver.nextMemoryCursor(currentCursor, resolved.memories.size)
                        WidgetPrefsStore.setMemoryCursor(context, appWidgetId, nextCursor)
                    }
                    val manager = AppWidgetManager.getInstance(context)
                    updateAppWidget(context, manager, appWidgetId, manager.getAppWidgetOptions(appWidgetId))
                }
            }
            WidgetRefreshScheduler.ACTION_MIDNIGHT_REFRESH,
            Intent.ACTION_DATE_CHANGED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            -> {
                WidgetRefreshScheduler.updateAllProviders(context)
            }
        }
    }

    override fun onUpdate(context: Context?, appWidgetManager: AppWidgetManager?, appWidgetIds: IntArray?) {
        if (context == null || appWidgetManager == null || appWidgetIds == null) return
        for (appWidgetId in appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId, appWidgetManager.getAppWidgetOptions(appWidgetId))
        }
        WidgetRefreshScheduler.ensureMidnightRefreshState(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context?,
        appWidgetManager: AppWidgetManager?,
        appWidgetId: Int,
        newOptions: Bundle?,
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        if (context == null || appWidgetManager == null) return
        updateAppWidget(context, appWidgetManager, appWidgetId, newOptions)
    }

    override fun onEnabled(context: Context?) {
        super.onEnabled(context)
        WidgetRefreshScheduler.ensureMidnightRefreshState(context)
    }

    override fun onDeleted(context: Context?, appWidgetIds: IntArray?) {
        super.onDeleted(context, appWidgetIds)
        if (context == null || appWidgetIds == null) return
        for (id in appWidgetIds) {
            WidgetPrefsStore.clearMemoryCursor(context, id)
        }
    }

    override fun onDisabled(context: Context?) {
        super.onDisabled(context)
        WidgetRefreshScheduler.ensureMidnightRefreshState(context)
    }

    companion object {
        const val PREFS_NAME = "pickday_widget_prefs"
        const val KEY_STREAK = "streak"
        const val KEY_TODAY_RECORDED = "todayRecorded"
        const val KEY_TODAY_SNIPPET = "todaySnippet"
        const val KEY_TODAY_DATE = "todayDate"
        const val KEY_TOTAL_PAGES = "totalPages"

        private const val PROVIDER_TAG = "desk"
        private const val PROVIDER_OFFSET = 420_000

        private val DOT_VIEW_IDS = intArrayOf(
            R.id.widget_dot_0,
            R.id.widget_dot_1,
            R.id.widget_dot_2,
            R.id.widget_dot_3,
            R.id.widget_dot_4,
            R.id.widget_dot_5,
            R.id.widget_dot_6,
        )

        fun todayDateString(): String = LocalDate.now().toString()

        fun updateAllWidgets(context: Context?) {
            if (context == null) return
            val manager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, PickdayWidgetProvider::class.java)
            val ids = manager.getAppWidgetIds(component)
            if (ids == null || ids.isEmpty()) return
            for (id in ids) {
                updateAppWidget(context, manager, id, manager.getAppWidgetOptions(id))
            }
        }

        private fun updateAppWidget(
            context: Context,
            manager: AppWidgetManager,
            appWidgetId: Int,
            options: Bundle?,
        ) {
            val nowDate = LocalDate.now()
            val state = WidgetPrefsStore.loadState(context)
            val cursor = WidgetPrefsStore.getMemoryCursor(context, appWidgetId)
            val resolved = WidgetStateResolver.resolve(state, nowDate, cursor)

            val minWidthDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) ?: 0
            val minHeightDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0
            val isCompact = WidgetStateResolver.isDeskCompact(minWidthDp, minHeightDp)
            val isTightHeight = WidgetStateResolver.isDeskTightHeight(minHeightDp)
            val isNight = WidgetRefreshScheduler.isNightMode(context)

            val views = RemoteViews(context.packageName, R.layout.widget_pickday)

            // Responsive collage stage width (~47%: 144dp standard / 124dp compact)
            val stageWidthDp = if (isCompact) 124f else 144f
            views.setViewLayoutWidth(R.id.widget_stage_image, stageWidthDp, TypedValue.COMPLEX_UNIT_DIP)
            views.setTextViewTextSize(
                R.id.widget_snippet,
                TypedValue.COMPLEX_UNIT_SP,
                if (isCompact) 12.5f else 13.5f,
            )
            views.setInt(R.id.widget_snippet, "setMaxLines", if (isTightHeight) 2 else 3)

            // Render single IPC-safe frameless collage stage bitmap (300x280 ARGB_8888 = 328 KB <= 350 KB)
            val stageBmp = WidgetCardCanvasRenderer.renderDeskStage(context, resolved, isNight)
            views.setImageViewBitmap(R.id.widget_stage_image, stageBmp)

            when (resolved.mode) {
                WidgetVisualMode.TODAY_RECORDED -> bindTodayRecorded(context, views, resolved, nowDate, isCompact, isTightHeight)
                WidgetVisualMode.MEMORY_THROWBACK -> bindMemoryOrLibrary(context, views, resolved, isCompact, isTightHeight)
                WidgetVisualMode.FIRST_TIME_EMPTY -> bindFirstTimeEmpty(views, nowDate, isCompact, isTightHeight)
                WidgetVisualMode.PRIVACY_LOCKED -> bindPrivacyLocked(views, resolved, nowDate, isCompact, isTightHeight)
            }

            // Wire collision-free per-instance PendingIntents
            views.setOnClickPendingIntent(
                R.id.widget_root,
                WidgetIconMapper.buildLaunchPendingIntent(
                    context = context,
                    providerTag = PROVIDER_TAG,
                    providerOffset = PROVIDER_OFFSET,
                    appWidgetId = appWidgetId,
                    slot = WidgetIconMapper.SLOT_MAIN_CARD,
                    pickdayAction = resolved.tapTargetAction,
                    targetDate = resolved.tapTargetDate,
                ),
            )
            views.setOnClickPendingIntent(
                R.id.widget_capture_btn,
                WidgetIconMapper.buildLaunchPendingIntent(
                    context = context,
                    providerTag = PROVIDER_TAG,
                    providerOffset = PROVIDER_OFFSET,
                    appWidgetId = appWidgetId,
                    slot = WidgetIconMapper.SLOT_CAPTURE,
                    pickdayAction = "capture",
                    targetDate = null,
                ),
            )
            if (resolved.canCycleMemory) {
                views.setOnClickPendingIntent(
                    R.id.widget_cycle_btn,
                    WidgetIconMapper.buildCycleMemoryPendingIntent(
                        context = context,
                        providerClass = PickdayWidgetProvider::class.java,
                        providerTag = PROVIDER_TAG,
                        providerOffset = PROVIDER_OFFSET,
                        appWidgetId = appWidgetId,
                    ),
                )
            }

            manager.updateAppWidget(appWidgetId, views)
        }

        private fun bindTodayRecorded(
            context: Context,
            views: RemoteViews,
            resolved: ResolvedWidgetState,
            nowDate: LocalDate,
            isCompact: Boolean,
            isTightHeight: Boolean,
        ) {
            val card = resolved.activeCard
            views.setViewVisibility(R.id.widget_brand_icon, View.GONE)
            views.setViewVisibility(R.id.widget_header_title, View.GONE)
            views.setViewVisibility(R.id.widget_header_sub, View.GONE)
            views.setViewVisibility(R.id.widget_lock_badge, View.GONE)

            views.setViewVisibility(R.id.widget_source_badge, View.VISIBLE)
            views.setInt(R.id.widget_source_badge, "setBackgroundResource", R.drawable.widget_badge_today_bg)
            views.setTextColor(
                R.id.widget_source_badge,
                ContextCompat.getColor(context, R.color.widget_today_pill_ink),
            )
            views.setTextViewText(
                R.id.widget_source_badge,
                "• ${WidgetFormatters.formatChineseMonthDay(nowDate)} 今日",
            )

            bindSingleMetaIcon(views, card?.mood, card?.weather)

            val snippet = card?.snippet.orEmpty()
            val primaryText = snippet.ifEmpty {
                card?.stickerLabel?.ifBlank { null }?.let { "「$it」" }
                    ?: "今天收藏的一刻微光"
            }

            views.setViewVisibility(R.id.widget_quote_glyph, if (isTightHeight) View.GONE else View.VISIBLE)
            views.setTextViewText(R.id.widget_snippet, primaryText)
            views.setViewVisibility(R.id.widget_lock_hint, View.GONE)

            bindRecent7Dots(views, resolved, showDots = !isCompact)
            views.setViewVisibility(R.id.widget_footer_status, View.GONE)
            views.setViewVisibility(
                R.id.widget_cycle_btn,
                if (resolved.canCycleMemory) View.VISIBLE else View.GONE,
            )
            views.setTextViewText(R.id.widget_capture_label, "拍一张")
        }

        private fun bindMemoryOrLibrary(
            context: Context,
            views: RemoteViews,
            resolved: ResolvedWidgetState,
            isCompact: Boolean,
            isTightHeight: Boolean,
        ) {
            val card = resolved.activeCard ?: return
            val pastDate = WidgetFormatters.parseIsoDate(card.date)

            views.setViewVisibility(R.id.widget_brand_icon, View.GONE)
            views.setViewVisibility(R.id.widget_header_title, View.GONE)
            views.setViewVisibility(R.id.widget_header_sub, View.GONE)
            views.setViewVisibility(R.id.widget_lock_badge, View.GONE)
            views.setViewVisibility(R.id.widget_source_badge, View.VISIBLE)

            when {
                card.source == "library" -> {
                    views.setInt(R.id.widget_source_badge, "setBackgroundResource", R.drawable.widget_badge_memory_bg)
                    views.setTextColor(
                        R.id.widget_source_badge,
                        ContextCompat.getColor(context, R.color.widget_accent_memory_ink),
                    )
                    views.setTextViewText(R.id.widget_source_badge, "• 贴纸库 · 好物")
                }
                card.isAnniversary && card.yearsAgo > 0 -> {
                    views.setInt(R.id.widget_source_badge, "setBackgroundResource", R.drawable.widget_badge_anniv_bg)
                    views.setTextColor(
                        R.id.widget_source_badge,
                        ContextCompat.getColor(context, R.color.widget_accent_anniv_ink),
                    )
                    views.setTextViewText(R.id.widget_source_badge, "• 那年今日 · ${card.yearsAgo}年前")
                }
                else -> {
                    views.setInt(R.id.widget_source_badge, "setBackgroundResource", R.drawable.widget_badge_memory_bg)
                    views.setTextColor(
                        R.id.widget_source_badge,
                        ContextCompat.getColor(context, R.color.widget_accent_memory_ink),
                    )
                    val badgeDate = if (pastDate != null) WidgetFormatters.formatChineseMonthDay(pastDate) else card.date
                    views.setTextViewText(R.id.widget_source_badge, "• 往日 · $badgeDate")
                }
            }

            bindSingleMetaIcon(views, card.mood, card.weather)

            val primaryText = card.snippet.ifEmpty {
                card.stickerLabel?.ifBlank { null }?.let { "「$it」" }
                    ?: if (card.source == "library") "收藏在贴纸库里的小确幸" else "点开重温那一天的微光"
            }
            views.setViewVisibility(R.id.widget_quote_glyph, if (isTightHeight) View.GONE else View.VISIBLE)
            views.setTextViewText(R.id.widget_snippet, primaryText)
            views.setViewVisibility(R.id.widget_lock_hint, View.GONE)

            bindRecent7Dots(views, resolved, showDots = !isCompact)
            views.setViewVisibility(R.id.widget_footer_status, View.GONE)
            views.setViewVisibility(
                R.id.widget_cycle_btn,
                if (resolved.canCycleMemory) View.VISIBLE else View.GONE,
            )
            views.setTextViewText(
                R.id.widget_capture_label,
                if (resolved.effectiveTodayRecorded) "拍一张" else "拍今天",
            )
        }

        private fun bindFirstTimeEmpty(
            views: RemoteViews,
            nowDate: LocalDate,
            isCompact: Boolean,
            isTightHeight: Boolean,
        ) {
            views.setViewVisibility(R.id.widget_brand_icon, View.VISIBLE)
            views.setViewVisibility(R.id.widget_source_badge, View.GONE)
            views.setViewVisibility(R.id.widget_meta_icon, View.GONE)
            views.setViewVisibility(R.id.widget_lock_badge, View.GONE)
            views.setViewVisibility(R.id.widget_header_title, View.VISIBLE)
            views.setTextViewText(R.id.widget_header_title, "拾光")
            views.setViewVisibility(R.id.widget_header_sub, View.VISIBLE)
            views.setTextViewText(R.id.widget_header_sub, WidgetFormatters.formatChineseMonthDay(nowDate))

            views.setViewVisibility(R.id.widget_quote_glyph, View.GONE)
            views.setTextViewText(R.id.widget_snippet, "留住今天的小确幸")
            views.setTextViewText(R.id.widget_lock_hint, "拍下小东西，自动抠成模切贴纸")
            views.setViewVisibility(R.id.widget_lock_hint, if (isTightHeight) View.GONE else View.VISIBLE)

            views.setViewVisibility(R.id.widget_dots_container, View.GONE)
            views.setTextViewText(R.id.widget_footer_status, "第一页等你开启")
            views.setViewVisibility(R.id.widget_footer_status, if (isCompact) View.GONE else View.VISIBLE)
            views.setViewVisibility(R.id.widget_cycle_btn, View.GONE)
            views.setTextViewText(R.id.widget_capture_label, if (isCompact) "拍一张" else "拍下第一张")
        }

        private fun bindPrivacyLocked(
            views: RemoteViews,
            resolved: ResolvedWidgetState,
            nowDate: LocalDate,
            isCompact: Boolean,
            isTightHeight: Boolean,
        ) {
            views.setViewVisibility(R.id.widget_brand_icon, View.VISIBLE)
            views.setViewVisibility(R.id.widget_source_badge, View.GONE)
            views.setViewVisibility(R.id.widget_meta_icon, View.GONE)
            views.setViewVisibility(R.id.widget_lock_badge, View.VISIBLE)
            views.setViewVisibility(R.id.widget_header_title, View.VISIBLE)
            views.setTextViewText(R.id.widget_header_title, WidgetFormatters.formatChineseMonthDay(nowDate))
            views.setViewVisibility(R.id.widget_header_sub, View.GONE)

            views.setViewVisibility(R.id.widget_quote_glyph, View.GONE)
            views.setTextViewText(R.id.widget_snippet, "手账本已轻轻合上")
            val subText = if (resolved.effectiveTodayRecorded) {
                "今日已记 · 轻触解锁查看贴纸"
            } else {
                "轻触解锁查看今日贴纸与评语"
            }
            views.setTextViewText(R.id.widget_lock_hint, subText)
            views.setViewVisibility(R.id.widget_lock_hint, if (isTightHeight) View.GONE else View.VISIBLE)

            views.setViewVisibility(R.id.widget_dots_container, View.GONE)
            views.setTextViewText(R.id.widget_footer_status, "隐私保护中")
            views.setViewVisibility(R.id.widget_footer_status, if (isCompact) View.GONE else View.VISIBLE)
            views.setViewVisibility(R.id.widget_cycle_btn, View.GONE)
            views.setTextViewText(R.id.widget_capture_label, "拍一张")
        }

        private fun bindSingleMetaIcon(views: RemoteViews, mood: String?, weather: String?) {
            val iconRes = WidgetIconMapper.moodIconRes(mood)
                ?: WidgetIconMapper.weatherIconRes(weather)
            if (iconRes == null) {
                views.setViewVisibility(R.id.widget_meta_icon, View.GONE)
                return
            }
            views.setImageViewResource(R.id.widget_meta_icon, iconRes)
            views.setViewVisibility(R.id.widget_meta_icon, View.VISIBLE)
        }

        private fun bindRecent7Dots(
            views: RemoteViews,
            resolved: ResolvedWidgetState,
            showDots: Boolean,
        ) {
            if (!showDots || resolved.recent7Days.size != 7) {
                views.setViewVisibility(R.id.widget_dots_container, View.GONE)
                return
            }
            views.setViewVisibility(R.id.widget_dots_container, View.VISIBLE)
            for (i in 0 until 6) {
                val recorded = resolved.recent7Days[i].recorded
                views.setImageViewResource(
                    DOT_VIEW_IDS[i],
                    if (recorded) R.drawable.widget_dot_filled else R.drawable.widget_dot_empty,
                )
            }
            views.setImageViewResource(
                DOT_VIEW_IDS[6],
                if (resolved.effectiveTodayRecorded) R.drawable.widget_dot_today_filled else R.drawable.widget_dot_today_ring,
            )
        }
    }
}
