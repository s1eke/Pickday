package app.pickday.journal

import app.pickday.journal.widget.JournalWidgetProvider

/** Keep the launcher component and preference keys stable across upgrades. */
class PickdayWidgetProvider : JournalWidgetProvider(isFrame = false) {
    companion object {
        const val PREFS_NAME = "pickday_widget_prefs"
        const val KEY_STREAK = "streak"
        const val KEY_TODAY_RECORDED = "todayRecorded"
        const val KEY_TODAY_SNIPPET = "todaySnippet"
        const val KEY_TODAY_DATE = "todayDate"
        const val KEY_TOTAL_PAGES = "totalPages"
    }
}
