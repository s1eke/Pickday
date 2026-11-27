// 校验并准备 public/models 下的端侧 AI 模型与中文开放词表资产：
//  - seg-model.onnx：TRACER-Efficient-3 384x384 uint8 量化显著性分割模型（约 14.2MB，Apache-2.0）
//  - vision-encoder.onnx：TinyCLIP ViT-40M/32 混合量化视觉编码器（约 24.0MB，MIT）
//  - zh-vocab.bin：PKVC v1 Float16 预计算中文日常概念 + 画面氛围向量（约 783KB，MIT）
//  - zh-vocab.json：中文概念分类、语义槽位与校准温度元数据（约 45KB，MIT）
//
// 可选参数：
//  - `--hd`：额外拉取可选高清分割模型 `public/models/seg-model-hd.onnx`（IS-Net general-use INT8，约 42.2MB，MIT / Apache-2.0 DIS）
//            供本地测试或可选离线预置使用；默认 `npm run models` 不包含此文件，以免基础 APK 体积膨胀。
//  - `--force`：配合 `--hd` 强制重新下载高清模型。
import { spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(rootDir, 'public/models')
mkdirSync(outDir, { recursive: true })

const ASSETS = [
  { name: 'seg-model.onnx', desc: 'TRACER-TE3 主体分割模型 (Apache-2.0)', minBytes: 5 * 1024 * 1024 },
  { name: 'vision-encoder.onnx', desc: 'TinyCLIP 视觉编码器 (MIT)', minBytes: 10 * 1024 * 1024 },
  { name: 'zh-vocab.bin', desc: '中文开放词表与氛围向量 (PKVC v1)', minBytes: 64 * 1024 },
  { name: 'zh-vocab.json', desc: '中文开放词表元数据', minBytes: 4 * 1024 },
]

const HD_ASSET = {
  name: 'seg-model-hd.onnx',
  desc: 'IS-Net general-use INT8 高清主体分割模型 (MIT / Apache-2.0 DIS)',
  minBytes: 20 * 1024 * 1024,
  urls: [
    'https://hf-mirror.com/xrds/isnet-general-onnx-int8/resolve/main/onnx/model_quantized.onnx',
    'https://huggingface.co/xrds/isnet-general-onnx-int8/resolve/main/onnx/model_quantized.onnx',
  ],
}

function formatSize(bytes) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`
}

async function fetchOptionalHdModel(force) {
  const target = join(outDir, HD_ASSET.name)
  if (!force && existsSync(target)) {
    const size = statSync(target).size
    if (size >= HD_ASSET.minBytes) {
      console.log(`[models] ✓ ${HD_ASSET.name} (${formatSize(size)}) — ${HD_ASSET.desc}（已存在）`)
      return
    }
  }

  const tmp = `${target}.tmp`
  let lastErr = null
  for (const url of HD_ASSET.urls) {
    console.log(`[models] ↓ 正在下载 ${HD_ASSET.name} ← ${url}`)
    try {
      const res = await fetch(url, { redirect: 'follow' })
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`)
      }
      await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
      const size = statSync(tmp).size
      if (size < HD_ASSET.minBytes) {
        throw new Error(`文件体积异常 (${formatSize(size)})`)
      }
      renameSync(tmp, target)
      console.log(`[models] ✓ ${HD_ASSET.name} (${formatSize(size)}) — ${HD_ASSET.desc}`)
      console.log('[models] 提示：若需控制基础 APK 体积，发布 APK 前可删除 public/models/seg-model-hd.onnx，改由 App 内按需下载。')
      return
    } catch (err) {
      lastErr = err
      if (existsSync(tmp)) {
        try {
          unlinkSync(tmp)
        } catch {}
      }
      console.warn(`[models] ! 下载失败 (${url}): ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  throw new Error(`下载 ${HD_ASSET.name} 失败: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`)
}

const args = new Set(process.argv.slice(2))
const wantHd = args.has('--hd')
const force = args.has('--force')

const missingVision = ['vision-encoder.onnx', 'zh-vocab.bin', 'zh-vocab.json'].some(
  (name) => !existsSync(join(outDir, name)),
)

if (missingVision) {
  const pyScript = join(rootDir, 'scripts/build-vocab.py')
  if (existsSync(pyScript)) {
    console.log('[models] 检测到视觉编码器或中文词表缺失，尝试运行 scripts/build-vocab.py 生成…')
    const r = spawnSync('python3', [pyScript], { cwd: rootDir, stdio: 'inherit' })
    if (r.status !== 0) {
      throw new Error('scripts/build-vocab.py 执行失败，请检查 Python 依赖或从 Git 恢复 public/models/')
    }
  }
}

let hasError = false
for (const asset of ASSETS) {
  const file = join(outDir, asset.name)
  if (!existsSync(file)) {
    console.error(`[models] ✗ 缺失 ${asset.name}（${asset.desc}）— 请执行 git checkout -- public/models/${asset.name}`)
    hasError = true
    continue
  }
  const size = statSync(file).size
  if (size < asset.minBytes) {
    console.error(`[models] ✗ ${asset.name} 体积异常 (${formatSize(size)})`)
    hasError = true
    continue
  }
  if (asset.name === 'zh-vocab.bin') {
    const hdr = readFileSync(file).subarray(0, 4).toString('ascii')
    if (hdr !== 'PKVC') {
      console.error(`[models] ✗ zh-vocab.bin 魔数异常: ${hdr}`)
      hasError = true
      continue
    }
  } else if (asset.name === 'zh-vocab.json') {
    const meta = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(meta.concepts) || meta.concepts.length === 0) {
      console.error('[models] ✗ zh-vocab.json 概念列表为空')
      hasError = true
      continue
    }
  }
  console.log(`[models] ✓ ${asset.name} (${formatSize(size)}) — ${asset.desc}`)
}

if (wantHd) {
  try {
    await fetchOptionalHdModel(force)
  } catch (err) {
    console.error(`[models] ✗ ${err instanceof Error ? err.message : String(err)}`)
    hasError = true
  }
}

if (hasError) process.exit(1)
