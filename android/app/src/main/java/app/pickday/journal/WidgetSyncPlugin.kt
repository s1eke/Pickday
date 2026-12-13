package app.pickday.journal

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.util.Log
import app.pickday.journal.widget.WidgetAssetStore
import app.pickday.journal.widget.WidgetDayDot
import app.pickday.journal.widget.WidgetFormatters
import app.pickday.journal.widget.WidgetMemoryCard
import app.pickday.journal.widget.WidgetPrefsStore
import app.pickday.journal.widget.WidgetRefreshScheduler
import app.pickday.journal.widget.WidgetStateResolver
import app.pickday.journal.widget.WidgetSyncState
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.LocalDate
import org.json.JSONArray

/**
 * Capacitor plugin syncing Pickday journal V2 Sticker-First state, collage deck & incremental assets
 * to all Android home screen widget providers (`PickdayWidgetProvider` & `PickdayPolaroidWidgetProvider`).
 */
@CapacitorPlugin(name = "PickdayWidget")
class WidgetSyncPlugin : Plugin() {

    private val syncExecutor = WidgetRefreshScheduler.executor

    @PluginMethod
    fun requestPin(call: PluginCall) {
        val provider = when (call.getString("kind")) {
            "desk" -> PickdayWidgetProvider::class.java
            "frame" -> PickdayPolaroidWidgetProvider::class.java
            else -> return call.reject("unknown_widget")
        }
        val ctx = context?.applicationContext ?: return call.reject("missing_context")
        val privacyLocked = call.getBoolean("privacyLocked") != false
        // Wait behind any pending lock sync. Never offer a widget backed by stale unlocked data.
        syncExecutor.execute {
            fun reply(status: String) = call.resolve(JSObject().apply { put("status", status) })
            if (privacyLocked && !runCatching { WidgetPrefsStore.loadState(ctx).privacyLocked }.getOrDefault(false)) {
                reply("privacyPending")
                return@execute
            }
            // No custom preview or user data. The launcher asks for confirmation using the bundled preview.
            val requested = try {
                val manager = AppWidgetManager.getInstance(ctx)
                manager.isRequestPinAppWidgetSupported &&
                    manager.requestPinAppWidget(ComponentName(ctx, provider), null, null)
            } catch (_: RuntimeException) {
                false
            }
            reply(if (requested) "requested" else "manual")
        }
    }

    @PluginMethod
    fun getCachedAssetKeys(call: PluginCall) {
        val ctx = context?.applicationContext ?: run {
            call.reject("missing_context")
            return
        }
        syncExecutor.execute {
            try {
                val keys = WidgetAssetStore.listCachedKeys(ctx)
                val ret = JSObject().apply {
                    put("keys", JSONArray(keys))
                }
                call.resolve(ret)
            } catch (t: Throwable) {
                Log.w(TAG, "Failed to list cached widget assets", t)
                call.resolve(JSObject().apply { put("keys", JSONArray()) })
            }
        }
    }

