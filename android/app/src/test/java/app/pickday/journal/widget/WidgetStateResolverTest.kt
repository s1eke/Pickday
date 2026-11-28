package app.pickday.journal.widget

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetStateResolverTest {

    private val nov28 = LocalDate.of(2026, 11, 28)

    private fun sampleDotsEndingAt(end: LocalDate, recordedOffsetsFromEnd: Set<Long>): List<WidgetDayDot> {
        return (6L downTo 0L).map { offset ->
            val d = end.minusDays(offset)
            val rec = offset in recordedOffsetsFromEnd
            WidgetDayDot(date = d.toString(), recorded = rec, mood = if (rec) "happy" else null)
        }
    }

    @Test
    fun v2Deck_todayMultiSticker_enablesAllStateCyclingAndCollageKeys() {
        val todayHero1 = WidgetMemoryCard(
            date = "2026-11-28",
            snippet = "窗边那杯热拿铁，\n拉花刚好是一颗小爱心。",
            stickerLabel = "热拿铁",
            paper = "grid",
            weather = "sunny",
            mood = "happy",
            stickerCount = 3,
            visualKey = "stk_latte",
            visualKind = "sticker",
            source = "today",
            hasUserSticker = true,
            collageKeys = listOf("stk_latte", "stk_croissant", "stk_daisy"),
        )
        val todayHero2 = todayHero1.copy(
            snippet = "顺路还配了块抹茶可颂。",
            stickerLabel = "抹茶可颂",
            visualKey = "stk_croissant",
            collageKeys = listOf("stk_croissant", "stk_latte", "stk_daisy"),
        )
        val pastMemory = WidgetMemoryCard(
            date = "2026-11-14",
            snippet = "雨后巷口的复古票根",
            visualKey = "stk_ticket",
            visualKind = "sticker",
            source = "memory",
            hasUserSticker = true,
            collageKeys = listOf("stk_ticket"),
        )
        val state = WidgetSyncState(
            syncedDate = "2026-11-28",
            privacyLocked = false,
            streak = 6,
            totalPages = 14,
            todayRecorded = true,
            todaySnippet = todayHero1.snippet,
            todayCard = todayHero1,
            memories = listOf(pastMemory),
            deck = listOf(todayHero1, todayHero2, pastMemory),
            userStickerCount = 5,
            recent7Days = sampleDotsEndingAt(nov28, setOf(0L, 1L, 2L, 3L, 5L, 6L)),
        )

        // Index 0: Today card 1 — cycling MUST be enabled even on Today!
        val first = WidgetStateResolver.resolve(state, nov28, memoryCursor = 0)
        assertEquals(WidgetVisualMode.TODAY_RECORDED, first.mode)
        assertTrue(first.effectiveTodayRecorded)
        assertTrue(first.canCycleMemory)
        assertEquals(3, first.memories.size)
        assertEquals("stk_latte", first.activeCard?.visualKey)
        assertEquals(listOf("stk_latte", "stk_croissant", "stk_daisy"), first.activeCard?.collageKeys)
        assertEquals("窗边那杯热拿铁， 拉花刚好是一颗小爱心。", first.activeCard?.snippet)
        assertEquals("openDate", first.tapTargetAction)
        assertEquals("2026-11-28", first.tapTargetDate)

        // Index 1: Rotated Today card 2 (still TODAY_RECORDED)
        val second = WidgetStateResolver.resolve(state, nov28, memoryCursor = 1)
        assertEquals(WidgetVisualMode.TODAY_RECORDED, second.mode)
        assertTrue(second.canCycleMemory)
        assertEquals("stk_croissant", second.activeCard?.visualKey)
        assertEquals("openDate", second.tapTargetAction)
        assertEquals("2026-11-28", second.tapTargetDate)

        // Index 2: Seamlessly cycles into past memory while preserving effectiveTodayRecorded=true
        val third = WidgetStateResolver.resolve(state, nov28, memoryCursor = 2)
        assertEquals(WidgetVisualMode.MEMORY_THROWBACK, third.mode)
        assertTrue(third.effectiveTodayRecorded)
        assertTrue(third.canCycleMemory)
        assertEquals("stk_ticket", third.activeCard?.visualKey)
        assertEquals("openDate", third.tapTargetAction)
        assertEquals("2026-11-14", third.tapTargetDate)
    }

    @Test
    fun v2Deck_libraryCardRouting_unlinkedOpensStickersAndLinkedOpensDate() {
        val unlinkedLib = WidgetMemoryCard(
            date = "",
            snippet = "常客好物贴纸",
            stickerLabel = "复古胶片机",
            visualKey = "stk_cam",
            visualKind = "sticker",
            source = "library",
            hasUserSticker = true,
            collageKeys = listOf("stk_cam", "stk_mug"),
        )
        val linkedLib = WidgetMemoryCard(
            date = "2026-11-10",
            snippet = "贴在手账里的胶片机",
            stickerLabel = "复古胶片机",
            visualKey = "stk_cam_2",
            visualKind = "sticker",
            source = "library",
            hasUserSticker = true,
            collageKeys = listOf("stk_cam_2"),
        )
        val state = WidgetSyncState(
            syncedDate = "2026-11-28",
            todayRecorded = false,
            totalPages = 1,
            deck = listOf(unlinkedLib, linkedLib),
            userStickerCount = 2,
        )

        val first = WidgetStateResolver.resolve(state, nov28, memoryCursor = 0)
        assertEquals(WidgetVisualMode.MEMORY_THROWBACK, first.mode)
        assertEquals("library", first.activeCard?.source)
        assertEquals("stickers", first.tapTargetAction)
        assertNull(first.tapTargetDate)
        assertTrue(first.canCycleMemory)

        val second = WidgetStateResolver.resolve(state, nov28, memoryCursor = 1)
        assertEquals("library", second.activeCard?.source)
        assertEquals("openDate", second.tapTargetAction)
        assertEquals("2026-11-10", second.tapTargetDate)
    }

    @Test
    fun v2Deck_midnightRollover_demotesYesterdayTodayCardsToMemoryAndPreservesCollage() {
        val yesterday = LocalDate.of(2026, 11, 28)
        val tomorrow = LocalDate.of(2026, 11, 29)
        val todayCard1 = WidgetMemoryCard(
            date = "2026-11-28",
            snippet = "昨天的拿铁和可颂",
            visualKey = "stk_latte",
            visualKind = "sticker",
            source = "today",
            hasUserSticker = true,
            collageKeys = listOf("stk_latte", "stk_croissant"),
        )
        val staleAnniv = WidgetMemoryCard(
            date = "2025-11-28",
            snippet = "昨日那年今日",
            visualKey = "stk_ginkgo",
            visualKind = "sticker",
            source = "memory",
            isAnniversary = true,
            yearsAgo = 1,
            hasUserSticker = true,
            collageKeys = listOf("stk_ginkgo"),
        )
        val newAnniv = WidgetMemoryCard(
            date = "2024-11-29",
            snippet = "今天的新那年今日",
            visualKey = "stk_maple",
            visualKind = "sticker",
            source = "memory",
            isAnniversary = false,
            yearsAgo = 0,
            hasUserSticker = true,
            collageKeys = listOf("stk_maple"),
        )
        val state = WidgetSyncState(
            syncedDate = yesterday.toString(),
            todayRecorded = true,
            streak = 6,
            totalPages = 12,
            todayCard = todayCard1,
            deck = listOf(todayCard1, staleAnniv, newAnniv),
            recent7Days = sampleDotsEndingAt(yesterday, setOf(0L, 1L)),
        )

        val resolved = WidgetStateResolver.resolve(state, tomorrow, memoryCursor = 0)
        assertEquals(WidgetVisualMode.MEMORY_THROWBACK, resolved.mode)
        assertFalse(resolved.effectiveTodayRecorded)
        assertEquals(6, resolved.effectiveStreak) // grace day preserved
        assertTrue(resolved.canCycleMemory)
        assertEquals(3, resolved.memories.size)

        // Yesterday's today card smoothly demoted to memory with collageKeys intact
        val demoted = resolved.memories[0]
        assertEquals("memory", demoted.source)
        assertEquals("2026-11-28", demoted.date)
        assertEquals(listOf("stk_latte", "stk_croissant"), demoted.collageKeys)
        assertEquals("openDate", resolved.tapTargetAction)
        assertEquals("2026-11-28", resolved.tapTargetDate)

        // Anniversary flags recalculated for 2026-11-29
        val oldAnniv = resolved.memories.first { it.date == "2025-11-28" }
        assertFalse(oldAnniv.isAnniversary)
        assertEquals(0, oldAnniv.yearsAgo)

        val freshAnniv = resolved.memories.first { it.date == "2024-11-29" }
        assertTrue(freshAnniv.isAnniversary)
        assertEquals(2, freshAnniv.yearsAgo)

        // 7-day dots shifted right by 1
        assertEquals("2026-11-29", resolved.recent7Days[6].date)
        assertFalse(resolved.recent7Days[6].recorded)
        assertEquals("2026-11-28", resolved.recent7Days[5].date)
        assertTrue(resolved.recent7Days[5].recorded)
    }

    @Test
    fun shouldResetCursorsOnSync_resetsOnFreshTodayStickerOrCollageGrowthOrPrivacyToggle() {
        val baseToday = WidgetMemoryCard(
            date = "2026-11-28",
            visualKey = "stk_1",
            visualKind = "sticker",
            source = "today",
            collageKeys = listOf("stk_1"),
        )
        val prevState = WidgetSyncState(
            syncedDate = "2026-11-28",
            todayRecorded = true,
            deck = listOf(baseToday),
        )

        // Identical today card -> keep user's current cycled cursor
        assertFalse(WidgetStateResolver.shouldResetCursorsOnSync(prevState, prevState))

        // Fresh sticker added to today's collage -> reset to 0 so new sticker appears immediately
        val addedCollage = prevState.copy(
            deck = listOf(baseToday.copy(collageKeys = listOf("stk_1", "stk_2"))),
        )
        assertTrue(WidgetStateResolver.shouldResetCursorsOnSync(prevState, addedCollage))

        // New primary today sticker -> reset to 0
        val newHero = prevState.copy(
            deck = listOf(baseToday.copy(visualKey = "stk_new", collageKeys = listOf("stk_new", "stk_1"))),
        )
        assertTrue(WidgetStateResolver.shouldResetCursorsOnSync(prevState, newHero))

        // Privacy lock toggle ON and OFF -> reset to 0
        val locked = prevState.copy(privacyLocked = true, deck = emptyList())
        assertTrue(WidgetStateResolver.shouldResetCursorsOnSync(prevState, locked))
        assertTrue(WidgetStateResolver.shouldResetCursorsOnSync(locked, prevState))
    }

    @Test
    fun legacyV1Fallback_withoutDeckField_stillResolvesTodayThrowbackAndMidnightPromotion() {
        val todayCard = WidgetMemoryCard(
            date = "2026-11-28",
            snippet = "旧版无 deck 字段的今日卡",
            visualKey = "stk_old",
            visualKind = "sticker",
        )
        val state = WidgetSyncState(
            syncedDate = "2026-11-28",
            todayRecorded = true,
            todaySnippet = todayCard.snippet,
            todayCard = todayCard,
            memories = listOf(WidgetMemoryCard(date = "2026-11-14", snippet = "往日")),
            deck = emptyList(),
            streak = 3,
            totalPages = 5,
        )

        val sameDay = WidgetStateResolver.resolve(state, nov28)
        assertEquals(WidgetVisualMode.TODAY_RECORDED, sameDay.mode)
        assertEquals("today", sameDay.activeCard?.source)
        assertTrue(sameDay.canCycleMemory)
        assertEquals(2, sameDay.memories.size)

        val nextDay = WidgetStateResolver.resolve(state, nov28.plusDays(1))
        assertEquals(WidgetVisualMode.MEMORY_THROWBACK, nextDay.mode)
        assertEquals("memory", nextDay.activeCard?.source)
        assertEquals("2026-11-28", nextDay.activeCard?.date)
        assertEquals(3, nextDay.effectiveStreak)
    }

    @Test
    fun sameDay_legacyV1ScalarTodayWithoutCard_synthesizesCardSafely() {
        val state = WidgetSyncState(
            syncedDate = "2026-11-28",
            todayRecorded = true,
            todaySnippet = "旧版纯文本同步",
            todayCard = null,
            streak = 2,
            totalPages = 3,
        )

        val resolved = WidgetStateResolver.resolve(state, nov28)
        assertEquals(WidgetVisualMode.TODAY_RECORDED, resolved.mode)
        assertEquals("旧版纯文本同步", resolved.activeCard?.snippet)
        assertFalse(resolved.canCycleMemory)
    }

    @Test
    fun singleCardDeck_hidesCycleButtonAndCursorStaysZero() {
        val state = WidgetSyncState(
            syncedDate = "2026-11-28",
            todayRecorded = false,
            totalPages = 1,
            deck = listOf(WidgetMemoryCard(date = "2026-11-20", snippet = "只有一张", source = "memory")),
        )
        val resolved = WidgetStateResolver.resolve(state, nov28, memoryCursor = 3)
        assertEquals(WidgetVisualMode.MEMORY_THROWBACK, resolved.mode)
        assertFalse(resolved.canCycleMemory)
        assertEquals(0, resolved.memoryIndex)
        assertEquals(0, WidgetStateResolver.nextMemoryCursor(0, 1))
        assertEquals(0, WidgetStateResolver.nextMemoryCursor(0, 0))
    }

    @Test
    fun brandNewUser_zeroPagesAndZeroStickers_resolvesFirstTimeEmpty() {
        val state = WidgetSyncState(
            syncedDate = "",
            todayRecorded = false,
            streak = 0,
            totalPages = 0,
            deck = emptyList(),
            userStickerCount = 0,
        )
        val resolved = WidgetStateResolver.resolve(state, nov28)
        assertEquals(WidgetVisualMode.FIRST_TIME_EMPTY, resolved.mode)
        assertNull(resolved.activeCard)
        assertFalse(resolved.canCycleMemory)
        assertEquals("today", resolved.tapTargetAction)
        assertNull(resolved.tapTargetDate)
        assertEquals(7, resolved.recent7Days.size)
        assertTrue(resolved.recent7Days.none { it.recorded })
    }

    @Test
    fun multiDayGap_decaysStreakToZeroAndShiftsAllSevenDots() {
        val syncDay = LocalDate.of(2026, 11, 20)
        val threeDaysLater = LocalDate.of(2026, 11, 23)
        val tenDaysLater = LocalDate.of(2026, 11, 30)

        val state = WidgetSyncState(
            syncedDate = syncDay.toString(),
            todayRecorded = true,
            streak = 9,
            totalPages = 20,
            deck = listOf(WidgetMemoryCard(date = syncDay.toString(), snippet = "九连记那天", source = "today")),
            recent7Days = sampleDotsEndingAt(syncDay, setOf(0L, 1L)),
        )

        val after3 = WidgetStateResolver.resolve(state, threeDaysLater)
        assertEquals(0, after3.effectiveStreak)
        assertFalse(after3.effectiveTodayRecorded)
        assertEquals("2026-11-20", after3.recent7Days[3].date)
        assertTrue(after3.recent7Days[3].recorded)
        assertFalse(after3.recent7Days[6].recorded)

        val after10 = WidgetStateResolver.resolve(state, tenDaysLater)
        assertEquals(0, after10.effectiveStreak)
        assertTrue(after10.recent7Days.none { it.recorded })
        assertEquals("2026-11-30", after10.recent7Days.last().date)
    }

    @Test
    fun privacyLocked_redactsAllSensitiveDeckAndCollageEvenAcrossMidnight() {
        val secretCard = WidgetMemoryCard(
            date = "2026-11-28",
            snippet = "秘密",
            visualKey = "stk_secret",
            visualKind = "sticker",
            source = "today",
            hasUserSticker = true,
            collageKeys = listOf("stk_secret", "stk_secret2"),
        )
        val state = WidgetSyncState(
            syncedDate = "2026-11-28",
            privacyLocked = true,
            streak = 7,
            totalPages = 30,
            todayRecorded = true,
            todaySnippet = "绝不能泄露的秘密文字",
            todayCard = secretCard,
            deck = listOf(secretCard),
            memories = listOf(WidgetMemoryCard(date = "2026-11-10", snippet = "秘密回忆")),
            recent7Days = sampleDotsEndingAt(nov28, setOf(0L, 1L, 2L)),
        )

        val sameDay = WidgetStateResolver.resolve(state, nov28)
        assertEquals(WidgetVisualMode.PRIVACY_LOCKED, sameDay.mode)
        assertTrue(sameDay.privacyLocked)
        assertNull(sameDay.activeCard)
        assertTrue(sameDay.memories.isEmpty())
        assertTrue(sameDay.recent7Days.isEmpty())
        assertFalse(sameDay.canCycleMemory)
        assertEquals("today", sameDay.tapTargetAction)
        assertNull(sameDay.tapTargetDate)

        val twoDaysLater = WidgetStateResolver.resolve(state, nov28.plusDays(2))
        assertEquals(WidgetVisualMode.PRIVACY_LOCKED, twoDaysLater.mode)
        assertFalse(twoDaysLater.effectiveTodayRecorded)
        assertEquals(0, twoDaysLater.effectiveStreak)
    }

    @Test
    fun responsiveCompactThresholds_matchDesignSpec() {
        assertFalse(WidgetStateResolver.isDeskCompact(0, 0))
        assertFalse(WidgetStateResolver.isDeskCompact(280, 140))
        assertTrue(WidgetStateResolver.isDeskCompact(220, 140))
        assertTrue(WidgetStateResolver.isDeskCompact(280, 110))
        assertTrue(WidgetStateResolver.isDeskTightHeight(120))
        assertFalse(WidgetStateResolver.isDeskTightHeight(140))
        assertTrue(WidgetStateResolver.isPolaroidCompact(115, 115))
        assertFalse(WidgetStateResolver.isPolaroidCompact(150, 150))
        assertNotNull(WidgetFormatters.parseIsoDate("2026-11-28"))
    }
}
