package app.pickday.journal.widget

import android.content.Context
import android.util.Log
import app.pickday.journal.PickdayWidgetProvider
import org.json.JSONArray
import org.json.JSONObject

/**
 * SharedPreferences persistence for WidgetSyncState v2 (including V2 Sticker-First deck/collage fields,
 * seamless upgrade from V1 scalar/v2-v1 prefs, and per-appWidgetId memory cycling cursors).
 */
object WidgetPrefsStore {
    private const val TAG = "PickdayWidgetPrefs"
    private const val KEY_STATE_V2_JSON = "state_v2_json"
    private const val KEY_MEMORY_CURSOR_PREFIX = "memory_cursor_"

    fun saveState(context: Context, state: WidgetSyncState) {
        val prefs = context.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        val json = serializeState(state).toString()
        prefs.edit()
            .putString(KEY_STATE_V2_JSON, json)
            // Keep legacy v1 scalar keys updated for backwards compatibility
            .putInt(PickdayWidgetProvider.KEY_STREAK, maxOf(0, state.streak))
            .putBoolean(PickdayWidgetProvider.KEY_TODAY_RECORDED, state.todayRecorded)
            .putString(
                PickdayWidgetProvider.KEY_TODAY_SNIPPET,
                if (state.privacyLocked) "" else state.todaySnippet,
            )
            .putString(PickdayWidgetProvider.KEY_TODAY_DATE, state.syncedDate)
            .putInt(PickdayWidgetProvider.KEY_TOTAL_PAGES, maxOf(0, state.totalPages))
            .apply()
    }

    fun loadState(context: Context): WidgetSyncState {
        val prefs = context.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        val rawJson = prefs.getString(KEY_STATE_V2_JSON, null)
        if (!rawJson.isNullOrBlank()) {
            runCatching { deserializeState(JSONObject(rawJson)) }
                .onSuccess { return it }
                .onFailure { Log.w(TAG, "Failed to parse v2 widget state JSON, falling back to legacy keys", it) }
        }

        // Seamless upgrade from v1 scalar keys
        val legacyDate = WidgetFormatters.sanitizeDate(prefs.getString(PickdayWidgetProvider.KEY_TODAY_DATE, ""))
        val legacyRecorded = legacyDate != null && prefs.getBoolean(PickdayWidgetProvider.KEY_TODAY_RECORDED, false)
        val legacySnippet = WidgetFormatters.sanitizeSnippet(prefs.getString(PickdayWidgetProvider.KEY_TODAY_SNIPPET, ""))
        val legacyStreak = maxOf(0, prefs.getInt(PickdayWidgetProvider.KEY_STREAK, 0))
        val legacyTotal = maxOf(0, prefs.getInt(PickdayWidgetProvider.KEY_TOTAL_PAGES, 0))

        val legacyCard = if (legacyRecorded) {
            WidgetMemoryCard(
                date = legacyDate!!,
                snippet = legacySnippet,
                paper = "grid",
                source = "today",
            )
        } else {
            null
        }
        return WidgetSyncState(
            schemaVersion = WidgetSyncState.SCHEMA_VERSION,
            syncedDate = legacyDate.orEmpty(),
            privacyLocked = false,
            streak = legacyStreak,
            totalPages = legacyTotal,
            todayRecorded = legacyRecorded,
            todaySnippet = legacySnippet,
            todayCard = legacyCard,
            memories = emptyList(),
            recent7Days = emptyList(),
            keepAssetKeys = emptyList(),
            deck = if (legacyCard != null) listOf(legacyCard) else emptyList(),
            userStickerCount = 0,
        )
    }

    fun getMemoryCursor(context: Context, appWidgetId: Int): Int {
        val prefs = context.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        return maxOf(0, prefs.getInt("$KEY_MEMORY_CURSOR_PREFIX$appWidgetId", 0))
    }

    fun setMemoryCursor(context: Context, appWidgetId: Int, cursor: Int) {
        val prefs = context.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putInt("$KEY_MEMORY_CURSOR_PREFIX$appWidgetId", maxOf(0, cursor)).apply()
    }

    fun clearMemoryCursor(context: Context, appWidgetId: Int) {
        val prefs = context.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove("$KEY_MEMORY_CURSOR_PREFIX$appWidgetId").apply()
    }

    fun resetAllMemoryCursors(context: Context) {
        val prefs = context.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        val keys = prefs.all.keys.filter { it.startsWith(KEY_MEMORY_CURSOR_PREFIX) }
        if (keys.isEmpty()) return
        val editor = prefs.edit()
        for (k in keys) {
            editor.remove(k)
        }
        editor.apply()
    }

