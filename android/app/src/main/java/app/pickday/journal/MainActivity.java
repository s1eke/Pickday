package app.pickday.journal;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    public static final String EXTRA_PICKDAY_ACTION = "pickday_action";
    private static final String TAG = "PickdayShare";
    private static final String SHARED_DIR_NAME = "shared_imports";
    private static final int MAX_SHARED_IMAGES = 6;
    private static final long CACHE_TTL_MS = 24L * 60L * 60L * 1000L;
    private static final int COPY_BUFFER_SIZE = 16 * 1024;

    private final ExecutorService shareExecutor = Executors.newSingleThreadExecutor();
    private final List<String> pendingSharedPaths = new ArrayList<>();
    private String pendingWidgetAction = null;
    private boolean webViewPageLoaded = false;
    private Intent lastHandledShareIntent = null;
    private Intent lastHandledWidgetIntent = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SubjectCutoutPlugin.class);
        registerPlugin(ReminderPlugin.class);
        registerPlugin(WidgetSyncPlugin.class);
        super.onCreate(savedInstanceState);

        Bridge currentBridge = getBridge();
        if (currentBridge != null) {
            currentBridge.addWebViewListener(
                new WebViewListener() {
                    @Override
                    public void onPageLoaded(WebView webView) {
                        String url = webView != null ? webView.getUrl() : null;
                        if (url == null || url.isEmpty() || "about:blank".equals(url)) {
                            return;
                        }
                        runOnUiThread(() -> {
                            webViewPageLoaded = true;
                            dispatchPendingSharedPaths();
                            dispatchPendingWidgetAction();
                        });
                    }
                }
            );
        }

        handleShareIntent(getIntent());
        handleWidgetActionIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null) {
            setIntent(intent);
            handleShareIntent(intent);
            handleWidgetActionIntent(intent);
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        if (webViewPageLoaded) {
            if (!pendingSharedPaths.isEmpty()) {
                dispatchPendingSharedPaths();
            }
            if (pendingWidgetAction != null) {
                dispatchPendingWidgetAction();
            }
        }
    }

    @Override
    public void onDestroy() {
        shareExecutor.shutdown();
        super.onDestroy();
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null || intent == lastHandledShareIntent) {
            return;
        }
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }
        String type = intent.getType();
        if (type == null || (!type.startsWith("image/") && !"*/*".equals(type))) {
            return;
        }

        List<Uri> uris = extractImageUris(intent, action);
        if (uris.isEmpty()) {
            return;
        }
        lastHandledShareIntent = intent;

        final List<Uri> cappedUris = new ArrayList<>(uris.subList(0, Math.min(uris.size(), MAX_SHARED_IMAGES)));
        shareExecutor.execute(() -> {
            List<String> copiedPaths = copySharedUrisToCache(cappedUris);
            if (copiedPaths.isEmpty()) {
                return;
            }
            runOnUiThread(() -> {
                pendingSharedPaths.addAll(copiedPaths);
                dispatchPendingSharedPaths();
            });
        });
    }

    @SuppressWarnings("deprecation")
    private List<Uri> extractImageUris(Intent intent, String action) {
        List<Uri> result = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri single;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                single = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                single = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            }
            if (single != null) {
                result.add(single);
            }
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> multiple;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                multiple = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                multiple = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            }
            if (multiple != null) {
                for (Uri u : multiple) {
                    if (u != null && !result.contains(u)) {
                        result.add(u);
                        if (result.size() >= MAX_SHARED_IMAGES) {
                            break;
                        }
                    }
                }
            }
        }

        // 部分第三方相册通过 ClipData 传递共享图片 URI
        if (result.isEmpty() && intent.getClipData() != null) {
            ClipData clipData = intent.getClipData();
            int count = Math.min(clipData.getItemCount(), MAX_SHARED_IMAGES);
            for (int i = 0; i < count; i++) {
                Uri u = clipData.getItemAt(i).getUri();
                if (u != null && !result.contains(u)) {
                    result.add(u);
                }
            }
        }

        return result;
    }

    private List<String> copySharedUrisToCache(List<Uri> uris) {
        List<String> outPaths = new ArrayList<>();
        File cacheDir = new File(getCacheDir(), SHARED_DIR_NAME);
        if (!cacheDir.exists() && !cacheDir.mkdirs()) {
            Log.w(TAG, "Failed to create shared_imports cache directory");
            return outPaths;
        }
        cleanupOldCacheFiles(cacheDir);

        ContentResolver resolver = getContentResolver();
        long now = System.currentTimeMillis();
        int idx = 0;
        for (Uri uri : uris) {
            if (outPaths.size() >= MAX_SHARED_IMAGES) {
                break;
            }
            String mime = null;
            try {
                mime = resolver.getType(uri);
            } catch (Exception ignored) {}
            if (mime != null && !mime.startsWith("image/")) {
                continue;
            }

            String ext = resolveExtension(mime);
            String filename = "shared_" + now + "_" + UUID.randomUUID().toString().substring(0, 8) + "_" + idx + "." + ext;
            idx++;
            File destFile = new File(cacheDir, filename);
            boolean ok = false;

            try (InputStream in = resolver.openInputStream(uri)) {
                if (in == null) {
                    continue;
                }
                try (OutputStream out = new FileOutputStream(destFile)) {
                    byte[] buffer = new byte[COPY_BUFFER_SIZE];
                    int read;
                    long total = 0L;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        total += read;
                    }
                    out.flush();
                    ok = total > 0L;
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed to copy shared URI: " + uri, e);
            }

            if (ok) {
                outPaths.add(destFile.getAbsolutePath());
            } else if (destFile.exists()) {
                // 清理失败或空文件
                // noinspection ResultOfMethodCallIgnored
                destFile.delete();
            }
        }
        return outPaths;
    }

    private void cleanupOldCacheFiles(File cacheDir) {
        File[] files = cacheDir.listFiles();
        if (files == null) {
            return;
        }
        long cutoff = System.currentTimeMillis() - CACHE_TTL_MS;
        for (File f : files) {
            if (f != null && f.isFile() && f.lastModified() < cutoff) {
                // noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    private String resolveExtension(String mime) {
        if (mime != null) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime.toLowerCase(Locale.US));
            if (ext != null && ext.matches("[a-z0-9]{2,5}")) {
                return ext;
            }
        }
        return "jpg";
    }

    private void dispatchPendingSharedPaths() {
        if (pendingSharedPaths.isEmpty() || !webViewPageLoaded) {
            return;
        }
        Bridge currentBridge = getBridge();
        if (currentBridge == null || currentBridge.getWebView() == null) {
            return;
        }

        List<String> batch = new ArrayList<>(pendingSharedPaths);
        pendingSharedPaths.clear();

        JSONArray jsonArray = new JSONArray();
        for (String path : batch) {
            jsonArray.put(path);
        }

        String js =
            "(function(paths){"
            + "window.__PICKDAY_SHARED_PATHS__=(window.__PICKDAY_SHARED_PATHS__||[]).concat(paths);"
            + "window.dispatchEvent(new CustomEvent('pickday:shared-images',{detail:paths}));"
            + "})("
            + jsonArray.toString()
            + ");";

        currentBridge.eval(js, null);
    }

    private void handleWidgetActionIntent(Intent intent) {
        if (intent == null || intent == lastHandledWidgetIntent) {
            return;
        }
        String action = intent.getStringExtra(EXTRA_PICKDAY_ACTION);
        if (!"capture".equals(action) && !"today".equals(action)) {
            return;
        }
        lastHandledWidgetIntent = intent;
        intent.removeExtra(EXTRA_PICKDAY_ACTION);
        pendingWidgetAction = action;
        runOnUiThread(this::dispatchPendingWidgetAction);
    }

    private void dispatchPendingWidgetAction() {
        if (pendingWidgetAction == null || !webViewPageLoaded) {
            return;
        }
        Bridge currentBridge = getBridge();
        if (currentBridge == null || currentBridge.getWebView() == null) {
            return;
        }

        String action = pendingWidgetAction;
        pendingWidgetAction = null;

        String js =
            "(function(act){"
            + "window.__PICKDAY_WIDGET_ACTION__=act;"
            + "window.dispatchEvent(new CustomEvent('pickday:widget-action',{detail:act}));"
            + "})("
            + JSONObject.quote(action)
            + ");";

        currentBridge.eval(js, null);
    }
}
