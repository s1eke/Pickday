package app.pickday.journal.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.core.graphics.createBitmap
import androidx.core.graphics.withTranslation
import kotlin.math.min

/** Only the artwork travels as pixels. Dates, captions, controls and the mat stay native. */
object WidgetCardCanvasRenderer {
    // Positions and bounds are fractions of the artwork area, back to front.
    private data class Slot(val x: Float, val y: Float, val w: Float, val h: Float, val tilt: Float)

    private val solo = listOf(Slot(.5f, .5f, .91f, .91f, -3f))
    private val pair = listOf(
        Slot(.32f, .46f, .59f, .76f, -10f),
        Slot(.67f, .55f, .58f, .78f, 8f),
    )
    private val trio = listOf(
        Slot(.24f, .57f, .41f, .63f, -13f),
        Slot(.76f, .46f, .41f, .65f, 11f),
        Slot(.5f, .49f, .54f, .85f, -4f),
    )

    fun render(context: Context, card: WidgetMemoryCard, size: WidgetSize, canCycle: Boolean): Bitmap? {
        val images = mutableListOf<Bitmap>()
        val single = size.frame || size.compact || card.visualKind == "page"
        try {
            for (key in (listOfNotNull(card.visualKey) + card.collageKeys).distinct()) {
                val image = WidgetAssetStore.decodeBitmapSafe(context, key) ?: continue
                images.add(image)
                if (single || images.size == WidgetSyncState.MAX_COLLAGE_KEYS) break
            }
            val slots = when (images.size) {
                0 -> return null
                1 -> if (size.frame && canCycle) listOf(photoSlot(images.first(), size)) else solo
                2 -> pair
                else -> trio
            }
            val (width, height) = size.stagePixels()
            val result = createBitmap(width, height)
            val canvas = Canvas(result)
            // The primary sticker always gets the foreground position.
            slots.forEachIndexed { index, slot ->
                draw(canvas, images[images.lastIndex - index], slot, card.visualKind == "page")
            }
            return result
        } finally {
            images.forEach { it.recycle() }
        }
    }

    // The 29dp button is centered in a 44dp touch target. Keep the largest possible
    // photo to its left or below it, only moving the center as far as necessary.
    private fun photoSlot(source: Bitmap, size: WidgetSize): Slot {
        val w = (size.width - 14).coerceAtLeast(1).toFloat()
        val h = (size.height - 51).coerceAtLeast(1).toFloat()
        val clearance = min(37f, min(w, h) * .65f)
        val scale = min(w * .91f / source.width, h * .91f / source.height)
        val width = source.width * scale
        val height = source.height * scale
        val left = (w * .95f - clearance) / width
        val below = (h * .95f - clearance) / height
        val fit = maxOf(left, below).coerceAtMost(1f)
        val dx = maxOf(0f, (clearance + width * fit / 2f) / w - .5f)
        val dy = maxOf(0f, (clearance + height * fit / 2f) / h - .5f)
        val shiftLeft = if (fit == 1f) dx < dy else left > below
        val x = if (shiftLeft) .5f - dx else .5f
        val y = if (shiftLeft) .5f else .5f + dy
        return Slot(x, y, .91f * fit, .91f * fit, -3f)
    }

    private fun draw(canvas: Canvas, source: Bitmap, slot: Slot, page: Boolean) {
        val w = canvas.width.toFloat()
        val h = canvas.height.toFloat()
        val scale = min(w * slot.w / source.width, h * slot.h / source.height)
        val dx = source.width * scale / 2f
        val dy = source.height * scale / 2f
        val rect = RectF(-dx, -dy, dx, dy)
        val unit = min(w, h) / 100f
        val ink = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        canvas.withTranslation(w * slot.x, h * slot.y) {
            rotate(slot.tilt)
            if (page) {
                val border = RectF(rect).apply { inset(-1.3f * unit, -1.3f * unit) }
                ink.color = 0xfffffdf8.toInt()
                ink.setShadowLayer(2f * unit, 0f, unit, 0x50342115)
                drawRoundRect(border, unit, unit, ink)
                ink.clearShadowLayer()
            } else {
                // The saved cutout already includes a white border. Shadow its alpha once.
                val offsets = IntArray(2)
                val blur = Paint().apply {
                    maskFilter = BlurMaskFilter((1.4f * unit / scale).coerceIn(1f, 16f), BlurMaskFilter.Blur.NORMAL)
                }
                val shadow = source.extractAlpha(blur, offsets)
                try {
                    val left = rect.left + offsets[0] * scale
                    val top = rect.top + offsets[1] * scale + unit
                    ink.color = 0x48342115
                    drawBitmap(shadow, null, RectF(left, top, left + shadow.width * scale, top + shadow.height * scale), ink)
                } finally {
                    shadow.recycle()
                }
            }
            ink.alpha = 255
            drawBitmap(source, null, rect, ink)
        }
    }
}