    private fun JSONObject.optSafeString(key: String, fallback: String = ""): String {
        if (isNull(key)) return fallback
        return optString(key, fallback)
    }

    fun parseCardFromJson(obj: JSONObject?): WidgetMemoryCard? {
        if (obj == null) return null
        val source = WidgetFormatters.sanitizeCardSource(obj.optSafeString("source"))
        val safeDate = WidgetFormatters.sanitizeDate(obj.optSafeString("date"))
        // Only library cards are allowed to omit date ("")
        if (safeDate == null && source != "library") return null

        val rawKey = WidgetFormatters.sanitizeAssetKey(obj.optSafeString("visualKey"))
        val rawKind = WidgetFormatters.sanitizeVisualKind(obj.optSafeString("visualKind"))
        val validKey = if (rawKey != null && rawKind != null) rawKey else null
        val validKind = if (validKey != null) rawKind else null

        val rawCollage = ArrayList<String>()
        val collageArr = obj.optJSONArray("collageKeys")
        if (collageArr != null) {
            val limit = minOf(collageArr.length(), WidgetSyncState.MAX_COLLAGE_KEYS * 2)
            for (i in 0 until limit) {
                if (collageArr.isNull(i)) continue
                rawCollage.add(collageArr.optString(i, ""))
            }
        }
        val cleanCollage = WidgetFormatters.sanitizeCollageKeys(
            rawKeys = rawCollage,
            primaryKey = validKey,
            visualKind = validKind,
        )

        return WidgetMemoryCard(
            date = safeDate.orEmpty(),
            snippet = WidgetFormatters.sanitizeSnippet(obj.optSafeString("snippet")),
            stickerLabel = WidgetFormatters.sanitizeLabel(obj.optSafeString("stickerLabel")),
            paper = WidgetFormatters.sanitizePaper(obj.optSafeString("paper", "grid")),
            weather = obj.optSafeString("weather").trim(),
            mood = obj.optSafeString("mood").trim(),
            stickerCount = maxOf(0, obj.optInt("stickerCount", 0)),
            isAnniversary = obj.optBoolean("isAnniversary", false),
            yearsAgo = maxOf(0, obj.optInt("yearsAgo", 0)),
            visualKey = validKey,
            visualKind = validKind,
            source = source,
            hasUserSticker = obj.optBoolean("hasUserSticker", false) && validKind == "sticker",
            collageKeys = cleanCollage,
        )
    }

    fun parseDayDotFromJson(obj: JSONObject?, privacyLocked: Boolean): WidgetDayDot? {
        if (obj == null) return null
        val safeDate = WidgetFormatters.sanitizeDate(obj.optSafeString("date")) ?: return null
        val recorded = obj.optBoolean("recorded", false)
        val mood = if (privacyLocked || !recorded) null else obj.optSafeString("mood").trim().ifEmpty { null }
        return WidgetDayDot(date = safeDate, recorded = recorded, mood = mood)
    }

    private fun serializeState(state: WidgetSyncState): JSONObject {
        val root = JSONObject()
        root.put("schemaVersion", WidgetSyncState.SCHEMA_VERSION)
        root.put("syncedDate", state.syncedDate)
        root.put("privacyLocked", state.privacyLocked)
        root.put("streak", maxOf(0, state.streak))
        root.put("totalPages", maxOf(0, state.totalPages))
        root.put("todayRecorded", state.todayRecorded)
        root.put("todaySnippet", if (state.privacyLocked) "" else state.todaySnippet)
        root.put("userStickerCount", if (state.privacyLocked) 0 else maxOf(0, state.userStickerCount))

        if (!state.privacyLocked && state.todayCard != null) {
            root.put("todayCard", serializeCard(state.todayCard))
        }

        val memArr = JSONArray()
        if (!state.privacyLocked) {
            for (m in state.memories.take(WidgetSyncState.MAX_MEMORIES)) {
                memArr.put(serializeCard(m))
            }
        }
        root.put("memories", memArr)

        val deckArr = JSONArray()
        if (!state.privacyLocked) {
            for (d in state.deck.take(WidgetSyncState.MAX_DECK_SIZE)) {
                deckArr.put(serializeCard(d))
            }
        }
        root.put("deck", deckArr)

        val dotsArr = JSONArray()
        if (!state.privacyLocked) {
            for (d in state.recent7Days) {
                dotsArr.put(
                    JSONObject().apply {
                        put("date", d.date)
                        put("recorded", d.recorded)
                        if (!d.mood.isNullOrBlank()) put("mood", d.mood)
                    },
                )
            }
        }
        root.put("recent7Days", dotsArr)

        val keepArr = JSONArray()
        if (!state.privacyLocked) {
            for (k in state.keepAssetKeys) {
                keepArr.put(k)
            }
        }
        root.put("keepAssetKeys", keepArr)
        return root
    }