    @PluginMethod
    fun syncState(call: PluginCall) {
        val ctx = context?.applicationContext ?: run {
            call.reject("missing_context")
            return
        }

        // Snapshot Capacitor call data eagerly on bridge thread before offloading disk & render work
        val schemaVersion = call.getInt("schemaVersion", WidgetSyncState.SCHEMA_VERSION) ?: WidgetSyncState.SCHEMA_VERSION
        val rawSyncedDate = call.getString("syncedDate", "").orEmpty()
        val syncedDate = WidgetFormatters.sanitizeDate(rawSyncedDate) ?: LocalDate.now().toString()
        val privacyLocked = call.getBoolean("privacyLocked", false) == true
        val streak = maxOf(0, call.getInt("streak", 0) ?: 0)
        val totalPages = maxOf(0, call.getInt("totalPages", 0) ?: 0)
        val todayRecorded = call.getBoolean("todayRecorded", false) == true
        val todaySnippet = if (privacyLocked) "" else WidgetFormatters.sanitizeSnippet(call.getString("todaySnippet", ""))
        val userStickerCount = if (privacyLocked) 0 else maxOf(0, call.getInt("userStickerCount", 0) ?: 0)

        val todayCardObj = if (privacyLocked) null else call.getObject("todayCard")
        val memoriesArr = if (privacyLocked) null else call.getArray("memories")
        val deckArr = if (privacyLocked) null else call.getArray("deck")
        val dotsArr = if (privacyLocked) null else call.getArray("recent7Days")
        val assetsArr = if (privacyLocked) null else call.getArray("assets")
        val keepKeysArr = if (privacyLocked) null else call.getArray("keepAssetKeys")

        syncExecutor.execute {
            try {
                val previousState = WidgetPrefsStore.loadState(ctx)

                if (privacyLocked) {
                    // Strict privacy rule: immediately purge all cached user images from disk & reset cursors
                    WidgetAssetStore.purgeAll(ctx)
                    val scrubbed = WidgetSyncState(
                        schemaVersion = schemaVersion,
                        syncedDate = syncedDate,
                        privacyLocked = true,
                        streak = streak,
                        totalPages = totalPages,
                        todayRecorded = todayRecorded,
                        todaySnippet = "",
                        todayCard = null,
                        memories = emptyList(),
                        recent7Days = emptyList(),
                        keepAssetKeys = emptyList(),
                        deck = emptyList(),
                        userStickerCount = 0,
                    )
                    WidgetPrefsStore.resetAllMemoryCursors(ctx)
                    WidgetPrefsStore.saveState(ctx, scrubbed)
                    WidgetRefreshScheduler.updateAllProviders(ctx)
                    call.resolve(
                        JSObject().apply {
                            put("ok", true)
                            put("cachedAssetKeys", JSONArray())
                        },
                    )
                    return@execute
                }

                // Parse rich cards, unified deck & 7-day footprint
                val todayCard: WidgetMemoryCard? = if (todayRecorded) {
                    WidgetPrefsStore.parseCardFromJson(todayCardObj) ?: WidgetMemoryCard(
                        date = syncedDate,
                        snippet = todaySnippet,
                        paper = "grid",
                        source = "today",
                    )
                } else {
                    null
                }

                val memories = ArrayList<WidgetMemoryCard>()
                if (memoriesArr != null) {
                    val limit = minOf(memoriesArr.length(), WidgetSyncState.MAX_MEMORIES)
                    for (i in 0 until limit) {
                        val parsed = WidgetPrefsStore.parseCardFromJson(memoriesArr.optJSONObject(i))
                        if (parsed != null) memories.add(parsed)
                    }
                }

                val deck = ArrayList<WidgetMemoryCard>()
                if (deckArr != null) {
                    val limit = minOf(deckArr.length(), WidgetSyncState.MAX_DECK_SIZE)
                    for (i in 0 until limit) {
                        val parsed = WidgetPrefsStore.parseCardFromJson(deckArr.optJSONObject(i))
                        if (parsed != null) deck.add(parsed)
                    }
                }

                val recent7Days = ArrayList<WidgetDayDot>()
                if (dotsArr != null) {
                    for (i in 0 until dotsArr.length()) {
                        val dot = WidgetPrefsStore.parseDayDotFromJson(dotsArr.optJSONObject(i), false)
                        if (dot != null) recent7Days.add(dot)
                    }
                }

                // Persist incremental uploaded assets atomically
                if (assetsArr != null) {
                    for (i in 0 until assetsArr.length()) {
                        val assetObj = assetsArr.optJSONObject(i) ?: continue
                        val key = if (assetObj.isNull("key")) "" else assetObj.optString("key", "")
                        val base64 = if (assetObj.isNull("base64")) "" else assetObj.optString("base64", "")
                        WidgetAssetStore.saveBase64Asset(ctx, key, base64)
                    }
                }

                // Collect all keys to keep (explicit keepAssetKeys + every visualKey/collageKey referenced)
                val keepKeys = LinkedHashSet<String>()
                if (keepKeysArr != null) {
                    for (i in 0 until keepKeysArr.length()) {
                        if (keepKeysArr.isNull(i)) continue
                        val safe = WidgetFormatters.sanitizeAssetKey(keepKeysArr.optString(i, ""))
                        if (safe != null) keepKeys.add(safe)
                    }
                }
                fun collectCardKeys(card: WidgetMemoryCard?) {
                    if (card == null) return
                    card.visualKey?.let { keepKeys.add(it) }
                    for (ck in card.collageKeys) keepKeys.add(ck)
                }
                collectCardKeys(todayCard)
                for (m in memories) collectCardKeys(m)
                for (d in deck) collectCardKeys(d)
                WidgetAssetStore.pruneExcept(ctx, keepKeys)

                val nextState = WidgetSyncState(
                    schemaVersion = WidgetSyncState.SCHEMA_VERSION,
                    syncedDate = syncedDate,
                    privacyLocked = false,
                    streak = streak,
                    totalPages = totalPages,
                    todayRecorded = todayRecorded,
                    todaySnippet = todaySnippet,
                    todayCard = todayCard,
                    memories = memories,
                    recent7Days = recent7Days,
                    keepAssetKeys = keepKeys.toList(),
                    deck = deck,
                    userStickerCount = userStickerCount,
                )

                // Reset all widget cursors to 0 when fresh today sticker/collage arrives or privacy unlocks
                if (WidgetStateResolver.shouldResetCursorsOnSync(previousState, nextState)) {
                    WidgetPrefsStore.resetAllMemoryCursors(ctx)
                }

                WidgetPrefsStore.saveState(ctx, nextState)
                WidgetRefreshScheduler.updateAllProviders(ctx)

                val cachedKeys = WidgetAssetStore.listCachedKeys(ctx)
                call.resolve(
                    JSObject().apply {
                        put("ok", true)
                        put("cachedAssetKeys", JSONArray(cachedKeys))
                    },
                )
            } catch (t: Throwable) {
                Log.w(TAG, "Failed to sync widget state", t)
                call.reject("widget_sync_failed: ${t.message}")
            }
        }
    }

    companion object {
        private const val TAG = "PickdayWidgetSync"
    }
}
