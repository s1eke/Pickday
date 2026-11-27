package app.pickday.journal;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Capacitor plugin that syncs Pickday journal summary state to Android home screen widgets.
 */
@CapacitorPlugin(name = "PickdayWidget")
public class WidgetSyncPlugin extends Plugin {

    private static final int MAX_SNIPPET_LENGTH = 80;

    @PluginMethod
    public void syncState(PluginCall call) {
        Context context = getContext();
        int streak = Math.max(0, call.getInt("streak", 0));
        boolean todayRecorded = Boolean.TRUE.equals(call.getBoolean("todayRecorded", false));
        String rawSnippet = call.getString("todaySnippet", "");
        String snippet = rawSnippet != null ? rawSnippet.trim() : "";
        if (snippet.length() > MAX_SNIPPET_LENGTH) {
            snippet = snippet.substring(0, MAX_SNIPPET_LENGTH) + "…";
        }
        int totalPages = Math.max(0, call.getInt("totalPages", 0));

        SharedPreferences prefs = context.getSharedPreferences(PickdayWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
        prefs
            .edit()
            .putInt(PickdayWidgetProvider.KEY_STREAK, streak)
            .putBoolean(PickdayWidgetProvider.KEY_TODAY_RECORDED, todayRecorded)
            .putString(PickdayWidgetProvider.KEY_TODAY_SNIPPET, snippet)
            .putString(PickdayWidgetProvider.KEY_TODAY_DATE, PickdayWidgetProvider.todayDateString())
            .putInt(PickdayWidgetProvider.KEY_TOTAL_PAGES, totalPages)
            .apply();

        PickdayWidgetProvider.updateAllWidgets(context);

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
