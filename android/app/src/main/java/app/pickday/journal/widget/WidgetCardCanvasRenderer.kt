package app.pickday.journal.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import java.time.LocalDate
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Offscreen Canvas V2 Sticker-First renderer for Pickday:
 * - 4x2 Desk Collage Stage: 300x280px ARGB_8888 (336,000 B = 328 KB <= 350 KB IPC budget)
 *   Renders 1 huge (~80%) or 2-3 artfully overlapping die-cut user cutout stickers directly on transparent canvas.
 * - 2x2 Frameless Big Sticker: 272x272px ARGB_8888 (295,936 B = 289 KB <= 350 KB IPC budget)
 *   Renders a single ~75% hero die-cut sticker directly over subtle warm grid paper.
 *
 * Zero nested trays, zero Polaroid boxes, zero inner mats. Every decoded source & alpha Bitmap
 * is recycled inside try/finally blocks; missing or corrupt companion files are skipped cleanly.
 */
object WidgetCardCanvasRenderer {

    private data class Palette(
        val ambientGlow: Int,
        val cardBg: Int,
        val cardStroke: Int,
        val shadowBase: Int,
        val inkPrimary: Int,
        val inkMuted: Int,
        val dashedLine: Int,
        val envelopeBg: Int,
        val envelopeFlap: Int,
        val envelopeStroke: Int,
        val sealOuter: Int,
        val sealInner: Int,
        val sealRim: Int,
        val sealEmboss: Int,
        val brandAccent: Int,
        val brandAccentSoft: Int,
        val brandAmber: Int,
        val tapeTodayBg: Int,
        val tapeTodayStripe: Int,
        val tapeMemoryBg: Int,
        val tapeMemoryDot: Int,
        val tapeAnnivBg: Int,
        val tapeAnnivDot: Int,
        val tapeLibraryBg: Int,
        val tapeLibraryDot: Int,
        val dieCutRim: Int,
        val dieCutHairline: Int,
    )

    private fun palette(isNight: Boolean): Palette = if (!isNight) {
        Palette(
            ambientGlow = Color.argb(82, 241, 224, 199),
            cardBg = Color.parseColor("#FFFEFA"),
            cardStroke = Color.parseColor("#E6D6C2"),
            shadowBase = Color.parseColor("#3B281B"),
            inkPrimary = Color.parseColor("#3F2E23"),
            inkMuted = Color.parseColor("#786352"),
            dashedLine = Color.parseColor("#D5C0A7"),
            envelopeBg = Color.parseColor("#F1E4D3"),
            envelopeFlap = Color.parseColor("#E9D9C4"),
            envelopeStroke = Color.parseColor("#D4BFA6"),
            sealOuter = Color.parseColor("#C25A34"),
            sealInner = Color.parseColor("#AE4B28"),
            sealRim = Color.parseColor("#D8724B"),
            sealEmboss = Color.parseColor("#F7DFCE"),
            brandAccent = Color.parseColor("#E58F6B"),
            brandAccentSoft = Color.parseColor("#F5B79B"),
            brandAmber = Color.parseColor("#E2A44D"),
            tapeTodayBg = Color.argb(200, 229, 143, 107),
            tapeTodayStripe = Color.argb(122, 255, 250, 242),
            tapeMemoryBg = Color.argb(208, 105, 166, 150),
            tapeMemoryDot = Color.argb(196, 255, 251, 244),
            tapeAnnivBg = Color.argb(212, 214, 151, 56),
            tapeAnnivDot = Color.argb(204, 255, 249, 235),
            tapeLibraryBg = Color.argb(206, 114, 168, 154),
            tapeLibraryDot = Color.argb(196, 255, 251, 244),
            dieCutRim = Color.parseColor("#FFFDF8"),
            dieCutHairline = Color.argb(30, 63, 46, 35),
        )
    } else {
        Palette(
            ambientGlow = Color.argb(60, 74, 61, 50),
            cardBg = Color.parseColor("#3A312A"),
            cardStroke = Color.parseColor("#54473D"),
            shadowBase = Color.parseColor("#0D0907"),
            inkPrimary = Color.parseColor("#F4EADC"),
            inkMuted = Color.parseColor("#B5A291"),
            dashedLine = Color.parseColor("#5A4C41"),
            envelopeBg = Color.parseColor("#352C25"),
            envelopeFlap = Color.parseColor("#3E342C"),
            envelopeStroke = Color.parseColor("#55483D"),
            sealOuter = Color.parseColor("#C25A34"),
            sealInner = Color.parseColor("#A44524"),
            sealRim = Color.parseColor("#DC7851"),
            sealEmboss = Color.parseColor("#F5DFCE"),
            brandAccent = Color.parseColor("#E89572"),
            brandAccentSoft = Color.parseColor("#BA6F51"),
            brandAmber = Color.parseColor("#EBB05A"),
            tapeTodayBg = Color.argb(208, 219, 128, 92),
            tapeTodayStripe = Color.argb(102, 255, 245, 232),
            tapeMemoryBg = Color.argb(212, 108, 166, 150),
            tapeMemoryDot = Color.argb(192, 244, 234, 220),
            tapeAnnivBg = Color.argb(212, 217, 157, 68),
            tapeAnnivDot = Color.argb(198, 255, 244, 220),
            tapeLibraryBg = Color.argb(210, 110, 168, 154),
            tapeLibraryDot = Color.argb(192, 244, 234, 220),
            dieCutRim = Color.parseColor("#F3EADF"),
            dieCutHairline = Color.argb(44, 13, 9, 7),
        )
    }

