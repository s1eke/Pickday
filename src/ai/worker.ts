/// <reference lib="webworker" />
// 端侧推理 Worker：只负责跑 ONNX 模型，图像前后处理在主线程做。
//  - u2netp：显著性主体分割 → 抠图蒙版
//  - mobilenetv2：图像分类 → 认出拍的是什么，用来写评语
import * as ort from 'onnxruntime-web/wasm'

type Req =
  | { id: number; type: 'init'; base: string }
  | { id: number; type: 'warmup' }
  | { id: number; type: 'segment'; data: Float32Array; size: number }
  | { id: number; type: 'classify'; data: Float32Array; size: number; count: number }

let base = ''
const sessions: Record<string, Promise<ort.InferenceSession>> = {}

function session(file: string) {
  if (!sessions[file]) {
    sessions[file] = ort.InferenceSession.create(base + 'models/' + file, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    })
    // 加载失败（比如断网）时允许下次重试
    sessions[file].catch(() => delete sessions[file])
  }
  return sessions[file]
}

async function run(file: string, data: Float32Array, size: number): Promise<Float32Array> {
  const s = await session(file)
  const input = new ort.Tensor('float32', data, [1, 3, size, size])
  const out = await s.run({ [s.inputNames[0]]: input })
  return out[s.outputNames[0]].data as Float32Array
}

async function handle(req: Req): Promise<{ result?: unknown; transfer?: Transferable[] }> {
  switch (req.type) {
    case 'init':
      base = req.base
      // wasm 运行时由 Vite 打包进 assets，onnxruntime 会按自身脚本地址找到它，不需要额外配置路径
      ort.env.wasm.numThreads = 1 // 不依赖跨源隔离（COOP/COEP），哪儿都能跑
      return {}
    case 'warmup':
      await Promise.all([session('u2netp.onnx'), session('mobilenetv2-12-int8.onnx')])
      return {}
    case 'segment': {
      const out = await run('u2netp.onnx', req.data, req.size)
      // 输出是 1x1xSxS 的显著性图，拉伸到 0..1
      const n = req.size * req.size
      const mask = new Float32Array(n)
      let lo = Infinity
      let hi = -Infinity
      for (let i = 0; i < n; i++) {
        if (out[i] < lo) lo = out[i]
        if (out[i] > hi) hi = out[i]
      }
      const range = hi - lo || 1
      for (let i = 0; i < n; i++) mask[i] = (out[i] - lo) / range
      return { result: { mask, peak: hi }, transfer: [mask.buffer] }
    }
    case 'classify': {
      // data 里连着放了 count 个视角（同一张照片的不同取景），各跑一遍再把概率取平均，比只看一眼稳
      const per = 3 * req.size * req.size
      let probs: Float32Array | null = null
      for (let v = 0; v < req.count; v++) {
        const logits = await run('mobilenetv2-12-int8.onnx', req.data.subarray(v * per, (v + 1) * per), req.size)
        if (!probs) probs = new Float32Array(logits.length)
        let max = -Infinity
        for (const x of logits) if (x > max) max = x
        let sum = 0
        for (const x of logits) sum += Math.exp(x - max)
        for (let i = 0; i < logits.length; i++) probs[i] += Math.exp(logits[i] - max) / sum / req.count
      }
      const out = probs ?? new Float32Array(0)
      return { result: out, transfer: [out.buffer] }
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
