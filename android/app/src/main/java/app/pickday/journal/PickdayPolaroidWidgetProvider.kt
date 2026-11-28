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
 * Compact V2 2x2 Android home screen widget provider for Pickday (拾光 · 贴纸相框).
 * Frameless ~75% big die-cut sticker directly on warm grid paper with translucent frosted corner pills
 * and all-state in-widget memory/sticker cycling.
 */
class PickdayPolaroidWidgetProvider : AppWidgetProvider() {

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
        private const val PROVIDER_TAG = "polaroid"
        private const val PROVIDER_OFFSET = 450_000

        fun updateAllWidgets(context: Context?) {
            if (context == null) return
            val manager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, PickdayPolaroidWidgetProvider::class.java)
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
            val isCompact = WidgetStateResolver.isPolaroidCompact(minWidthDp, minHeightDp)
            val isNight = WidgetRefreshScheduler.isNightMode(context)

            val views = RemoteViews(context.packageName, R.layout.widget_polaroid)
            views.setTextViewTextSize(
                R.id.polaroid_caption,
                TypedValue.COMPLEX_UNIT_SP,
                if (isCompact) 10.5f else 11f,
            )

            // Render single IPC-safe frameless big sticker bitmap (272x272 ARGB_8888 = 289 KB <= 350 KB)
            val stageBmp = WidgetCardCanvasRenderer.renderPolaroidStage(context, resolved, isNight)
            views.setImageViewBitmap(R.id.polaroid_stage_image, stageBmp)

            val mainAction: String
            val mainDate: String?

            when (resolved.mode) {
                WidgetVisualMode.TODAY_RECORDED -> {
                    bindTodayRecorded(context, views, resolved, nowDate)
                    mainAction = resolved.tapTargetAction
                    mainDate = resolved.tapTargetDate
                }
                WidgetVisualMode.MEMORY_THROWBACK -> {
                    bindMemoryOrLibrary(context, views, resolved)
                    mainAction = resolved.tapTargetAction
                    mainDate = resolved.tapTargetDate
                }
                WidgetVisualMode.FIRST_TIME_EMPTY -> {
                    bindFirstTimeEmpty(context, views, nowDate)
                    mainAction = "capture"
                    mainDate = null
                }
                WidgetVisualMode.PRIVACY_LOCKED -> {
                    bindPrivacyLocked(context, views)
                    mainAction = "today"
                    mainDate = null
                }
            }

            views.setOnClickPendingIntent(
                R.id.polaroid_root,
                WidgetIconMapper.buildLaunchPendingIntent(
                    context = context,
                    providerTag = PROVIDER_TAG,
                    providerOffset = PROVIDER_OFFSET,
                    appWidgetId = appWidgetId,
                    slot = WidgetIconMapper.SLOT_MAIN_CARD,
                    pickdayAction = mainAction,
                    targetDate = mainDate,
                ),
            )
            views.setOnClickPendingIntent(
                R.id.polaroid_capture_btn,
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
            views.setOnClickPendingIntent(
                R.id.polaroid_empty_cta,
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
                    R.id.polaroid_cycle_btn,
                    WidgetIconMapper.buildCycleMemoryPendingIntent(
                        context = context,
                        providerClass = PickdayPolaroidWidgetProvider::class.java,
                        providerTag = PROVIDER_TAG,
                        providerOffset = PROVIDER_OFFSET,
                        appWidgetId = appWidgetId,
                    ),
                )
            }