    private enum class WashiStyle { TODAY_STRIPE, MEMORY_DOT, ANNIV_DOT, LIBRARY_DOT }

    private fun resolveWashiStyle(card: WidgetMemoryCard?, isToday: Boolean): WashiStyle = when {
        isToday || card?.source == "today" -> WashiStyle.TODAY_STRIPE
        card?.isAnniversary == true -> WashiStyle.ANNIV_DOT
        card?.source == "library" -> WashiStyle.LIBRARY_DOT
        else -> WashiStyle.MEMORY_DOT
    }

    private fun stableTiltDeg(seedKey: String?, minDeg: Float = -3.5f, maxDeg: Float = 3.2f): Float {
        if (seedKey.isNullOrEmpty()) return -2.6f
        val hash = abs(seedKey.hashCode()) % 100
        return minDeg + (hash / 99f) * (maxDeg - minDeg)
    }

    fun renderDeskStage(
        context: Context,
        resolved: ResolvedWidgetState,
        isNight: Boolean,
    ): Bitmap {
        val w = WidgetIpcBudget.DESK_STAGE_W
        val h = WidgetIpcBudget.DESK_STAGE_H
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val p = palette(isNight)

        when (resolved.mode) {
            WidgetVisualMode.PRIVACY_LOCKED -> {
                drawWaxSealedEnvelope(
                    canvas = canvas,
                    bounds = RectF(36f, 50f, w - 36f, h - 50f),
                    p = p,
                    isNight = isNight,
                )
            }
            WidgetVisualMode.FIRST_TIME_EMPTY -> {
                drawFramelessWelcomeEmblem(
                    canvas = canvas,
                    cx = w * 0.50f,
                    cy = h * 0.50f,
                    emblemSize = 114f,
                    glowRadius = 98f,
                    p = p,
                    isNight = isNight,
                )
            }
            WidgetVisualMode.TODAY_RECORDED,
            WidgetVisualMode.MEMORY_THROWBACK,
            -> {
                val card = resolved.activeCard
                val isToday = resolved.mode == WidgetVisualMode.TODAY_RECORDED
                val washiStyle = resolveWashiStyle(card, isToday)

                if (!resolved.privacyLocked && card != null && card.visualKind == "sticker") {
                    val keys = resolveStickerKeysForCollage(card)
                    val decoded = ArrayList<Bitmap>(keys.size)
                    try {
                        for (k in keys) {
                            val bmp = WidgetAssetStore.decodeBitmapSafe(context, k)
                            if (bmp != null) decoded.add(bmp)
                            if (decoded.size >= WidgetSyncState.MAX_COLLAGE_KEYS) break
                        }
                        if (decoded.isNotEmpty()) {
                            drawDeskStickerCollage(
                                canvas = canvas,
                                w = w.toFloat(),
                                h = h.toFloat(),
                                stickers = decoded,
                                primarySeedKey = card.visualKey,
                                washiStyle = washiStyle,
                                p = p,
                                isNight = isNight,
                            )
                        } else {
                            drawFramelessDateStamp(canvas, RectF(48f, 38f, w - 48f, h - 38f), card, washiStyle, p, isNight)
                        }
                    } finally {
                        for (b in decoded) {
                            if (!b.isRecycled) b.recycle()
                        }
                    }
                } else if (!resolved.privacyLocked && card?.visualKind == "page" && card.visualKey != null) {
                    val pageBmp = WidgetAssetStore.decodeBitmapSafe(context, card.visualKey)
                    try {
                        if (pageBmp != null) {
                            drawFramelessPageCard(
                                canvas = canvas,
                                cardRect = RectF(56f, 26f, w - 56f, h - 22f),
                                tiltDeg = -2.4f,
                                pageBmp = pageBmp,
                                washiStyle = washiStyle,
                                p = p,
                                isNight = isNight,
                            )
                        } else {
                            drawFramelessDateStamp(canvas, RectF(48f, 38f, w - 48f, h - 38f), card, washiStyle, p, isNight)
                        }
                    } finally {
                        if (pageBmp != null && !pageBmp.isRecycled) pageBmp.recycle()
                    }
                } else {
                    drawFramelessDateStamp(canvas, RectF(48f, 38f, w - 48f, h - 38f), card, washiStyle, p, isNight)
                }
            }
        }
        return bitmap
    }

