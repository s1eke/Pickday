package app.pickday.journal.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class WidgetPresentationTest {
    private val today = LocalDate.of(2026, 12, 12)
    private val wide = WidgetSize(320, 156, false)
    private val photo = WidgetSize(156, 156, true)
    private val flower = WidgetMemoryCard(
        date = today.toString(), source = "today", snippet = "带一朵花回家", stickerLabel = "小雏菊",
    )
    private val state = WidgetSyncState(
        syncedDate = today.toString(), streak = 5, todayRecorded = true, deck = listOf(flower),
    )

    @Test fun dateAndCaptionFollowTheCardButCalendarStaysOnToday() {
        val now = WidgetStateResolver.resolve(state, today)
        assertEquals("带一朵花回家", WidgetPresentation.from(now, wide).caption)
        assertEquals("连续 5 天", WidgetPresentation.from(now, wide).streak)
        assertEquals("小雏菊", WidgetPresentation.from(now, photo).caption)
        assertEquals("12.12", WidgetPresentation.from(now, photo).meta)
        val nextYear = WidgetStateResolver.resolve(state, today.plusYears(1))
        assertEquals("1 年前的今天", WidgetPresentation.from(nextYear, wide).meta)
        assertEquals(today.plusYears(1), WidgetPresentation.from(nextYear, wide).today)
        assertEquals("2026.12.12", WidgetPresentation.from(nextYear, photo).meta)
        assertEquals("26·12·12", WidgetPresentation.from(nextYear, WidgetSize(110, 110, true)).meta)
    }

    @Test fun emptyAndUndatedCardsDoNotInventARecordingDate() {
        val empty = WidgetStateResolver.resolve(WidgetSyncState(), today)
        assertEquals("拍下今天", WidgetPresentation.from(empty, wide).caption)
        val library = flower.copy(source = "library", date = "", snippet = "")
        val result = WidgetStateResolver.resolve(state.copy(deck = listOf(library)), today)
        assertEquals("贴纸簿", WidgetPresentation.from(result, photo).meta)
        assertEquals("小雏菊", WidgetPresentation.from(result, wide).caption)
    }

    @Test fun privacyOverridesEvenAnUnredactedCard() {
        val locked = WidgetStateResolver.resolve(state, today).copy(privacyLocked = true)
        for (size in listOf(wide, photo)) {
            assertEquals(WidgetPresentation(today, "手账已锁定", "轻点解锁"), WidgetPresentation.from(locked, size))
        }
    }

    @Test fun everyAspectRatioFitsTheSingleBitmapBudget() {
        for (frame in listOf(true, false)) {
            for (width in listOf(1, 110, 156, 220, 320, 420, 900)) {
                for (height in listOf(1, 104, 110, 156, 260, 900)) {
                    val (w, h) = WidgetSize(width, height, frame).stagePixels()
                    assertTrue(WidgetIpcBudget.isWithinRemoteViewsBudget(w, h))
                }
            }
        }
    }
}
