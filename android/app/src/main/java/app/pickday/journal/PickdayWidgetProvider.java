package app.pickday.journal;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Android home screen widget provider for Pickday (拾光).
 * Displays streak/total pages, today's status & snippet, and quick entry points to today's page or capture.
 */
public class PickdayWidgetProvider extends AppWidgetProvider {

    public static final String PREFS_NAME = "pickday_widget_prefs";
    public static final String KEY_STREAK = "streak";
    public static final String KEY_TODAY_RECORDED = "todayRecorded";
    public static final String KEY_TODAY_SNIPPET = "todaySnippet";
    public static final String KEY_TODAY_DATE = "todayDate";
    public static final String KEY_TOTAL_PAGES = "totalPages";

    private static final String ACTION_WIDGET_TODAY = "app.pickday.journal.WIDGET_ACTION_TODAY";
    private static final String ACTION_WIDGET_CAPTURE = "app.pickday.journal.WIDGET_ACTION_CAPTURE";
    private static final int REQUEST_CODE_TODAY = 42001;
    private static final int REQUEST_CODE_CAPTURE = 42002;

    public static String todayDateString() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (context == null || appWidgetManager == null || appWidgetIds == null) {
            return;
        }
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void updateAllWidgets(Context context) {
        if (context == null) {
            return;
        }
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, PickdayWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids == null || ids.length == 0) {
            return;
        }
        for (int id : ids) {
            updateAppWidget(context, manager, id);
        }
    }

    private static void updateAppWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int streak = Math.max(0, prefs.getInt(KEY_STREAK, 0));
        String savedDate = prefs.getString(KEY_TODAY_DATE, "");
        boolean isSameDay = todayDateString().equals(savedDate);
        boolean todayRecorded = isSameDay && prefs.getBoolean(KEY_TODAY_RECORDED, false);
        String rawSnippet = isSameDay ? prefs.getString(KEY_TODAY_SNIPPET, "") : "";
        String snippet = rawSnippet != null ? rawSnippet.trim() : "";
        int totalPages = Math.max(0, prefs.getInt(KEY_TOTAL_PAGES, 0));

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_pickday);

        String badgeText;
        if (streak > 0) {
            badgeText = "连续 " + streak + " 天";
        } else if (totalPages > 0) {
            badgeText = "共 " + totalPages + " 页";
        } else {
            badgeText = "拾起微光";
        }
        views.setTextViewText(R.id.widget_badge, badgeText);

        if (todayRecorded) {
            views.setTextViewText(R.id.widget_status, "今天已记一笔");
            views.setTextViewText(
                R.id.widget_snippet,
                snippet.isEmpty() ? "点开看看今天收藏的小确幸" : snippet
            );
        } else {
            views.setTextViewText(R.id.widget_status, "今天还没有记录");
            views.setTextViewText(R.id.widget_snippet, "拍一张贴进手账，留住今天的小确幸");
        }

        views.setOnClickPendingIntent(
            R.id.widget_root,
            buildLaunchPendingIntent(context, ACTION_WIDGET_TODAY, "today", REQUEST_CODE_TODAY)
        );
        views.setOnClickPendingIntent(
            R.id.widget_capture_btn,
            buildLaunchPendingIntent(context, ACTION_WIDGET_CAPTURE, "capture", REQUEST_CODE_CAPTURE)
        );

        manager.updateAppWidget(appWidgetId, views);
    }

    private static PendingIntent buildLaunchPendingIntent(
        Context context,
        String intentAction,
        String pickdayAction,
        int requestCode
    ) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(intentAction);
        intent.putExtra(MainActivity.EXTRA_PICKDAY_ACTION, pickdayAction);
        intent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