    private fun serializeCard(card: WidgetMemoryCard): JSONObject = JSONObject().apply {
        put("date", card.date)
        put("snippet", card.snippet)
        if (!card.stickerLabel.isNullOrBlank()) put("stickerLabel", card.stickerLabel)
        put("paper", card.paper)
        put("weather", card.weather)
        put("mood", card.mood)
        put("stickerCount", maxOf(0, card.stickerCount))
        put("isAnniversary", card.isAnniversary)
        if (card.yearsAgo > 0) put("yearsAgo", card.yearsAgo)
        if (!card.visualKey.isNullOrBlank() && !card.visualKind.isNullOrBlank()) {
            put("visualKey", card.visualKey)
            put("visualKind", card.visualKind)
        }
        if (!card.source.isNullOrBlank()) put("source", card.source)
        if (card.hasUserSticker) put("hasUserSticker", true)
        if (card.collageKeys.isNotEmpty()) {
            val ck = JSONArray()
            for (k in card.collageKeys.take(WidgetSyncState.MAX_COLLAGE_KEYS)) {
                ck.put(k)
            }
            put("collageKeys", ck)
        }
    }

    private fun deserializeState(root: JSONObject): WidgetSyncState {
        val privacyLocked = root.optBoolean("privacyLocked", false)
        val syncedDate = WidgetFormatters.sanitizeDate(root.optSafeString("syncedDate")).orEmpty()
        val streak = maxOf(0, root.optInt("streak", 0))
        val totalPages = maxOf(0, root.optInt("totalPages", 0))
        val todayRecorded = root.optBoolean("todayRecorded", false)
        val todaySnippet = if (privacyLocked) "" else WidgetFormatters.sanitizeSnippet(root.optSafeString("todaySnippet"))
        val userStickerCount = if (privacyLocked) 0 else maxOf(0, root.optInt("userStickerCount", 0))

        val todayCard = if (privacyLocked) null else parseCardFromJson(root.optJSONObject("todayCard"))

        val memories = ArrayList<WidgetMemoryCard>()
        if (!privacyLocked) {
            val memArr = root.optJSONArray("memories")
            if (memArr != null) {
                val limit = minOf(memArr.length(), WidgetSyncState.MAX_MEMORIES)
                for (i in 0 until limit) {
                    val card = parseCardFromJson(memArr.optJSONObject(i))
                    if (card != null) memories.add(card)
                }
            }
        }

        val deck = ArrayList<WidgetMemoryCard>()
        if (!privacyLocked) {
            val deckArr = root.optJSONArray("deck")
            if (deckArr != null) {
                val limit = minOf(deckArr.length(), WidgetSyncState.MAX_DECK_SIZE)
                for (i in 0 until limit) {
                    val card = parseCardFromJson(deckArr.optJSONObject(i))
                    if (card != null) deck.add(card)
                }
            }
        }

        val recent7Days = ArrayList<WidgetDayDot>()
        if (!privacyLocked) {
            val dotsArr = root.optJSONArray("recent7Days")
            if (dotsArr != null) {
                for (i in 0 until dotsArr.length()) {
                    val dot = parseDayDotFromJson(dotsArr.optJSONObject(i), false)
                    if (dot != null) recent7Days.add(dot)
                }
            }
        }

        val keepKeys = ArrayList<String>()
        if (!privacyLocked) {
            val keepArr = root.optJSONArray("keepAssetKeys")
            if (keepArr != null) {
                for (i in 0 until keepArr.length()) {
                    if (keepArr.isNull(i)) continue
                    val key = WidgetFormatters.sanitizeAssetKey(keepArr.optString(i, ""))
                    if (key != null) keepKeys.add(key)
                }
            }
        }

        return WidgetSyncState(
            schemaVersion = root.optInt("schemaVersion", WidgetSyncState.SCHEMA_VERSION),
            syncedDate = syncedDate,
            privacyLocked = privacyLocked,
            streak = streak,
            totalPages = totalPages,
            todayRecorded = todayRecorded,
            todaySnippet = todaySnippet,
            todayCard = todayCard,
            memories = memories,
            recent7Days = recent7Days,
            keepAssetKeys = keepKeys,
            deck = deck,
            userStickerCount = userStickerCount,
        )
    }
}
