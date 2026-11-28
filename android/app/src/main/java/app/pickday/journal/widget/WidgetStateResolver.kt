package app.pickday.journal.widget

import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * Pure Kotlin V2 Sticker-First state resolver:
 * - Unified deck resolution across Today / Throwback / Personal Sticker Library (backward-compatible with V1 prefs)
 * - All-state cycling (`canCycleMemory = !privacyLocked && activeDeck.size > 1`)
 * - Midnight rollover: demotes yesterday's `today` deck cards to `memory`, deduplicates, recalculates anniversaries,
 *   decays streak accurately, and shifts 7-day dots
 * - Strict privacy lock redaction & fresh-capture cursor reset detection
 */
object WidgetStateResolver {

    fun resolve(
        state: WidgetSyncState,
        nowDate: LocalDate,
        memoryCursor: Int = 0,
    ): ResolvedWidgetState {
        val nowStr = nowDate.toString()
        val syncDate = WidgetFormatters.parseIsoDate(state.syncedDate)
        val deltaDays = if (syncDate != null) ChronoUnit.DAYS.between(syncDate, nowDate) else null
        val safeTotalPages = maxOf(0, state.totalPages)
        val rawStreak = maxOf(0, state.streak)

        val effectiveTodayRecorded = when {
            syncDate == null -> false
            deltaDays != null && deltaDays <= 0L -> state.todayRecorded
            else -> false
        }

        val effectiveStreak = when {
            syncDate == null -> 0
            deltaDays == null -> 0
            deltaDays <= 0L -> rawStreak
            deltaDays == 1L && state.todayRecorded -> rawStreak
            else -> 0
        }

        // Strict privacy lock: never expose user stickers, cards, deck, or mood dots
        if (state.privacyLocked) {
            return ResolvedWidgetState(
                mode = WidgetVisualMode.PRIVACY_LOCKED,
                currentDate = nowStr,
                privacyLocked = true,
                effectiveTodayRecorded = effectiveTodayRecorded,
                effectiveStreak = effectiveStreak,
                totalPages = safeTotalPages,
                activeCard = null,
                memories = emptyList(),
                memoryIndex = 0,
                canCycleMemory = false,
                recent7Days = emptyList(),
                tapTargetAction = "today",
                tapTargetDate = null,
            )
        }

        val effectiveRecent7Days = resolveRecent7Days(
            rawDots = state.recent7Days,
            syncDate = syncDate,
            syncTodayRecorded = state.todayRecorded,
            nowDate = nowDate,
        )

        val activeDeck = resolveDeck(
            state = state,
            syncDate = syncDate,
            deltaDays = deltaDays,
            effectiveTodayRecorded = effectiveTodayRecorded,
            nowDate = nowDate,
        )

        // State (c): First-Time Empty (0 pages & 0 user stickers / empty deck)
        if (activeDeck.isEmpty()) {
            return ResolvedWidgetState(
                mode = WidgetVisualMode.FIRST_TIME_EMPTY,
                currentDate = nowStr,
                privacyLocked = false,
                effectiveTodayRecorded = effectiveTodayRecorded,
                effectiveStreak = effectiveStreak,
                totalPages = safeTotalPages,
                activeCard = null,
                memories = emptyList(),
                memoryIndex = 0,
                canCycleMemory = false,
                recent7Days = effectiveRecent7Days,
                tapTargetAction = "today",
                tapTargetDate = null,
            )
        }

        val clampedIdx = Math.floorMod(memoryCursor, activeDeck.size)
        val active = activeDeck[clampedIdx]
        val canCycle = activeDeck.size > 1
        val isShowingToday = effectiveTodayRecorded && active.source == "today"
        val mode = if (isShowingToday) WidgetVisualMode.TODAY_RECORDED else WidgetVisualMode.MEMORY_THROWBACK

        val validDate = WidgetFormatters.sanitizeDate(active.date)
        val (tapAction, tapDate) = when {
            active.source == "library" && validDate == null -> "stickers" to null
            validDate != null -> "openDate" to validDate
            isShowingToday -> "openDate" to nowStr
            else -> "today" to null
        }

        return ResolvedWidgetState(
            mode = mode,
            currentDate = nowStr,
            privacyLocked = false,
            effectiveTodayRecorded = effectiveTodayRecorded,
            effectiveStreak = effectiveStreak,
            totalPages = safeTotalPages,
            activeCard = active,
            memories = activeDeck,
            memoryIndex = clampedIdx,
            canCycleMemory = canCycle,
            recent7Days = effectiveRecent7Days,
            tapTargetAction = tapAction,
            tapTargetDate = tapDate,
        )
    }