            manager.updateAppWidget(appWidgetId, views)
        }

        private fun setBadgePillPadding(context: Context, views: RemoteViews, hasPillBg: Boolean) {
            if (!hasPillBg) {
                views.setViewPadding(R.id.polaroid_top_badge, 0, 0, 0, 0)
                return
            }
            val d = context.resources.displayMetrics.density
            val hPad = (7f * d).toInt()
            val vPad = (2f * d).toInt()
            views.setViewPadding(R.id.polaroid_top_badge, hPad, vPad, hPad, vPad)
        }

        private fun bindTodayRecorded(
            context: Context,
            views: RemoteViews,
            resolved: ResolvedWidgetState,
            nowDate: LocalDate,
        ) {
            val card = resolved.activeCard
            views.setViewVisibility(R.id.polaroid_brand_icon, View.GONE)
            views.setInt(R.id.polaroid_top_badge, "setBackgroundResource", R.drawable.widget_frosted_pill_bg)
            setBadgePillPadding(context, views, hasPillBg = true)
            views.setTextColor(
                R.id.polaroid_top_badge,
                ContextCompat.getColor(context, R.color.widget_today_pill_ink),
            )
            views.setTextViewText(R.id.polaroid_top_badge, "• ${WidgetFormatters.formatCompactDate(nowDate)} 今日")
            views.setViewVisibility(R.id.polaroid_top_date, View.GONE)

            // V2: enable ↻ cycling even on Today whenever active deck has > 1 cards!
            if (resolved.canCycleMemory) {
                views.setViewVisibility(R.id.polaroid_cycle_btn, View.VISIBLE)
                views.setViewVisibility(R.id.polaroid_top_icon, View.GONE)
            } else {
                views.setViewVisibility(R.id.polaroid_cycle_btn, View.GONE)
                val topIcon = WidgetIconMapper.moodIconRes(card?.mood)
                    ?: WidgetIconMapper.weatherIconRes(card?.weather)
                if (topIcon != null) {
                    views.setImageViewResource(R.id.polaroid_top_icon, topIcon)
                    views.setViewVisibility(R.id.polaroid_top_icon, View.VISIBLE)
                } else {
                    views.setViewVisibility(R.id.polaroid_top_icon, View.GONE)
                }
            }

            val caption = card?.snippet.orEmpty().ifBlank {
                card?.stickerLabel?.ifBlank { null } ?: "今天已记一笔"
            }
            views.setViewVisibility(R.id.polaroid_footer_row, View.VISIBLE)
            views.setViewVisibility(R.id.polaroid_empty_cta, View.GONE)
            views.setViewVisibility(R.id.polaroid_locked_caption, View.GONE)
            views.setViewVisibility(R.id.polaroid_capture_btn, View.VISIBLE)
            views.setTextViewText(R.id.polaroid_caption, caption)
        }

        private fun bindMemoryOrLibrary(
            context: Context,
            views: RemoteViews,
            resolved: ResolvedWidgetState,
        ) {
            val card = resolved.activeCard ?: return
            val pastDate = WidgetFormatters.parseIsoDate(card.date)
            val compactDate = if (pastDate != null) WidgetFormatters.formatCompactDate(pastDate) else card.date

            views.setViewVisibility(R.id.polaroid_brand_icon, View.GONE)
            views.setInt(R.id.polaroid_top_badge, "setBackgroundResource", R.drawable.widget_frosted_pill_bg)
            setBadgePillPadding(context, views, hasPillBg = true)

            when {
                card.source == "library" -> {
                    views.setTextColor(
                        R.id.polaroid_top_badge,
                        ContextCompat.getColor(context, R.color.widget_accent_memory_ink),
                    )
                    views.setTextViewText(R.id.polaroid_top_badge, "• 贴纸库 · 好物")
                }
                card.isAnniversary && card.yearsAgo > 0 -> {
                    views.setTextColor(
                        R.id.polaroid_top_badge,
                        ContextCompat.getColor(context, R.color.widget_accent_anniv_ink),
                    )
                    views.setTextViewText(R.id.polaroid_top_badge, "• ${card.yearsAgo}年前 · $compactDate")
                }
                else -> {
                    views.setTextColor(
                        R.id.polaroid_top_badge,
                        ContextCompat.getColor(context, R.color.widget_accent_memory_ink),
                    )
                    views.setTextViewText(R.id.polaroid_top_badge, "• 往日 · $compactDate")
                }
            }

            views.setViewVisibility(R.id.polaroid_top_date, View.GONE)
            views.setViewVisibility(R.id.polaroid_top_icon, View.GONE)
            views.setViewVisibility(
                R.id.polaroid_cycle_btn,
                if (resolved.canCycleMemory) View.VISIBLE else View.GONE,
            )

            val caption = card.snippet.ifBlank {
                card.stickerLabel?.ifBlank { null }
                    ?: if (card.source == "library") "我的贴纸好物" else "点开重温这一天"
            }
            views.setViewVisibility(R.id.polaroid_footer_row, View.VISIBLE)
            views.setViewVisibility(R.id.polaroid_empty_cta, View.GONE)
            views.setViewVisibility(R.id.polaroid_locked_caption, View.GONE)
            views.setViewVisibility(R.id.polaroid_capture_btn, View.VISIBLE)
            views.setTextViewText(R.id.polaroid_caption, caption)
        }

        private fun bindFirstTimeEmpty(
            context: Context,
            views: RemoteViews,
            nowDate: LocalDate,
        ) {
            views.setViewVisibility(R.id.polaroid_brand_icon, View.VISIBLE)
            views.setInt(R.id.polaroid_top_badge, "setBackgroundResource", android.R.color.transparent)
            setBadgePillPadding(context, views, hasPillBg = false)
            views.setTextColor(
                R.id.polaroid_top_badge,
                ContextCompat.getColor(context, R.color.widget_ink_primary),
            )
            views.setTextViewText(R.id.polaroid_top_badge, "拾光")
            views.setTextViewText(R.id.polaroid_top_date, WidgetFormatters.formatCompactDate(nowDate))
            views.setViewVisibility(R.id.polaroid_top_date, View.VISIBLE)
            views.setViewVisibility(R.id.polaroid_top_icon, View.GONE)
            views.setViewVisibility(R.id.polaroid_cycle_btn, View.GONE)

            views.setViewVisibility(R.id.polaroid_footer_row, View.GONE)
            views.setViewVisibility(R.id.polaroid_locked_caption, View.GONE)
            views.setViewVisibility(R.id.polaroid_empty_cta, View.VISIBLE)
        }

        private fun bindPrivacyLocked(context: Context, views: RemoteViews) {
            views.setViewVisibility(R.id.polaroid_brand_icon, View.VISIBLE)
            views.setInt(R.id.polaroid_top_badge, "setBackgroundResource", android.R.color.transparent)
            setBadgePillPadding(context, views, hasPillBg = false)
            views.setTextColor(
                R.id.polaroid_top_badge,
                ContextCompat.getColor(context, R.color.widget_ink_primary),
            )
            views.setTextViewText(R.id.polaroid_top_badge, "拾光")
            views.setViewVisibility(R.id.polaroid_top_date, View.GONE)
            views.setImageViewResource(R.id.polaroid_top_icon, R.drawable.ic_widget_lock)
            views.setViewVisibility(R.id.polaroid_top_icon, View.VISIBLE)
            views.setViewVisibility(R.id.polaroid_cycle_btn, View.GONE)

            views.setViewVisibility(R.id.polaroid_footer_row, View.GONE)
            views.setViewVisibility(R.id.polaroid_empty_cta, View.GONE)
            views.setViewVisibility(R.id.polaroid_locked_caption, View.VISIBLE)
        }
    }
}
