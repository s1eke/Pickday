// 下载端侧模型到 public/models（仓库里已带的话会跳过）
//  - u2netp：显著性主体分割（抠图），约 4.4MB，Apache-2.0
//  - mobilenetv2 int8：图像分类（自动打 tips 用），约 3.5MB，Apache-2.0
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public/models')
mkdirSync(outDir, { recursive: true })

const models = [
  ['u2netp.onnx', 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx'],
  [
    'mobilenetv2-12-int8.onnx',
    'https://github.com/onnx/models/raw/main/validated/vision/classification/mobilenet/model/mobilenetv2-12-int8.onnx',
  ],
]

for (const [name, url] of models) {
  const file = join(outDir, name)
  if (existsSync(file)) {
    console.log(`[models] ${name} 已存在，跳过`)
    continue
  }
  console.log(`[models] 下载 ${name} ...`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${name} 下载失败: ${res.status}`)
  writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  console.log(`[models] ${name} ✓`)
}
