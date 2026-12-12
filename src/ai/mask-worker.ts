/// <reference lib="webworker" />
// 轻量级纯数学抠图后处理与局部 ROI 交互精修 Worker（零 ONNX 依赖，毫秒级启动）：
// - refineGlobal: 全自动 2nd-Pass 精细化（不阻塞主线程 UI 动画）
// - MaskSession: 缓存工作分辨率原图 RGBA，支撑 MaskEditor 的局部 ROI 精修、去杂色预览与 EDT 白边渲染
import {
  type GlobalRefineOptions,
  type LocalRefineMode,
  type RefineBox,
  decontaminateForegroundRgba,
  refineCutoutGlobal,
  refineMaskLocalROI,
  renderStickerBorderLayers,
} from './mask-refine'

interface SessionState {
  photoRgba: Uint8ClampedArray
  w: number
  h: number
}

const sessions = new Map<number, SessionState>()

type Req =
  | {
      id: number
      type: 'refineGlobal'
      photoRgba: Uint8ClampedArray
      coarseAlpha: Float32Array
      w: number
      h: number
      options?: GlobalRefineOptions
    }
  | {
      id: number
      type: 'sessionInit'
      sessionId: number
      photoRgba: Uint8ClampedArray
      w: number
      h: number
    }
  | {
      id: number
      type: 'sessionRefineRoi'
      sessionId: number
      box: RefineBox
      roiAlpha: Float32Array
      strokeMask: Uint8Array
      mode: LocalRefineMode
      decontaminate?: boolean
    }
  | {
      id: number
      type: 'sessionDecontamRoi'
      sessionId: number
      box: RefineBox
      roiAlpha: Float32Array
    }
  | {
      id: number
      type: 'renderStickerRim'
      alpha: Uint8Array
      w: number
      h: number
      radii: number[]
    }
  | {
      id: number
      type: 'sessionDispose'
      sessionId: number
    }

function slicePhotoRoi(session: SessionState, box: RefineBox): Uint8ClampedArray {
  const { photoRgba, w, h } = session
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

function handle(req: Req): { result?: unknown; transfer?: Transferable[] } {
  switch (req.type) {
    case 'refineGlobal': {
      const res = refineCutoutGlobal(req.photoRgba, req.coarseAlpha, req.w, req.h, req.options)
      const transfer: Transferable[] = [res.alpha.buffer]
      if (res.rgba) transfer.push(res.rgba.buffer)
      return { result: res, transfer }
    }
    case 'sessionInit': {
      sessions.set(req.sessionId, { photoRgba: req.photoRgba, w: req.w, h: req.h })
      return { result: {} }
    }
    case 'sessionRefineRoi': {
      const s = sessions.get(req.sessionId)
      if (!s) throw new Error('MaskSession not initialized')
      const rw = Math.max(0, Math.round(req.box.w))
      const rh = Math.max(0, Math.round(req.box.h))
      const roiRgba = slicePhotoRoi(s, req.box)
      const res = refineMaskLocalROI({
        roiRgba,
        roiAlpha: req.roiAlpha,
        roiW: rw,
        roiH: rh,
        mode: req.mode,
        strokeMask: req.strokeMask,
        decontaminate: req.decontaminate ?? true,
      })
      const transfer: Transferable[] = [res.roiAlpha.buffer]
      if (res.roiRgba) transfer.push(res.roiRgba.buffer)
      return { result: res, transfer }
    }
    case 'sessionDecontamRoi': {
      const s = sessions.get(req.sessionId)
      if (!s) throw new Error('MaskSession not initialized')
      const rw = Math.max(0, Math.round(req.box.w))
      const rh = Math.max(0, Math.round(req.box.h))
      const roiRgba = slicePhotoRoi(s, req.box)
      if (rw > 0 && rh > 0) {
        decontaminateForegroundRgba(roiRgba, req.roiAlpha, rw, rh)
      }
      return { result: { roiRgba }, transfer: [roiRgba.buffer] }
    }
    case 'renderStickerRim': {
      const layers = renderStickerBorderLayers(req.alpha, req.w, req.h, req.radii)
      return { result: layers, transfer: layers.map((layer) => layer.buffer) }
    }
    case 'sessionDispose': {
      sessions.delete(req.sessionId)
      return { result: {} }
    }
  }
}

self.onmessage = (e: MessageEvent<Req>) => {
  const { id } = e.data
  try {
    const { result, transfer } = handle(e.data)
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, result }, transfer ?? [])
  } catch (err) {
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
