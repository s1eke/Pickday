package app.pickday.journal

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenter
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

/**
 * Android native subject segmentation via Google ML Kit Subject Segmentation.
 * Returns a lossless grayscale PNG foreground confidence mask (0..255 in RGB, A=255)
 * + width/height so the JS pipeline can run multi-blob selection, RGB guided filtering,
 * and foreground color decontamination. Rejects cleanly when GMS/model is unavailable
 * so JS falls back seamlessly to the Web Worker ONNX engine.
 */
@CapacitorPlugin(name = "SubjectCutout")
class SubjectCutoutPlugin : Plugin() {

    private var segmenter: SubjectSegmenter? = null

    @Synchronized
    private fun getOrCreateSegmenter(): SubjectSegmenter {
        return segmenter ?: SubjectSegmentation.getClient(
            SubjectSegmenterOptions.Builder()
                .enableForegroundConfidenceMask()
                .build(),
        ).also { segmenter = it }
    }

    @PluginMethod
    fun segment(call: PluginCall) {
        val imageBase64 = call.getString("imageBase64")
        if (imageBase64.isNullOrEmpty()) {
            call.reject("missing_image")
            return
        }
        val maxSide = call.getInt("maxSide", 1024) ?: 1024

        val sourceBitmap = try {
            val imageBytes = Base64.decode(imageBase64, Base64.DEFAULT)
            val decoded = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.size)
            if (decoded == null) {
                call.reject("decode_failed")
                return
            }
            val w = decoded.width
            val h = decoded.height
            val longest = maxOf(w, h)
            if (maxSide > 0 && longest > maxSide) {
                val scale = maxSide.toFloat() / longest.toFloat()
                val nw = maxOf(1, (w * scale).roundToInt())
                val nh = maxOf(1, (h * scale).roundToInt())
                val scaled = Bitmap.createScaledBitmap(decoded, nw, nh, true)
                if (scaled !== decoded) {
                    decoded.recycle()
                }
                scaled
            } else {
                decoded
            }
        } catch (t: Throwable) {
            call.reject("decode_error: ${t.message}")
            return
        }

        val width = sourceBitmap.width
        val height = sourceBitmap.height

        try {
            val inputImage = InputImage.fromBitmap(sourceBitmap, 0)
            val client = getOrCreateSegmenter()
            client
                .process(inputImage)
                .addOnSuccessListener { result ->
                    try {
                        val confBuf = result.foregroundConfidenceMask
                        val total = width * height
                        if (confBuf == null || confBuf.remaining() < total) {
                            call.reject("empty_confidence_mask")
                            return@addOnSuccessListener
                        }
                        confBuf.rewind()
                        val argb = IntArray(total)
                        for (i in 0 until total) {
                            val v = (confBuf.get() * 255.0f).roundToInt().coerceIn(0, 255)
                            // Keep A=255 so Android ARGB_8888 premultiplication preserves exact 8-bit grayscale value
                            argb[i] = 0xFF000000.toInt() or (v shl 16) or (v shl 8) or v
                        }

                        val maskBmp = Bitmap.createBitmap(argb, width, height, Bitmap.Config.ARGB_8888)
                        val pngBytes = try {
                            ByteArrayOutputStream(maxOf(4096, total / 16)).use { baos ->
                                maskBmp.compress(Bitmap.CompressFormat.PNG, 100, baos)
                                baos.toByteArray()
                            }
                        } finally {
                            maskBmp.recycle()
                        }

                        val ret = JSObject().apply {
                            put("maskBase64", Base64.encodeToString(pngBytes, Base64.NO_WRAP))
                            put("format", "png")
                            put("width", width)
                            put("height", height)
                        }
                        call.resolve(ret)
                    } catch (encodeErr: Throwable) {
                        call.reject("encode_error: ${encodeErr.message}")
                    } finally {
                        if (!sourceBitmap.isRecycled) {
                            sourceBitmap.recycle()
                        }
                    }
                }
                .addOnFailureListener { err ->
                    if (!sourceBitmap.isRecycled) {
                        sourceBitmap.recycle()
                    }
                    call.reject("mlkit_unavailable: ${err.message}")
                }
        } catch (initErr: Throwable) {
            if (!sourceBitmap.isRecycled) {
                sourceBitmap.recycle()
            }
            call.reject("mlkit_init_failed: ${initErr.message}")
        }
    }

    override fun handleOnDestroy() {
        synchronized(this) {
            segmenter?.let { client ->
                runCatching { client.close() }
            }
            segmenter = null
        }
        super.handleOnDestroy()
    }
}