    fun renderPolaroidStage(
        context: Context,
        resolved: ResolvedWidgetState,
        isNight: Boolean,
    ): Bitmap {
        val w = WidgetIpcBudget.POLAROID_STAGE_W
        val h = WidgetIpcBudget.POLAROID_STAGE_H
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val p = palette(isNight)

        when (resolved.mode) {
            WidgetVisualMode.PRIVACY_LOCKED -> {
                drawWaxSealedEnvelope(
                    canvas = canvas,
                    bounds = RectF(34f, 48f, w - 34f, h - 56f),
                    p = p,
                    isNight = isNight,
                )
            }
            WidgetVisualMode.FIRST_TIME_EMPTY -> {
                drawFramelessWelcomeEmblem(
                    canvas = canvas,
                    cx = w * 0.50f,
                    cy = h * 0.46f,
                    emblemSize = 104f,
                    glowRadius = 90f,
                    p = p,
                    isNight = isNight,
                )
            }
            WidgetVisualMode.TODAY_RECORDED,
            WidgetVisualMode.MEMORY_THROWBACK,
            -> {
                val card = resolved.activeCard
                val isToday = resolved.mode == WidgetVisualMode.TODAY_RECORDED
                val washiStyle = resolveWashiStyle(card, isToday)
                val sourceBmp = if (!resolved.privacyLocked && card?.visualKey != null) {
                    WidgetAssetStore.decodeBitmapSafe(context, card.visualKey)
                } else {
                    null
                }
                try {
                    if (sourceBmp != null && card?.visualKind == "sticker") {
                        // Frameless ~75% big die-cut sticker directly on warm grid paper
                        drawSoftAmbientGlow(canvas, w * 0.50f, h * 0.49f, w * 0.38f, p)
                        val availW = w - 36f // 236px
                        val availH = h - 46f // 226px (inset top=20, bottom=26)
                        val cx = w * 0.50f
                        val cy = 20f + availH * 0.50f
                        val tilt = stableTiltDeg(card.visualKey)
                        val bounds = drawFloatingDieCutSticker(
                            canvas = canvas,
                            sourceBmp = sourceBmp,
                            cx = cx,
                            cy = cy,
                            maxW = availW,
                            maxH = availH,
                            tiltDeg = tilt,
                            rimPx = 4.5f,
                            p = p,
                            isNight = isNight,
                        )
                        // Tiny translucent washi tape kissing top edge (54x14px, never shrinks sticker)
                        val tapeW = 54f
                        val tapeH = 14f
                        val tapeY = (bounds.top - tapeH * 0.35f).coerceAtLeast(10f)
                        val tapeRect = RectF(cx - tapeW / 2f, tapeY, cx + tapeW / 2f, tapeY + tapeH)
                        drawSerratedWashiTape(canvas, tapeRect, tiltDeg = if (tilt < 0f) 1.5f else -1.5f, washiStyle = washiStyle, p = p)
                    } else if (sourceBmp != null && card?.visualKind == "page") {
                        drawFramelessPageCard(
                            canvas = canvas,
                            cardRect = RectF(46f, 28f, w - 46f, h - 32f),
                            tiltDeg = -2.2f,
                            pageBmp = sourceBmp,
                            washiStyle = washiStyle,
                            p = p,
                            isNight = isNight,
                        )
                    } else {
                        drawFramelessDateStamp(canvas, RectF(46f, 40f, w - 46f, h - 44f), card, washiStyle, p, isNight)
                    }
                } finally {
                    if (sourceBmp != null && !sourceBmp.isRecycled) sourceBmp.recycle()
                }
            }
        }
        return bitmap
    }

    private fun resolveStickerKeysForCollage(card: WidgetMemoryCard): List<String> {
        if (card.collageKeys.isNotEmpty()) {
            return card.collageKeys.take(WidgetSyncState.MAX_COLLAGE_KEYS)
        }
        val key = card.visualKey ?: return emptyList()
        return listOf(key)
    }

