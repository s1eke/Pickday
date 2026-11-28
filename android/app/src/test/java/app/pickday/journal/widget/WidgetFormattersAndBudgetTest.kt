package app.pickday.journal.widget

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetFormattersAndBudgetTest {

    @Test
    fun ipcBitmapBudgets_v2SizesStaySafelyUnder350KbCap() {
        val deskBytes = WidgetIpcBudget.estimateArgb8888Bytes(
            WidgetIpcBudget.DESK_STAGE_W,
            WidgetIpcBudget.DESK_STAGE_H,
        )
        val polaroidBytes = WidgetIpcBudget.estimateArgb8888Bytes(
            WidgetIpcBudget.POLAROID_STAGE_W,
            WidgetIpcBudget.POLAROID_STAGE_H,
        )
        assertEquals(336_000, deskBytes)
        assertEquals(295_936, polaroidBytes)
        assertTrue(WidgetIpcBudget.isWithinRemoteViewsBudget(WidgetIpcBudget.DESK_STAGE_W, WidgetIpcBudget.DESK_STAGE_H))
        assertTrue(WidgetIpcBudget.isWithinRemoteViewsBudget(WidgetIpcBudget.POLAROID_STAGE_W, WidgetIpcBudget.POLAROID_STAGE_H))
        assertTrue(!WidgetIpcBudget.isWithinRemoteViewsBudget(600, 600))
    }

    @Test
    fun sanitizeAssetKeyAndCollageKeys_blockTraversalDedupeAndCapAtThree() {
        assertEquals("stk_abc-123.webp", WidgetFormatters.sanitizeAssetKey("stk_abc-123.webp"))
        assertEquals("pg_2026-11-28_99182", WidgetFormatters.sanitizeAssetKey("  pg_2026-11-28_99182 "))
        assertNull(WidgetFormatters.sanitizeAssetKey("../secret"))
        assertNull(WidgetFormatters.sanitizeAssetKey("foo/bar.png"))
        assertNull(WidgetFormatters.sanitizeAssetKey(".."))
        assertNull(WidgetFormatters.sanitizeAssetKey("."))
        assertNull(WidgetFormatters.sanitizeAssetKey(""))
        assertNull(WidgetFormatters.sanitizeAssetKey("has space.png"))
        assertNull(WidgetFormatters.sanitizeAssetKey("a".repeat(65)))

        val collage = WidgetFormatters.sanitizeCollageKeys(
            rawKeys = listOf("stk_2", "../bad", "stk_1", "stk_3", "stk_4"),
            primaryKey = "stk_1",
            visualKind = "sticker",
        )
        assertEquals(listOf("stk_1", "stk_2", "stk_3"), collage)

        // Page thumbnails never populate collageKeys
        assertTrue(
            WidgetFormatters.sanitizeCollageKeys(
                rawKeys = listOf("pg_1", "pg_2"),
                primaryKey = "pg_1",
                visualKind = "page",
            ).isEmpty(),
        )
    }

    @Test
    fun sanitizeSnippet_collapsesNewlinesClampsAndPreservesSurrogatePairs() {
        assertEquals("第一行 第二行 第三行", WidgetFormatters.sanitizeSnippet("  第一行\r\n第二行\n\n  第三行  "))
        val longText = "拾".repeat(80)
        val clamped = WidgetFormatters.sanitizeSnippet(longText)
        assertEquals(73, clamped.length)
        assertTrue(clamped.endsWith("…"))

        // Surrogate-pair emoji spanning index 71..72 must never be split into a lone high surrogate
        val emojiBoundary = "a".repeat(71) + "🌸" + "tail"
        val emojiClamped = WidgetFormatters.sanitizeSnippet(emojiBoundary)
        assertEquals("a".repeat(71) + "…", emojiClamped)
        assertTrue(emojiClamped.none { Character.isSurrogate(it) })

        // Label truncation also preserves surrogate-pair integrity
        val labelBoundary = "b".repeat(15) + "🥐" + "extra"
        val labelClamped = WidgetFormatters.sanitizeLabel(labelBoundary)
        assertEquals("b".repeat(15), labelClamped)
    }

    @Test
    fun parseWidgetDeepLink_supportsStickersOpenDateAndPreservesLegacyActions() {
        assertEquals(WidgetDeepLink("capture", null), WidgetFormatters.parseWidgetDeepLink("capture", null))
        assertEquals(WidgetDeepLink("today", null), WidgetFormatters.parseWidgetDeepLink("today", "2026-11-28"))
        assertEquals(WidgetDeepLink("stickers", null), WidgetFormatters.parseWidgetDeepLink("stickers", null))
        assertEquals(WidgetDeepLink("openDate", "2025-11-14"), WidgetFormatters.parseWidgetDeepLink("openDate", "2025-11-14"))

        // Invalid or impossible calendar dates fall back safely to "today"
        assertEquals(WidgetDeepLink("today", null), WidgetFormatters.parseWidgetDeepLink("openDate", "2026-02-30"))
        assertEquals(WidgetDeepLink("today", null), WidgetFormatters.parseWidgetDeepLink("openDate", "bad-date"))
        assertEquals(WidgetDeepLink("today", null), WidgetFormatters.parseWidgetDeepLink("openDate", null))

        // Unknown action ignored
        assertNull(WidgetFormatters.parseWidgetDeepLink("unknown", null))
        assertNull(WidgetFormatters.parseWidgetDeepLink(null, null))
    }

    @Test
    fun pendingIntentRequestCodesAndUris_areUniqueAcrossProvidersInstancesAndActions() {
        val u1 = WidgetFormatters.buildDeepLinkUriString("desk", 10, "openDate", "2025-11-14")
        val u2 = WidgetFormatters.buildDeepLinkUriString("desk", 11, "openDate", "2025-11-14")
        val u3 = WidgetFormatters.buildDeepLinkUriString("desk", 10, "stickers", null)
        val u4 = WidgetFormatters.buildDeepLinkUriString("polaroid", 10, "openDate", "2025-11-14")

        assertEquals(4, setOf(u1, u2, u3, u4).size)

        val rcDeskMain = WidgetFormatters.computeRequestCode(420_000, 10, 1)
        val rcDeskCap = WidgetFormatters.computeRequestCode(420_000, 10, 2)
        val rcDeskOther = WidgetFormatters.computeRequestCode(420_000, 11, 1)
        val rcPolaroidMain = WidgetFormatters.computeRequestCode(450_000, 10, 1)
        assertEquals(4, setOf(rcDeskMain, rcDeskCap, rcDeskOther, rcPolaroidMain).size)
        assertNotEquals(0, rcDeskMain)
    }

    @Test
    fun dateFormatters_produceExpectedChineseEditorialFormats() {
        val nov28 = LocalDate.of(2026, 11, 28)
        assertEquals("11月28日", WidgetFormatters.formatChineseMonthDay(nov28))
        assertEquals("周六", WidgetFormatters.formatChineseWeekday(nov28))
        assertEquals("11.28", WidgetFormatters.formatCompactDate(nov28))
        assertEquals("2026.11.28", WidgetFormatters.formatFullDotDate(nov28))
        assertEquals("26·11·28", WidgetFormatters.formatShortYearDotDate(nov28))

        assertEquals("昨天", WidgetFormatters.formatRelativePast(nov28.minusDays(1), nov28))
        assertEquals("4天前", WidgetFormatters.formatRelativePast(nov28.minusDays(4), nov28))
        assertEquals("2周前", WidgetFormatters.formatRelativePast(nov28.minusDays(14), nov28))
        assertEquals("2个月前", WidgetFormatters.formatRelativePast(nov28.minusDays(65), nov28))
        assertEquals("2025.05.01", WidgetFormatters.formatRelativePast(LocalDate.of(2025, 5, 1), nov28))
        assertNotNull(WidgetFormatters.parseIsoDate("2026-11-28"))
    }
}
