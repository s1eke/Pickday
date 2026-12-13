package app.pickday.journal

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.pickday.journal.widget.WidgetAssetStore
import app.pickday.journal.widget.WidgetDayDot
import app.pickday.journal.widget.WidgetIpcBudget
import app.pickday.journal.widget.WidgetMemoryCard
import app.pickday.journal.widget.WidgetStateResolver
import app.pickday.journal.widget.WidgetSyncState
import app.pickday.journal.widget.WidgetViews
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.LocalDate
import java.util.UUID
import kotlin.math.roundToInt

@RunWith(AndroidJUnit4::class)
class WidgetViewsTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext
    private val today = LocalDate.of(2026, 12, 12)
    private val flower = UUID.randomUUID().toString()
    private val ticket = UUID.randomUUID().toString()
    private val state = WidgetSyncState(
        syncedDate = today.toString(), streak = 2, todayRecorded = true,
        recent7Days = (6 downTo 0).map { WidgetDayDot(today.minusDays(it.toLong()).toString(), it != 2 && it != 4) },
        deck = listOf(
            WidgetMemoryCard(
                today.toString(), source = "today", snippet = "带一朵花回家", stickerLabel = "小雏菊",
                visualKey = flower, visualKind = "sticker", collageKeys = listOf(flower, ticket),
                weather = "sunny", mood = "happy",
            ),
            WidgetMemoryCard(
                today.minusYears(1).toString(), source = "memory", snippet = "坐上了旋转木马", stickerLabel = "游园票",
                visualKey = ticket, visualKind = "sticker",
            ),
        ),
    )

    private fun options(width: Int, height: Int) = Bundle().apply {
        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width)
        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height)
    }

    private fun place(context: Context, view: View, width: Int, height: Int) {
        fun spec(dp: Int) = View.MeasureSpec.makeMeasureSpec(
            (dp * context.resources.displayMetrics.density).roundToInt(), View.MeasureSpec.EXACTLY,
        )
        view.measure(spec(width), spec(height))
        view.layout(0, 0, view.measuredWidth, view.measuredHeight)
    }

    @Test fun bindsAtLauncherSizesAndClearsReusedViewsOnLock() {
        val samples = mapOf(flower to R.drawable.widget_pressed_daisy, ticket to R.drawable.widget_retro_ticket)
        try {
            for ((key, id) in samples) {
                val data = app.resources.openRawResource(id).use { it.readBytes() }
                assertTrue(WidgetAssetStore.saveBytesAtomic(app, key, data))
            }
            for ((frame, width, height) in listOf(
                Triple(false, 220, 104), Triple(false, 320, 156), Triple(false, 420, 260),
                Triple(true, 110, 110), Triple(true, 156, 156), Triple(true, 260, 260),
            )) {
                val opts = options(width, height)
                val content = WidgetViews.build(app, 70001, frame, opts, WidgetStateResolver.resolve(state, today))
                val locked = WidgetViews.build(app, 70001, frame, opts,
                    WidgetStateResolver.resolve(state.copy(privacyLocked = true), today))
                instrumentation.runOnMainSync {
                    val view = content.apply(app, FrameLayout(app))
                    place(app, view, width, height)
                    val image = view.findViewById<ImageView>(R.id.widget_art)
                    val caption = view.findViewById<TextView>(R.id.widget_caption)
                    val camera = view.findViewById<View>(R.id.widget_camera)
                    val cycle = view.findViewById<View>(R.id.widget_cycle)
                    val bitmap = (image.drawable as BitmapDrawable).bitmap
                    assertTrue(bitmap.byteCount in 1..WidgetIpcBudget.MAX_SINGLE_BITMAP_BYTES)
                    assertTrue(image.height > 0 && image.width > 0)
                    assertEquals(if (frame) "小雏菊" else "带一朵花回家", caption.text.toString())
                    assertTrue(camera.hasOnClickListeners() && cycle.hasOnClickListeners())
                    locked.reapply(app, view)
                    assertFalse(image.drawable is BitmapDrawable)
                    assertEquals("手账已锁定", caption.text.toString())
                    assertEquals(View.GONE, camera.visibility)
                    assertEquals(View.GONE, cycle.visibility)
                    assertFalse(camera.hasOnClickListeners() || cycle.hasOnClickListeners())
                    if (!frame) {
                        assertEquals(View.GONE, view.findViewById<View>(R.id.widget_week).visibility)
                        assertEquals("", view.findViewById<TextView>(R.id.widget_streak).text.toString())
                        assertEquals(View.GONE, view.findViewById<View>(R.id.widget_weather).visibility)
                        assertEquals(null, view.findViewById<View>(R.id.widget_weather).contentDescription)
                    }
                    content.reapply(app, view)
                    assertEquals(View.VISIBLE, camera.visibility)
                    assertEquals(View.VISIBLE, cycle.visibility)
                }
            }
            if (InstrumentationRegistry.getArguments().getString("screenshots") == "true") renderSamples()
        } finally {
            for (key in samples.keys) File(WidgetAssetStore.cacheDir(app), key).delete()
        }
    }

    @Test fun fitsMinimumSizesAtDoubleFontScale() {
        val context = app.createConfigurationContext(Configuration(app.resources.configuration).apply {
            fontScale = 2f
        })
        for ((frame, width, height) in listOf(Triple(true, 110, 110), Triple(false, 220, 104))) {
            val resolved = WidgetStateResolver.resolve(state, today)
            val rv = WidgetViews.build(context, 70003, frame, options(width, height), resolved)
            instrumentation.runOnMainSync {
                val view = rv.apply(context, FrameLayout(context))
                place(context, view, width, height)
                val caption = view.findViewById<TextView>(R.id.widget_caption)
                assertTrue(caption.height > 0)
                assertTrue(caption.layout.getEllipsisStart(0) != 0 ||
                    caption.layout.getEllipsisCount(0) == 0)
                if (!frame) {
                    for (id in listOf(R.id.widget_day, R.id.widget_month)) {
                        val line = view.findViewById<TextView>(id)
                        assertEquals(0, line.layout.getEllipsisCount(0))
                        assertTrue(line.layout.height <= line.height)
                    }
                }
            }
        }
    }

    /** Opt-in visual regression sheet built entirely from synthetic data and bundled artwork. */
    private fun renderSamples() {
        val sheet = Bitmap.createBitmap(1080, 1424, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(sheet)
        canvas.drawColor(0xffc6cec4.toInt())
        val states = listOf(state, state, WidgetSyncState(), state.copy(privacyLocked = true))
        states.forEachIndexed { row, sample ->
            val config = Configuration(app.resources.configuration).apply {
                fontScale = 1f
                densityDpi = 320
                val night = if (row == 1) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
                uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
            }
            val context = app.createConfigurationContext(config)
            val resolved = WidgetStateResolver.resolve(sample, today, if (row == 1) 1 else 0)
            for (frame in listOf(false, true)) {
                val width = if (frame) 156 else 320
                val rv = WidgetViews.build(context, 70002, frame, options(width, 156), resolved)
                instrumentation.runOnMainSync {
                    val view = rv.apply(context, FrameLayout(context))
                    place(context, view, width, 156)
                    canvas.save()
                    canvas.translate(if (frame) 720f else 48f, 40f + row * 344f)
                    canvas.scale(width * 2f / view.width, 312f / view.height)
                    view.draw(canvas)
                    canvas.restore()
                }
            }
        }
        File(app.filesDir, "widget-samples.png").outputStream().use {
            sheet.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
        sheet.recycle()
    }
}