    private fun drawDeskStickerCollage(
        canvas: Canvas,
        w: Float,
        h: Float,
        stickers: List<Bitmap>,
        primarySeedKey: String?,
        washiStyle: WashiStyle,
        p: Palette,
        isNight: Boolean,
    ) {
        // Whisper-soft circular warm ambient backdrop behind cluster (no box/tray!)
        drawSoftAmbientGlow(canvas, w * 0.50f, h * 0.51f, min(w, h) * 0.42f, p)

        when (stickers.size) {
            1 -> {
                val cx = w * 0.50f
                val cy = h * 0.51f
                val tilt = stableTiltDeg(primarySeedKey, -3.4f, -1.8f)
                val bounds = drawFloatingDieCutSticker(
                    canvas = canvas,
                    sourceBmp = stickers[0],
                    cx = cx,
                    cy = cy,
                    maxW = 232f,
                    maxH = 224f,
                    tiltDeg = tilt,
                    rimPx = 4.5f,
                    p = p,
                    isNight = isNight,
                )
                val tapeW = 64f
                val tapeH = 16f
                val tapeY = (bounds.top - tapeH * 0.4f).coerceAtLeast(10f)
                drawSerratedWashiTape(
                    canvas = canvas,
                    rect = RectF(cx - tapeW / 2f, tapeY, cx + tapeW / 2f, tapeY + tapeH),
                    tiltDeg = 1.6f,
                    washiStyle = washiStyle,
                    p = p,
                )
            }
            2 -> {
                // Back companion sticker (#2)
                drawFloatingDieCutSticker(
                    canvas = canvas,
                    sourceBmp = stickers[1],
                    cx = w * 0.66f,
                    cy = h * 0.34f,
                    maxW = 150f,
                    maxH = 150f,
                    tiltDeg = 8.5f,
                    rimPx = 4.0f,
                    p = p,
                    isNight = isNight,
                )
                // Foreground hero sticker (#1) crisply overlapping #2
                val heroCx = w * 0.39f
                val heroCy = h * 0.56f
                val heroBounds = drawFloatingDieCutSticker(
                    canvas = canvas,
                    sourceBmp = stickers[0],
                    cx = heroCx,
                    cy = heroCy,
                    maxW = 198f,
                    maxH = 198f,
                    tiltDeg = -4.5f,
                    rimPx = 4.5f,
                    p = p,
                    isNight = isNight,
                )
                val tapeW = 58f
                val tapeH = 15f
                val tapeY = (heroBounds.top - tapeH * 0.35f).coerceAtLeast(10f)
                drawSerratedWashiTape(
                    canvas = canvas,
                    rect = RectF(heroCx - tapeW / 2f, tapeY, heroCx + tapeW / 2f, tapeY + tapeH),
                    tiltDeg = -2.2f,
                    washiStyle = washiStyle,
                    p = p,
                )
            }
            else -> {
                // 3-sticker scrapbook cluster: back-left (#3) -> mid-right (#2) -> front hero (#1)
                // Coordinates keep >= 5px clean margin on all 4 edges even for dense rotated square stickers
                drawFloatingDieCutSticker(
                    canvas = canvas,
                    sourceBmp = stickers[2],
                    cx = w * 0.30f,
                    cy = h * 0.30f,
                    maxW = 128f,
                    maxH = 128f,
                    tiltDeg = -11.0f,
                    rimPx = 3.8f,
                    p = p,
                    isNight = isNight,
                )
                drawFloatingDieCutSticker(
                    canvas = canvas,
                    sourceBmp = stickers[1],
                    cx = w * 0.69f,
                    cy = h * 0.42f,
                    maxW = 142f,
                    maxH = 142f,
                    tiltDeg = 9.0f,
                    rimPx = 4.0f,
                    p = p,
                    isNight = isNight,
                )
                val heroCx = w * 0.44f
                val heroCy = h * 0.59f
                val heroBounds = drawFloatingDieCutSticker(
                    canvas = canvas,
                    sourceBmp = stickers[0],
                    cx = heroCx,
                    cy = heroCy,
                    maxW = 184f,
                    maxH = 184f,
                    tiltDeg = -3.2f,
                    rimPx = 4.5f,
                    p = p,
                    isNight = isNight,
                )
                val tapeW = 58f
                val tapeH = 15f
                val tapeY = (heroBounds.top - tapeH * 0.35f).coerceAtLeast(10f)
                drawSerratedWashiTape(
                    canvas = canvas,
                    rect = RectF(heroCx - tapeW / 2f, tapeY, heroCx + tapeW / 2f, tapeY + tapeH),
                    tiltDeg = -1.6f,
                    washiStyle = washiStyle,
                    p = p,
                )
            }
        }
    }

    /**
     * Draws a die-cut user cutout sticker with 4.5px warm-ivory vinyl contour, subtle outer hairline,
     * and 2-pass physical lift shadow directly on the transparent canvas.
     */
    private fun drawFloatingDieCutSticker(
        canvas: Canvas,
        sourceBmp: Bitmap,
        cx: Float,
        cy: Float,
        maxW: Float,
        maxH: Float,
        tiltDeg: Float,
        rimPx: Float,
        p: Palette,
        isNight: Boolean,
    ): RectF {
        val scale = min(maxW / sourceBmp.width.toFloat(), maxH / sourceBmp.height.toFloat())
        val drawW = (sourceBmp.width * scale).roundToInt().coerceAtLeast(1)
        val drawH = (sourceBmp.height * scale).roundToInt().coerceAtLeast(1)
        val left = cx - drawW / 2f
        val top = cy - drawH / 2f
        val destRect = RectF(left, top, left + drawW, top + drawH)
        val srcRect = Rect(0, 0, sourceBmp.width, sourceBmp.height)

        canvas.save()
        canvas.rotate(tiltDeg, cx, cy)

        val alphaBmp = runCatching { sourceBmp.extractAlpha() }.getOrNull()
        if (alphaBmp != null) {
            try {
                // Pass 1: Soft ambient lift shadow
                val ambientShadowPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                    color = Color.argb(
                        if (isNight) 115 else 34,
                        Color.red(p.shadowBase),
                        Color.green(p.shadowBase),
                        Color.blue(p.shadowBase),
                    )
                }
                val expandedShadow = RectF(destRect).apply {
                    inset(-rimPx, -rimPx)
                    offset(2.5f, 7.5f)
                }
                canvas.drawBitmap(alphaBmp, srcRect, expandedShadow, ambientShadowPaint)

                // Pass 2: Grounded contact shadow
                val contactShadowPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                    color = Color.argb(
                        if (isNight) 95 else 42,
                        Color.red(p.shadowBase),
                        Color.green(p.shadowBase),
                        Color.blue(p.shadowBase),
                    )
                }
                val contactShadow = RectF(destRect).apply {
                    inset(-rimPx * 0.7f, -rimPx * 0.7f)
                    offset(1f, 3f)
                }
                canvas.drawBitmap(alphaBmp, srcRect, contactShadow, contactShadowPaint)

                // Ultra-subtle outer rim hairline so white stickers stay crisp against cream grid paper
                val hairlinePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                    color = p.dieCutHairline
                }
                val outerR = rimPx + 0.8f
                for (i in 0 until 8) {
                    val angle = i * (PI / 4.0)
                    val dx = (cos(angle) * outerR).toFloat()
                    val dy = (sin(angle) * outerR).toFloat()
                    canvas.drawBitmap(alphaBmp, srcRect, RectF(destRect).apply { offset(dx, dy) }, hairlinePaint)
                }

