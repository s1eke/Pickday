/// <reference lib="webworker" />
// 端侧推理 Worker：只负责跑 ONNX 模型与预计算向量检索，图像前后处理在主线程做。
//  - seg-model.onnx / 按需下载的 IS-Net HD：显著性/精细主体分割 → 校准前景概率蒙版
//  - vision-encoder.onnx + zh-vocab.*：TinyCLIP 开放词表视觉编码 → 中文日常概念 + 画面氛围 + 个人记忆向量
import * as ort from 'onnxruntime-web/wasm'
import { classifyViews, initClsEngine, warmupVision } from './cls-engine'
import {
  configureSegModel,
  getActiveSegSpec,
  initSegEngine,
  runSegment,
  warmupSegEngine,
  type SegModelMode,
} from './seg-engine'

type Req =
  | { id: number; type: 'init'; base: string }
  | { id: number; type: 'warmup' }
  | { id: number; type: 'getSegSpec' }
  | { id: number; type: 'setSegModel'; mode: SegModelMode; modelBytes?: ArrayBuffer | null }
  | { id: number; type: 'segment'; data: Float32Array; size: number }
  | { id: number; type: 'classify'; data: Float32Array; size: number; count: number; weights?: number[] }

async function handle(req: Req): Promise<{ result?: unknown; transfer?: Transferable[] }> {
  switch (req.type) {
    case 'init':
      // wasm 运行时由 Vite 打包进 assets，onnxruntime 会按自身脚本地址找到它，不需要额外配置路径
      ort.env.wasm.numThreads = 1 // 不依赖跨源隔离（COOP/COEP），哪儿都能跑
      initSegEngine(req.base, ort)
      initClsEngine(req.base)
      return {}
    case 'warmup':
      await Promise.all([warmupSegEngine(), warmupVision()])
      return {}
    case 'getSegSpec':
      return { result: getActiveSegSpec() }
    case 'setSegModel': {
      const spec = await configureSegModel(req.mode, req.modelBytes ?? null)
      return { result: spec }
    }
    case 'segment': {
      const { mask, peak } = await runSegment(req.data, req.size)
      return { result: { mask, peak }, transfer: [mask.buffer] }
    }
    case 'classify': {
      const out = await classifyViews(req.data, req.size, req.count, req.weights)
      const transfer: Transferable[] = []
      if (out.probs.byteLength > 0) transfer.push(out.probs.buffer)
      if (out.embed.byteLength > 0 && out.embed.buffer !== out.probs.buffer) transfer.push(out.embed.buffer)
      return { result: out, transfer }
    }
  }
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id } = e.data
  try {
    const { result, transfer } = await handle(e.data)
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, result }, transfer ?? [])
  } catch (err) {
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
