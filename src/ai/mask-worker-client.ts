// 轻量级抠图后处理与 MaskSession Worker 客户端封装（自动回退到主线程同步实现）
import {
  type GlobalRefineOptions,
  type GlobalRefineResult,
  type LocalRefineMode,
  type LocalRefineResult,
  type RefineBox,
  decontaminateForegroundRgba,
  refineCutoutGlobal,
  refineMaskLocalROI,
  renderStickerBorderLayers,
} from './mask-refine'

export interface MaskSession {
  init(photoRgba: Uint8ClampedArray, w: number, h: number): Promise<void>
  refineRoi(params: {
    box: RefineBox
    roiAlpha: Float32Array
    strokeMask: Uint8Array
    mode: LocalRefineMode
    decontaminate?: boolean
  }): Promise<LocalRefineResult>
  decontaminateRoi(params: {
    box: RefineBox
    roiAlpha: Float32Array
  }): Promise<{ roiRgba: Uint8ClampedArray }>
  renderStickerRim(alpha: Uint8Array, w: number, h: number, radiusPx: number): Promise<Uint8ClampedArray>
  dispose(): void
}

let sharedWorker: Worker | null = null
let workerFailed = false
let reqSeq = 0
let sessionSeq = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()

function getMaskWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null
  if (sharedWorker) return sharedWorker
  try {
    const w = new Worker(new URL('./mask-worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error || 'Mask worker error'))
    }
    w.onerror = (e) => {
      workerFailed = true
      sharedWorker = null
      for (const p of pending.values()) p.reject(new Error(e.message || 'Mask worker failed'))
      pending.clear()
    }
    sharedWorker = w
    return w
  } catch {
    workerFailed = true
    return null
  }
}