    /**
     * Returns true when widget instance cursors should reset to index 0 after a sync:
     * - privacy lock toggled ON or OFF
     * - a fresh Today sticker/collage appeared at deck[0] (visualKey or collageKeys or date changed)
     */
    fun shouldResetCursorsOnSync(previous: WidgetSyncState?, next: WidgetSyncState): Boolean {
        if (next.privacyLocked) return true
        if (previous?.privacyLocked == true && !next.privacyLocked) return true

        val nextHead = next.deck.firstOrNull()
            ?: if (next.todayRecorded) next.todayCard?.copy(source = next.todayCard.source ?: "today") else null
        if (nextHead?.source != "today") return false

        val prevHead = previous?.deck?.firstOrNull()
            ?: if (previous?.todayRecorded == true) previous.todayCard?.copy(source = previous.todayCard.source ?: "today") else null

        if (prevHead == null || prevHead.source != "today") return true
        if (prevHead.date != nextHead.date) return true
        if (prevHead.visualKey != nextHead.visualKey) return true
        if (prevHead.collageKeys != nextHead.collageKeys) return true
        return false
    }

    fun nextMemoryCursor(currentCursor: Int, memoryCount: Int): Int {
        if (memoryCount <= 1) return 0
        return (Math.floorMod(currentCursor, memoryCount) + 1) % memoryCount
    }

    fun isDeskCompact(minWidthDp: Int, minHeightDp: Int): Boolean {
        val narrow = minWidthDp in 1 until 250
        val short = minHeightDp in 1 until 120
        return narrow || short
    }

    fun isDeskTightHeight(minHeightDp: Int): Boolean = minHeightDp in 1 until 126

    fun isPolaroidCompact(minWidthDp: Int, minHeightDp: Int): Boolean {
        val narrow = minWidthDp in 1 until 128
        val short = minHeightDp in 1 until 128
        return narrow || short
    }

    private fun resolveDeck(
        state: WidgetSyncState,
        syncDate: LocalDate?,
        deltaDays: Long?,
        effectiveTodayRecorded: Boolean,
        nowDate: LocalDate,
    ): List<WidgetMemoryCard> {
        val isRolledOver = deltaDays != null && deltaDays >= 1L
        val seenKeys = LinkedHashSet<String>()
        val result = ArrayList<WidgetMemoryCard>(WidgetSyncState.MAX_DECK_SIZE)

        fun tryAdd(rawCard: WidgetMemoryCard?, fallbackSource: String) {
            if (rawCard == null || result.size >= WidgetSyncState.MAX_DECK_SIZE) return

            val rawSource = WidgetFormatters.sanitizeCardSource(rawCard.source) ?: fallbackSource
            val parsedDate = WidgetFormatters.parseIsoDate(rawCard.date)

            val effectiveSource: String
            val normalizedDate: String

            when (rawSource) {
                "library" -> {
                    // Library card may have a valid past/today date or empty date ""
                    if (parsedDate != null && parsedDate.isAfter(nowDate)) return
                    effectiveSource = "library"
                    normalizedDate = parsedDate?.toString().orEmpty()
                }
                "today" -> {
                    val cardDate = parsedDate ?: syncDate ?: nowDate
                    if (isRolledOver || cardDate.isBefore(nowDate)) {
                        // Crossed midnight: seamlessly demote yesterday's today card to memory
                        if (!cardDate.isBefore(nowDate)) return
                        effectiveSource = "memory"
                        normalizedDate = cardDate.toString()
                    } else if (cardDate.isAfter(nowDate)) {
                        return
                    } else {
                        if (!effectiveTodayRecorded) return
                        effectiveSource = "today"
                        normalizedDate = cardDate.toString()
                    }
                }
                else -> {
                    // "memory"
                    if (parsedDate == null || !parsedDate.isBefore(nowDate)) return
                    effectiveSource = "memory"
                    normalizedDate = parsedDate.toString()
                }
            }

            val sanitized = sanitizeCardForDate(
                card = rawCard.copy(date = normalizedDate, source = effectiveSource),
                nowDate = nowDate,
                effectiveSource = effectiveSource,
            )

            // Deduplicate by (date, visualKey) when sticker key exists, else by (date, source)
            val dedupeKey = if (!sanitized.visualKey.isNullOrEmpty()) {
                "${sanitized.date}|${sanitized.visualKey}"
            } else {
                "${sanitized.date}|$effectiveSource"
            }
            if (!seenKeys.add(dedupeKey)) return
            result.add(sanitized)
        }

        if (state.deck.isNotEmpty()) {
            for (card in state.deck) {
                tryAdd(card, fallbackSource = "memory")
                if (result.size >= WidgetSyncState.MAX_DECK_SIZE) break
            }
            return result
        }

        // Backward-compatible V1 derivation when `deck` is absent
        if (effectiveTodayRecorded) {
            val todayCard = state.todayCard ?: WidgetMemoryCard(
                date = nowDate.toString(),
                snippet = WidgetFormatters.sanitizeSnippet(state.todaySnippet),
                paper = "grid",
                source = "today",
            )
            tryAdd(todayCard, fallbackSource = "today")
        } else if (isRolledOver && state.todayRecorded && syncDate != null) {
            val promoted = state.todayCard ?: WidgetMemoryCard(
                date = syncDate.toString(),
                snippet = WidgetFormatters.sanitizeSnippet(state.todaySnippet),
                paper = "grid",
                source = "memory",
            )
            tryAdd(promoted, fallbackSource = "today")
        }

        for (mem in state.memories) {
            tryAdd(mem, fallbackSource = "memory")
            if (result.size >= WidgetSyncState.MAX_DECK_SIZE) break
        }
        return result
    }

