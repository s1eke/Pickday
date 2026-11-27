// Android 原生主体分割桥接（Google ML Kit Subject Segmentation）：
// - 在 Capacitor Android 壳内优先调用原生 SubjectCutout 插件（走 GMS NPU/GPU 硬件加速）
// - 若非原生环境、设备无 Google Play 服务、模型尚未就绪或超时，静默返回 null，无缝回退到 Web Worker ONNX 管线
import { Capacitor, registerPlugin } from '@capacitor/core'

export interface NativeSubjectMaskPayload {
  /** Base64 编码的 8-bit 单通道灰度置信度图 (PNG 或 Raw Uint8 bytes, 长度 = width * height) */
  maskBase64: string
  /** 编码格式：'raw8' 表示直接 width*height 字节的 0..255 置信度；'png' 表示灰度 PNG */
  format?: 'raw8' | 'png'
  width: number
  height: number
}

export interface SubjectCutoutNativePlugin {
  segment(options: { imageBase64: string; maxSide?: number }): Promise<NativeSubjectMaskPayload>
}

const SubjectCutout = registerPlugin<SubjectCutoutNativePlugin>('SubjectCutout')

export interface NativeSubjectMaskResult {
  mask: Float32Array
  width: number
  height: number
}

/** 若上次已知设备不支持 GMS ML Kit（例如无 GMS 国产 ROM），本次会话直接跳过避免重复等待 */
let nativeUnavailable = false

function canvasToImageBase64(photo: HTMLCanvasElement, maxSide = 1024): string | null {
  let src = photo
  const k = Math.min(1, maxSide / Math.max(photo.width, photo.height))
  if (k < 1) {
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(photo.width * k))
    c.height = Math.max(1, Math.round(photo.height * k))
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(photo, 0, 0, c.width, c.height)
    src = c
  }
  // 高质量 JPEG (0.96) 在极小传输体积下显著抑制高对比边界处的 8×8 DCT 振铃伪影；小尺寸图直接走无损 PNG
  const useLossless = src.width * src.height <= 360_000
  const dataUrl = useLossless ? src.toDataURL('image/png') : src.toDataURL('image/jpeg', 0.96)
  const comma = dataUrl.indexOf(',')
  return comma >= 0 ? dataUrl.slice(comma + 1) : null
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function decodePngMask(bytes: Uint8Array, expectedW: number, expectedH: number): Promise<Float32Array | null> {
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'image/png' })
  let bmp: ImageBitmap | null = null
  try {
    bmp = await createImageBitmap(blob)
    const c = document.createElement('canvas')
    c.width = expectedW
    c.height = expectedH
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(bmp, 0, 0, expectedW, expectedH)
    const data = ctx.getImageData(0, 0, expectedW, expectedH).data
    const n = expectedW * expectedH
    const mask = new Float32Array(n)
    const inv255 = 1 / 255
    for (let i = 0; i < n; i++) {
      // 兼容灰度通道 R 或 Alpha 通道
      mask[i] = data[i * 4] * inv255
    }
    return mask
  } catch {
    return null
  } finally {
    bmp?.close()
  }
}

/**
 * 尝试通过 Android 原生 ML Kit Subject Segmentation 获取前景置信度蒙版 (0..1)。
 * 任何平台不支持 / GMS 缺失 / 模型下载中 / 超时均返回 null，由调用方无缝回退至 Worker ONNX。
 */
export async function nativeSubjectMask(
  photo: HTMLCanvasElement,
  timeoutMs = 5500,
): Promise<NativeSubjectMaskResult | null> {
  if (nativeUnavailable) return null
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return null

  const imageBase64 = canvasToImageBase64(photo, 1024)
  if (!imageBase64) return null

  let timer = 0
  try {
    const res = await Promise.race([
      SubjectCutout.segment({ imageBase64, maxSide: 1024 }),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('native_cutout_timeout')), timeoutMs)
      }),
    ])
    window.clearTimeout(timer)

    if (!res || !res.maskBase64 || res.width <= 0 || res.height <= 0) return null
    const bytes = decodeBase64Bytes(res.maskBase64)
    const n = res.width * res.height

    if ((res.format === 'raw8' || !res.format) && bytes.length === n) {
      const mask = new Float32Array(n)
      const inv255 = 1 / 255
      for (let i = 0; i < n; i++) mask[i] = bytes[i] * inv255
      return { mask, width: res.width, height: res.height }
    }

    const pngMask = await decodePngMask(bytes, res.width, res.height)
    if (!pngMask) return null
    return { mask: pngMask, width: res.width, height: res.height }
  } catch (err) {
    window.clearTimeout(timer)
    const msg = err instanceof Error ? err.message : String(err)
    // 若插件未注册或 GMS 明确不可用，标记会话内跳过，避免每次拍照白等
    if (/not implemented|unimplemented|unavailable|play_services/i.test(msg)) {
      nativeUnavailable = true
    }
    return null
  }
}