function callWorker<T>(type: string, payload: object, transfer: Transferable[] = []): Promise<T> {
  const w = getMaskWorker()
  if (!w) return Promise.reject(new Error('worker_unavailable'))
  const id = ++reqSeq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    try {
      w.postMessage({ id, type, ...payload }, transfer)
    } catch (err) {
      pending.delete(id)
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

function slicePhotoRoiLocal(
  photoRgba: Uint8ClampedArray,
  w: number,
  h: number,
  box: RefineBox,
): Uint8ClampedArray {
  const rw = Math.max(0, Math.round(box.w))
  const rh = Math.max(0, Math.round(box.h))
  const bx = Math.round(box.x)
  const by = Math.round(box.y)
  const out = new Uint8ClampedArray(rw * rh * 4)
  if (rw === 0 || rh === 0) return out

  for (let y = 0; y < rh; y++) {
    const sy = Math.min(h - 1, Math.max(0, by + y))
    const dstRow = y * rw * 4
    const srcRow = sy * w * 4
    if (bx >= 0 && bx + rw <= w) {
      out.set(photoRgba.subarray(srcRow + bx * 4, srcRow + (bx + rw) * 4), dstRow)
    } else {
      for (let x = 0; x < rw; x++) {
        const sx = Math.min(w - 1, Math.max(0, bx + x))
        const sp = srcRow + sx * 4
        const dp = dstRow + x * 4
        out[dp] = photoRgba[sp]
        out[dp + 1] = photoRgba[sp + 1]
        out[dp + 2] = photoRgba[sp + 2]
        out[dp + 3] = photoRgba[sp + 3]
      }
    }
  }
  return out
}

/**
 * 在独立轻量 Worker 中异步运行 2nd-Pass 全自动精细化（无 Worker 时自动回退主线程）
 */
export async function refineGlobalOffThread(
  photoRgba: Uint8ClampedArray | Uint8Array,
  coarseAlpha: Float32Array,
  w: number,
  h: number,
  options?: GlobalRefineOptions,
): Promise<GlobalRefineResult> {
  if (getMaskWorker()) {
    try {
      // 拷贝后再 Transfer，避免外部传入的 ImageData / 蒙版缓冲区被 detach
      const rgbaCopy = new Uint8ClampedArray(photoRgba)
      const alphaCopy = new Float32Array(coarseAlpha)
      return await callWorker<GlobalRefineResult>(
        'refineGlobal',
        { photoRgba: rgbaCopy, coarseAlpha: alphaCopy, w, h, options },
        [rgbaCopy.buffer, alphaCopy.buffer],
      )
    } catch {
      // Worker 异常时无缝回退主线程
    }
  }
  return refineCutoutGlobal(photoRgba, coarseAlpha, w, h, options)
}

export async function renderBordersOffThread(
  alpha: Uint8Array, w: number, h: number, radii: number[],
): Promise<Uint8ClampedArray[]> {
  if (getMaskWorker()) {
    try {
      const copy = new Uint8Array(alpha)
      return await callWorker<Uint8ClampedArray[]>(
        'renderStickerRim', { alpha: copy, w, h, radii }, [copy.buffer],
      )
    } catch {
      // Worker 无法使用时仍可在主线程生成贴纸。
    }
  }
  return renderStickerBorderLayers(alpha, w, h, radii)
}

/** MaskEditor 原图 RGBA 仅传输一次，后续每次笔刷/圈选仅传输局部 ROI。 */
export function createMaskSession(): MaskSession {
  const sessionId = ++sessionSeq
  let disposed = false
  let fallbackState: { photoRgba: Uint8ClampedArray; w: number; h: number } | null = null
  let workerReady = false

  return {
    async init(photoRgba: Uint8ClampedArray, w: number, h: number): Promise<void> {
      if (disposed) return
      // 保留主线程兜底副本直到 dispose()，确保 Worker 中途异常时仍可无缝回退主线程精修与去杂色
      fallbackState = { photoRgba: new Uint8ClampedArray(photoRgba), w, h }
      if (getMaskWorker()) {
        try {
          const copy = new Uint8ClampedArray(photoRgba)
          await callWorker('sessionInit', { sessionId, photoRgba: copy, w, h }, [copy.buffer])
          if (disposed) {
            callWorker('sessionDispose', { sessionId }).catch(() => undefined)
            return
          }
          workerReady = true
          return
        } catch {
          workerReady = false
        }
      }
    },

    async refineRoi(params: {
      box: RefineBox
      roiAlpha: Float32Array
      strokeMask: Uint8Array
      mode: LocalRefineMode
      decontaminate?: boolean
    }): Promise<LocalRefineResult> {
      if (disposed) {
        return {
          roiAlpha: new Float32Array(params.roiAlpha),
          dirtyRect: { x: 0, y: 0, w: 0, h: 0 },
        }
      }
      if (workerReady && getMaskWorker()) {
        try {
          const alphaCopy = new Float32Array(params.roiAlpha)
          const strokeCopy = new Uint8Array(params.strokeMask)
          return await callWorker<LocalRefineResult>(
            'sessionRefineRoi',
            {
              sessionId,
              box: params.box,
              roiAlpha: alphaCopy,
              strokeMask: strokeCopy,
              mode: params.mode,
              decontaminate: params.decontaminate ?? true,
            },
            [alphaCopy.buffer, strokeCopy.buffer],
          )
        } catch {
          workerReady = false
        }
      }
      if (!fallbackState) {
        return {
          roiAlpha: new Float32Array(params.roiAlpha),
          dirtyRect: { x: 0, y: 0, w: 0, h: 0 },
        }
      }
      const rw = Math.max(0, Math.round(params.box.w))
      const rh = Math.max(0, Math.round(params.box.h))
      const roiRgba = slicePhotoRoiLocal(fallbackState.photoRgba, fallbackState.w, fallbackState.h, params.box)
      return refineMaskLocalROI({
        roiRgba,
        roiAlpha: params.roiAlpha,
        roiW: rw,
        roiH: rh,
        mode: params.mode,
        strokeMask: params.strokeMask,
        decontaminate: params.decontaminate ?? true,
      })
    },

    async decontaminateRoi(params: {
      box: RefineBox
      roiAlpha: Float32Array
    }): Promise<{ roiRgba: Uint8ClampedArray }> {
      if (disposed) {
        return { roiRgba: new Uint8ClampedArray(0) }
      }
      if (workerReady && getMaskWorker()) {
        try {
          const alphaCopy = new Float32Array(params.roiAlpha)
          return await callWorker<{ roiRgba: Uint8ClampedArray }>(
            'sessionDecontamRoi',
            { sessionId, box: params.box, roiAlpha: alphaCopy },
            [alphaCopy.buffer],
          )
        } catch {
          workerReady = false
        }
      }
      if (!fallbackState) {
        return { roiRgba: new Uint8ClampedArray(0) }
      }
      const rw = Math.max(0, Math.round(params.box.w))
      const rh = Math.max(0, Math.round(params.box.h))
      const roiRgba = slicePhotoRoiLocal(fallbackState.photoRgba, fallbackState.w, fallbackState.h, params.box)
      if (rw > 0 && rh > 0) {
        decontaminateForegroundRgba(roiRgba, params.roiAlpha, rw, rh)
      }
      return { roiRgba }
    },

    async renderStickerRim(alpha: Uint8Array, w: number, h: number, radiusPx: number): Promise<Uint8ClampedArray> {
      if (disposed) return new Uint8ClampedArray(0)
      const [rim] = await renderBordersOffThread(alpha, w, h, [radiusPx])
      return rim
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      fallbackState = null
      if (workerReady && getMaskWorker()) {
        callWorker('sessionDispose', { sessionId }).catch(() => undefined)
      }
      workerReady = false
    },
  }
}