    private fun sanitizeCardForDate(
        card: WidgetMemoryCard,
        nowDate: LocalDate,
        effectiveSource: String,
    ): WidgetMemoryCard {
        val parsed = WidgetFormatters.parseIsoDate(card.date)
        val allowAnniv = effectiveSource == "memory"
        val isAnniv = allowAnniv &&
            parsed != null &&
            parsed.month == nowDate.month &&
            parsed.dayOfMonth == nowDate.dayOfMonth &&
            parsed.year < nowDate.year
        val yearsAgo = if (isAnniv) nowDate.year - parsed!!.year else 0
        val cleanKey = WidgetFormatters.sanitizeAssetKey(card.visualKey)
        val cleanKind = if (cleanKey != null) WidgetFormatters.sanitizeVisualKind(card.visualKind) else null
        val validKey = if (cleanKind != null) cleanKey else null
        val cleanCollage = WidgetFormatters.sanitizeCollageKeys(
            rawKeys = card.collageKeys,
            primaryKey = validKey,
            visualKind = cleanKind,
        )

        return card.copy(
            date = parsed?.toString().orEmpty(),
            snippet = WidgetFormatters.sanitizeSnippet(card.snippet),
            stickerLabel = WidgetFormatters.sanitizeLabel(card.stickerLabel),
            paper = WidgetFormatters.sanitizePaper(card.paper),
            weather = card.weather.trim(),
            mood = card.mood.trim(),
            stickerCount = maxOf(0, card.stickerCount),
            isAnniversary = isAnniv,
            yearsAgo = yearsAgo,
            visualKey = validKey,
            visualKind = cleanKind,
            source = effectiveSource,
            hasUserSticker = card.hasUserSticker && cleanKind == "sticker" && validKey != null,
            collageKeys = cleanCollage,
        )
    }

    private fun resolveRecent7Days(
        rawDots: List<WidgetDayDot>,
        syncDate: LocalDate?,
        syncTodayRecorded: Boolean,
        nowDate: LocalDate,
    ): List<WidgetDayDot> {
        val byDate = HashMap<String, WidgetDayDot>(rawDots.size + 1)
        for (dot in rawDots) {
            val d = WidgetFormatters.parseIsoDate(dot.date) ?: continue
            if (syncDate != null && d.isAfter(syncDate)) continue
            byDate[d.toString()] = WidgetDayDot(
                date = d.toString(),
                recorded = dot.recorded,
                mood = dot.mood?.trim()?.ifEmpty { null },
            )
        }
        if (syncDate != null && syncTodayRecorded) {
            val syncKey = syncDate.toString()
            val existing = byDate[syncKey]
            byDate[syncKey] = WidgetDayDot(
                date = syncKey,
                recorded = true,
                mood = existing?.mood,
            )
        }

        val out = ArrayList<WidgetDayDot>(7)
        for (offset in 6L downTo 0L) {
            val d = nowDate.minusDays(offset)
            val key = d.toString()
            val dot = byDate[key]
            val recorded = when {
                syncDate != null && d.isAfter(syncDate) -> false
                else -> dot?.recorded == true
            }
            out.add(
                WidgetDayDot(
                    date = key,
                    recorded = recorded,
                    mood = if (recorded) dot?.mood else null,
                ),
            )
        }
        return out
    }
}
