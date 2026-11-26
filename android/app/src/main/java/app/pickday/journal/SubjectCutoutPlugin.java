package app.pickday.journal;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenter;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions;
import java.io.ByteArrayOutputStream;
import java.nio.FloatBuffer;

/**
 * Android native subject segmentation via Google ML Kit Subject Segmentation.
 * Returns a lossless grayscale PNG foreground confidence mask (0..255 in RGB, A=255)
 * + width/height so the JS pipeline can run multi-blob selection, RGB guided filtering,
 * and foreground color decontamination. Rejects cleanly when GMS/model is unavailable
 * so JS falls back seamlessly to the Web Worker ONNX engine.
 */
@CapacitorPlugin(name = "SubjectCutout")
public class SubjectCutoutPlugin extends Plugin {

    private SubjectSegmenter segmenter;

    private synchronized SubjectSegmenter getOrCreateSegmenter() {
        if (segmenter == null) {
            SubjectSegmenterOptions options = new SubjectSegmenterOptions.Builder()
                .enableForegroundConfidenceMask()
                .build();
            segmenter = SubjectSegmentation.getClient(options);
        }
        return segmenter;
    }

    @PluginMethod
    public void segment(PluginCall call) {
        String imageBase64 = call.getString("imageBase64");
        if (imageBase64 == null || imageBase64.isEmpty()) {
            call.reject("missing_image");
            return;
        }
        int maxSide = call.getInt("maxSide", 1024);

        final Bitmap sourceBitmap;
        try {
            byte[] imageBytes = Base64.decode(imageBase64, Base64.DEFAULT);
            Bitmap decoded = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.length);
            if (decoded == null) {
                call.reject("decode_failed");
                return;
            }
            int w = decoded.getWidth();
            int h = decoded.getHeight();
            int longest = Math.max(w, h);
            if (maxSide > 0 && longest > maxSide) {
                float scale = (float) maxSide / (float) longest;
                int nw = Math.max(1, Math.round(w * scale));
                int nh = Math.max(1, Math.round(h * scale));
                sourceBitmap = Bitmap.createScaledBitmap(decoded, nw, nh, true);
                if (sourceBitmap != decoded) {
                    decoded.recycle();
                }
            } else {
                sourceBitmap = decoded;
            }
        } catch (Throwable t) {
            call.reject("decode_error: " + t.getMessage());
            return;
        }

        final int width = sourceBitmap.getWidth();
        final int height = sourceBitmap.getHeight();

        try {
            InputImage inputImage = InputImage.fromBitmap(sourceBitmap, 0);
            SubjectSegmenter client = getOrCreateSegmenter();
            client
                .process(inputImage)
                .addOnSuccessListener(result -> {
                    try {
                        FloatBuffer confBuf = result.getForegroundConfidenceMask();
                        int total = width * height;
                        if (confBuf == null || confBuf.remaining() < total) {
                            sourceBitmap.recycle();
                            call.reject("empty_confidence_mask");
                            return;
                        }
                        confBuf.rewind();
                        int[] argb = new int[total];
                        for (int i = 0; i < total; i++) {
                            float c = confBuf.get();
                            int v = Math.max(0, Math.min(255, Math.round(c * 255.0f)));
                            // Keep A=255 so Android ARGB_8888 premultiplication preserves exact 8-bit grayscale value
                            argb[i] = 0xFF000000 | (v << 16) | (v << 8) | v;
                        }
                        sourceBitmap.recycle();

                        Bitmap maskBmp = Bitmap.createBitmap(argb, width, height, Bitmap.Config.ARGB_8888);
                        ByteArrayOutputStream baos = new ByteArrayOutputStream(Math.max(4096, total / 16));
                        maskBmp.compress(Bitmap.CompressFormat.PNG, 100, baos);
                        maskBmp.recycle();

                        JSObject ret = new JSObject();
                        ret.put("maskBase64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP));
                        ret.put("format", "png");
                        ret.put("width", width);
                        ret.put("height", height);
                        call.resolve(ret);
                    } catch (Throwable encodeErr) {
                        call.reject("encode_error: " + encodeErr.getMessage());
                    }
                })
                .addOnFailureListener(err -> {
                    sourceBitmap.recycle();
                    call.reject("mlkit_unavailable: " + err.getMessage());
                });
        } catch (Throwable initErr) {
            sourceBitmap.recycle();
            call.reject("mlkit_init_failed: " + initErr.getMessage());
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            if (segmenter != null) {
                try {
                    segmenter.close();
                } catch (Throwable ignored) {}
                segmenter = null;
            }
        }
        super.handleOnDestroy();
    }
}