                // 4.5px solid warm-ivory vinyl die-cut contour (inner + outer ring prevents gaps on thin stems)
                val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                    color = p.dieCutRim
                }
                val midR = rimPx * 0.55f
                for (i in 0 until 8) {
                    val angle = i * (PI / 4.0)
                    val dx = (cos(angle) * midR).toFloat()
                    val dy = (sin(angle) * midR).toFloat()
                    canvas.drawBitmap(alphaBmp, srcRect, RectF(destRect).apply { offset(dx, dy) }, rimPaint)
                }
                for (i in 0 until 12) {
                    val angle = i * (PI / 6.0)
                    val dx = (cos(angle) * rimPx).toFloat()
                    val dy = (sin(angle) * rimPx).toFloat()
                    canvas.drawBitmap(alphaBmp, srcRect, RectF(destRect).apply { offset(dx, dy) }, rimPaint)
                }
            } finally {
                if (!alphaBmp.isRecycled) alphaBmp.recycle()
            }
        }

        val bmpPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        canvas.drawBitmap(sourceBmp, srcRect, destRect, bmpPaint)
        canvas.restore()

        return RectF(left - rimPx, top - rimPx, left + drawW + rimPx, top + drawH + rimPx)
    }

    private fun drawFramelessPageCard(
        canvas: Canvas,
        cardRect: RectF,
        tiltDeg: Float,
        pageBmp: Bitmap,
        washiStyle: WashiStyle,
        p: Palette,
        isNight: Boolean,
    ) {
        val cx = cardRect.centerX()
        val cy = cardRect.centerY()
        val corner = 16f

        canvas.save()
        canvas.rotate(tiltDeg, cx, cy)
        drawSoftCardShadow(canvas, cardRect, corner, p.shadowBase, isNight)

        val clipPath = Path().apply {
            addRoundRect(cardRect, corner, corner, Path.Direction.CW)
        }
        canvas.save()
        canvas.clipPath(clipPath)

        val scale = maxOf(
            cardRect.width() / pageBmp.width.toFloat(),
            cardRect.height() / pageBmp.height.toFloat(),
        )
        val drawW = pageBmp.width * scale
        val drawH = pageBmp.height * scale
        val destRect = RectF(cx - drawW / 2f, cy - drawH / 2f, cx + drawW / 2f, cy + drawH / 2f)
        canvas.drawBitmap(pageBmp, null, destRect, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
        canvas.restore()

        val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 3f
            color = p.dieCutRim
        }
        canvas.drawRoundRect(cardRect, corner, corner, borderPaint)
        canvas.restore()

        val tapeW = 58f
        val tapeH = 15f
        drawSerratedWashiTape(
            canvas = canvas,
            rect = RectF(cx - tapeW / 2f, cardRect.top - tapeH * 0.4f, cx + tapeW / 2f, cardRect.top + tapeH * 0.6f),
            tiltDeg = 1.6f,
            washiStyle = washiStyle,
            p = p,
        )
    }

    private fun drawFramelessDateStamp(
        canvas: Canvas,
        cardRect: RectF,
        card: WidgetMemoryCard?,
        washiStyle: WashiStyle,
        p: Palette,
        isNight: Boolean,
    ) {
        val cx = cardRect.centerX()
        val cy = cardRect.centerY()
        val corner = 18f

        canvas.save()
        canvas.rotate(-2.2f, cx, cy)
        drawSoftCardShadow(canvas, cardRect, corner, p.shadowBase, isNight)

        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = p.cardBg
        }
        val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2f
            color = p.cardStroke
        }
        canvas.drawRoundRect(cardRect, corner, corner, fill)
        canvas.drawRoundRect(cardRect, corner, corner, stroke)

        val inset = RectF(cardRect.left + 12f, cardRect.top + 12f, cardRect.right - 12f, cardRect.bottom - 12f)
        val dash = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 1.6f
            color = p.dashedLine
            pathEffect = DashPathEffect(floatArrayOf(6f, 5f), 0f)
        }
        canvas.drawRoundRect(inset, 12f, 12f, dash)

        val parsed = WidgetFormatters.parseIsoDate(card?.date) ?: LocalDate.now()
        val dayStr = "%02d".format(parsed.dayOfMonth)
        val monthStr = "${parsed.monthValue}月 · ${WidgetFormatters.formatChineseWeekday(parsed)}"

        val dayPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = p.inkPrimary
            textSize = min(cardRect.width(), cardRect.height()) * 0.34f
            textAlign = Paint.Align.CENTER
            typeface = Typeface.create(Typeface.SERIF, Typeface.BOLD)
        }
        val monthPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = p.inkMuted
            textSize = 15f
            textAlign = Paint.Align.CENTER
        }
        drawFourPointStar(canvas, cx, cardRect.top + 34f, 11f, 3.6f, p.brandAccent)
        canvas.drawText(dayStr, cx, cy + dayPaint.textSize * 0.24f, dayPaint)
        canvas.drawText(monthStr, cx, cy + dayPaint.textSize * 0.62f, monthPaint)
        canvas.restore()

        val tapeW = 58f
        val tapeH = 15f
        drawSerratedWashiTape(
            canvas = canvas,
            rect = RectF(cx - tapeW / 2f, cardRect.top - tapeH * 0.45f, cx + tapeW / 2f, cardRect.top + tapeH * 0.55f),
            tiltDeg = 1.4f,
            washiStyle = washiStyle,
            p = p,
        )
    }

    private fun drawFramelessWelcomeEmblem(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        emblemSize: Float,
        glowRadius: Float,
        p: Palette,
        isNight: Boolean,
    ) {
        drawSoftAmbientGlow(canvas, cx, cy, glowRadius, p)

        val rect = RectF(
            cx - emblemSize / 2f,
            cy - emblemSize / 2f,
            cx + emblemSize / 2f,
            cy + emblemSize / 2f,
        )
        canvas.save()
        canvas.rotate(-2.4f, cx, cy)
        drawPickdayFoldedEmblem(canvas, rect, p, isNight)
        drawFourPointStar(canvas, rect.right + 14f, rect.top - 4f, 14f, 4.5f, p.brandAccent)
        drawFourPointStar(canvas, rect.right + 28f, rect.top + 14f, 8.5f, 2.8f, p.brandAmber)
        drawFourPointStar(canvas, rect.right - 2f, rect.top - 18f, 7f, 2.3f, p.brandAccentSoft)
        canvas.restore()

        val tapeW = 56f
        val tapeH = 15f
        drawSerratedWashiTape(
            canvas = canvas,
            rect = RectF(cx - tapeW / 2f, rect.top - 26f, cx + tapeW / 2f, rect.top - 26f + tapeH),
            tiltDeg = -1.6f,
            washiStyle = WashiStyle.TODAY_STRIPE,
            p = p,
        )
    }

    private fun drawPickdayFoldedEmblem(
        canvas: Canvas,
        rect: RectF,
        p: Palette,
        isNight: Boolean,
    ) {
        val corner = rect.width() * 0.24f
        val fold = rect.width() * 0.28f

        drawSoftCardShadow(canvas, rect, corner, p.shadowBase, isNight)

        val bodyPath = Path().apply {
            moveTo(rect.left + corner, rect.top)
            lineTo(rect.right - corner, rect.top)
            quadTo(rect.right, rect.top, rect.right, rect.top + corner)
            lineTo(rect.right, rect.bottom - fold)
            lineTo(rect.right - fold, rect.bottom)
            lineTo(rect.left + corner, rect.bottom)
            quadTo(rect.left, rect.bottom, rect.left, rect.bottom - corner)
            lineTo(rect.left, rect.top + corner)
            quadTo(rect.left, rect.top, rect.left + corner, rect.top)
            close()
        }
        val bodyFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = if (isNight) Color.parseColor("#473C34") else Color.parseColor("#FFFDF9")
        }
        val bodyStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2f
            color = p.cardStroke
        }
        canvas.drawPath(bodyPath, bodyFill)
        canvas.drawPath(bodyPath, bodyStroke)

        val flapPath = Path().apply {
            moveTo(rect.right, rect.bottom - fold)
            lineTo(rect.right - fold, rect.bottom)
            lineTo(rect.right - fold + 4f, rect.bottom - fold + 4f)
            close()
        }
        val flapPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(
                rect.right - fold,
                rect.bottom - fold,
                rect.right,
                rect.bottom,
                p.brandAccent,
                p.brandAmber,
                Shader.TileMode.CLAMP,
            )
        }
        canvas.drawPath(flapPath, flapPaint)

        val circleR = rect.width() * 0.28f
        val circlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(
                rect.left,
                rect.top,
                rect.right,
                rect.bottom,
                p.brandAmber,
                p.sealOuter,
                Shader.TileMode.CLAMP,
            )
        }
        canvas.drawCircle(rect.centerX() - 2f, rect.centerY() - 2f, circleR, circlePaint)
        drawFourPointStar(
            canvas = canvas,
            cx = rect.centerX() - 2f,
            cy = rect.centerY() - 2f,
            outerR = circleR * 0.68f,
            innerR = circleR * 0.24f,
            color = Color.parseColor("#FFFDF9"),
        )
    }

    private fun drawWaxSealedEnvelope(
        canvas: Canvas,
        bounds: RectF,
        p: Palette,
        isNight: Boolean,
    ) {
        val corner = 18f
        drawSoftCardShadow(canvas, bounds, corner, p.shadowBase, isNight)

        val clipPath = Path().apply {
            addRoundRect(bounds, corner, corner, Path.Direction.CW)
        }
        canvas.save()
        canvas.clipPath(clipPath)

        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = p.envelopeBg
        }
        canvas.drawRect(bounds, bgPaint)

        val foldLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2f
            color = p.envelopeStroke
        }
        val cx = bounds.centerX()
        val cy = bounds.centerY()
        canvas.drawLine(bounds.left, bounds.bottom, cx, cy - 2f, foldLinePaint)
        canvas.drawLine(bounds.right, bounds.bottom, cx, cy - 2f, foldLinePaint)

        val flapPath = Path().apply {
            moveTo(bounds.left, bounds.top)
            lineTo(bounds.right, bounds.top)
            lineTo(cx, cy + 16f)
            close()
        }
        val flapShadowPath = Path(flapPath).apply { offset(0f, 5f) }
        val flapShadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.argb(if (isNight) 90 else 32, Color.red(p.shadowBase), Color.green(p.shadowBase), Color.blue(p.shadowBase))
        }
        canvas.drawPath(flapShadowPath, flapShadowPaint)

        val flapFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = p.envelopeFlap
        }
        canvas.drawPath(flapPath, flapFill)
        canvas.drawPath(flapPath, foldLinePaint)

        val stitchRect = RectF(bounds.left + 9f, bounds.top + 9f, bounds.right - 9f, bounds.bottom - 9f)
        val stitchPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 1.5f
            color = p.dashedLine
            pathEffect = DashPathEffect(floatArrayOf(5f, 5f), 0f)
        }
        canvas.drawRoundRect(stitchRect, corner - 6f, corner - 6f, stitchPaint)
        canvas.restore()

        val outerStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2f
            color = p.envelopeStroke
        }
        canvas.drawRoundRect(bounds, corner, corner, outerStroke)

        drawWaxSeal(canvas, cx, cy + 4f, min(bounds.width(), bounds.height()) * 0.24f, p, isNight)
    }

    private fun drawWaxSeal(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        radius: Float,
        p: Palette,
        isNight: Boolean,
    ) {
        fun buildSealPath(r: Float, ox: Float = 0f, oy: Float = 0f): Path {
            val path = Path()
            val steps = 64
            for (i in 0..steps) {
                val theta = (i.toDouble() / steps) * 2.0 * PI
                val wobble = 1.0 + 0.055 * sin(theta * 7.0 + 0.6) + 0.03 * cos(theta * 5.0 - 0.4)
                val px = cx + ox + (r * wobble * cos(theta)).toFloat()
                val py = cy + oy + (r * wobble * sin(theta)).toFloat()
                if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
            }
            path.close()
            return path
        }

        val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(if (isNight) 130 else 58, Color.red(p.shadowBase), Color.green(p.shadowBase), Color.blue(p.shadowBase))
        }
        canvas.drawPath(buildSealPath(radius * 1.03f, 2f, 5f), shadowPaint)

        val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(if (isNight) 190 else 220, Color.red(p.dieCutRim), Color.green(p.dieCutRim), Color.blue(p.dieCutRim))
        }
        canvas.drawPath(buildSealPath(radius * 1.04f), haloPaint)

        val waxPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(
                cx - radius,
                cy - radius,
                cx + radius,
                cy + radius,
                p.sealRim,
                p.sealInner,
                Shader.TileMode.CLAMP,
            )
        }
        canvas.drawPath(buildSealPath(radius * 0.96f), waxPaint)

        val recessPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = p.sealOuter
        }
        val recessRing = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2.4f
            color = p.sealInner
        }
        canvas.drawCircle(cx, cy, radius * 0.72f, recessPaint)
        canvas.drawCircle(cx, cy, radius * 0.72f, recessRing)

        val highlight = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2.2f
            strokeCap = Paint.Cap.ROUND
            color = Color.argb(120, 255, 240, 228)
        }
        val arcRect = RectF(cx - radius * 0.8f, cy - radius * 0.8f, cx + radius * 0.8f, cy + radius * 0.8f)
        canvas.drawArc(arcRect, 205f, 55f, false, highlight)

        val emboss = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2.0f
            strokeCap = Paint.Cap.ROUND
            color = p.sealEmboss
        }
        val stem = Path().apply {
            moveTo(cx - radius * 0.14f, cy + radius * 0.36f)
            quadTo(cx + radius * 0.04f, cy, cx + radius * 0.12f, cy - radius * 0.34f)
        }
        canvas.drawPath(stem, emboss)
        val leafOffsets = listOf(-0.18f, 0.02f, 0.20f)
        for (oy in leafOffsets) {
            val ly = cy + radius * oy
            val lx = cx - oy * radius * 0.25f
            canvas.drawLine(lx, ly, lx - radius * 0.22f, ly - radius * 0.14f, emboss)
            canvas.drawLine(lx, ly, lx + radius * 0.22f, ly - radius * 0.12f, emboss)
        }
        drawFourPointStar(canvas, cx + radius * 0.12f, cy - radius * 0.38f, radius * 0.14f, radius * 0.05f, p.sealEmboss)
    }

    private fun drawSerratedWashiTape(
        canvas: Canvas,
        rect: RectF,
        tiltDeg: Float,
        washiStyle: WashiStyle,
        p: Palette,
    ) {
        canvas.save()
        canvas.rotate(tiltDeg, rect.centerX(), rect.centerY())

        val teeth = 4
        val toothDepth = 3.2f
        val stepY = rect.height() / (teeth * 2f)
        val path = Path().apply {
            moveTo(rect.left, rect.top)
            lineTo(rect.right, rect.top)
            for (i in 0 until teeth) {
                val yMid = rect.top + (i * 2 + 1) * stepY
                val yEnd = rect.top + (i * 2 + 2) * stepY
                lineTo(rect.right - toothDepth, yMid)
                lineTo(rect.right, yEnd)
            }
            lineTo(rect.left, rect.bottom)
            for (i in teeth - 1 downTo 0) {
                val yMid = rect.top + (i * 2 + 1) * stepY
                val yStart = rect.top + (i * 2) * stepY
                lineTo(rect.left + toothDepth, yMid)
                lineTo(rect.left, yStart)
            }
            close()
        }

        val tapeShadow = Path(path).apply { offset(0f, 2f) }
        val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(26, Color.red(p.shadowBase), Color.green(p.shadowBase), Color.blue(p.shadowBase))
        }
        canvas.drawPath(tapeShadow, shadowPaint)

        val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = when (washiStyle) {
                WashiStyle.TODAY_STRIPE -> p.tapeTodayBg
                WashiStyle.MEMORY_DOT -> p.tapeMemoryBg
                WashiStyle.ANNIV_DOT -> p.tapeAnnivBg
                WashiStyle.LIBRARY_DOT -> p.tapeLibraryBg
            }
        }
        canvas.drawPath(path, fillPaint)

        canvas.save()
        canvas.clipPath(path)
        when (washiStyle) {
            WashiStyle.TODAY_STRIPE -> {
                val stripePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = 3.2f
                    color = p.tapeTodayStripe
                }
                var x = rect.left - rect.height()
                while (x < rect.right + rect.height()) {
                    canvas.drawLine(x, rect.bottom + 2f, x + rect.height() * 0.85f, rect.top - 2f, stripePaint)
                    x += 9.5f
                }
            }
            WashiStyle.MEMORY_DOT,
            WashiStyle.ANNIV_DOT,
            WashiStyle.LIBRARY_DOT,
            -> {
                val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.FILL
                    color = when (washiStyle) {
                        WashiStyle.ANNIV_DOT -> p.tapeAnnivDot
                        WashiStyle.LIBRARY_DOT -> p.tapeLibraryDot
                        else -> p.tapeMemoryDot
                    }
                }
                val spacingX = 11f
                var x = rect.left + 8f
                val cy = rect.centerY()
                while (x < rect.right - 6f) {
                    canvas.drawCircle(x, cy, 1.9f, dotPaint)
                    x += spacingX
                }
            }
        }
        canvas.restore()
        canvas.restore()
    }

    private fun drawSoftAmbientGlow(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        radius: Float,
        p: Palette,
    ) {
        val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = p.ambientGlow
        }
        canvas.drawCircle(cx, cy, radius, glowPaint)
    }

    private fun drawSoftCardShadow(
        canvas: Canvas,
        rect: RectF,
        corner: Float,
        shadowBase: Int,
        isNight: Boolean,
    ) {
        val r = Color.red(shadowBase)
        val g = Color.green(shadowBase)
        val b = Color.blue(shadowBase)
        val layers = if (isNight) {
            listOf(Triple(4f, 9f, 52), Triple(2f, 5f, 70), Triple(1f, 2.5f, 88))
        } else {
            listOf(Triple(3f, 8f, 16), Triple(2f, 5f, 22), Triple(1f, 2.5f, 28))
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        for ((dx, dy, alpha) in layers) {
            paint.color = Color.argb(alpha, r, g, b)
            canvas.drawRoundRect(RectF(rect).apply { offset(dx, dy) }, corner, corner, paint)
        }
    }

    private fun drawFourPointStar(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        outerR: Float,
        innerR: Float,
        color: Int,
    ) {
        val path = Path().apply {
            moveTo(cx, cy - outerR)
            quadTo(cx + innerR * 0.45f, cy - innerR * 0.45f, cx + outerR, cy)
            quadTo(cx + innerR * 0.45f, cy + innerR * 0.45f, cx, cy + outerR)
            quadTo(cx - innerR * 0.45f, cy + innerR * 0.45f, cx - outerR, cy)
            quadTo(cx - innerR * 0.45f, cy - innerR * 0.45f, cx, cy - outerR)
            close()
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            this.color = color
        }
        canvas.drawPath(path, paint)
    }
}
