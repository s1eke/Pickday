// 零依赖纯 TypeScript PDF 1.4 生成器：将 JPEG 图片无损直通封装为 A5 竖版（可自定义尺寸）多页手账本 PDF

export interface PdfJpegPage {
  /** 标准 JPEG 文件字节流（如 canvas.toBlob('image/jpeg', 0.9)） */
  jpegBytes: Uint8Array
  /** 图片像素宽度 */
  width: number
  /** 图片像素高度 */
  height: number
}

export interface PdfOptions {
  /** 页面宽度（pt，1 pt = 1/72 inch），默认 A5 竖版 419.53 pt（148mm） */
  pageWidthPt?: number
  /** 页面高度（pt），默认 A5 竖版 595.28 pt（210mm） */
  pageHeightPt?: number
  /** 四周边距（pt），默认 20 pt */
  marginPt?: number
}

/** A5 竖版标准尺寸（148mm × 210mm 换算为 PostScript points） */
export const A5_WIDTH_PT = 419.53
export const A5_HEIGHT_PT = 595.28
export const DEFAULT_MARGIN_PT = 20

const encoder = new TextEncoder()

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0'
  const rounded = Math.round(n * 10000) / 10000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

/** 从 JPEG SOF 标记中探测色彩通道数，确保灰度/CMYK/RGB 都能正确声明 ColorSpace */
function detectJpegColorSpace(bytes: Uint8Array): '/DeviceRGB' | '/DeviceGray' | '/DeviceCMYK' {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return '/DeviceRGB'
  }
  let pos = 2
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) {
      pos++
      continue
    }
    while (pos < bytes.length && bytes[pos] === 0xff) pos++
    if (pos >= bytes.length) break
    const marker = bytes[pos++]

    // 无负载的独立标记（SOI / EOI / RST0..7 / TEM）
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    if (pos + 2 > bytes.length) break
    const segLen = (bytes[pos] << 8) | bytes[pos + 1]
    if (segLen < 2 || pos + segLen > bytes.length) break

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (isSof && segLen >= 8) {
      const components = bytes[pos + 7]
      if (components === 1) return '/DeviceGray'
      if (components === 4) return '/DeviceCMYK'
      return '/DeviceRGB'
    }
    pos += segLen
  }
  return '/DeviceRGB'
}

/**
 * 将一组 JPEG 字节流打包为标准 PDF 1.4 文档（/DCTDecode 无损直通，体积紧凑且生成极快）。
 * 默认 A5 竖版（419.53 × 595.28 pt），每页图片保持原始宽高比居中适配边距。
 */
export function buildJpegPdf(pages: PdfJpegPage[], opts?: PdfOptions): Blob {
  if (pages.length === 0) {
    throw new Error('至少需要 1 页内容才能生成 PDF')
  }

  const pageW = Math.max(72, opts?.pageWidthPt ?? A5_WIDTH_PT)
  const pageH = Math.max(72, opts?.pageHeightPt ?? A5_HEIGHT_PT)
  const rawMargin = opts?.marginPt ?? DEFAULT_MARGIN_PT
  const margin = Math.max(0, Math.min(rawMargin, Math.min(pageW, pageH) / 3))
  const availW = Math.max(1, pageW - margin * 2)
  const availH = Math.max(1, pageH - margin * 2)

  // 对象编号分配：
  // 1: Catalog (/Root)
  // 2: Pages (/Pages)
  // 每页 i 占 3 个对象：imgObj = 3 + i*3, contentObj = 4 + i*3, pageObj = 5 + i*3
  const totalObjs = 2 + pages.length * 3
  const offsets = new Array<number>(totalObjs + 1).fill(0)

  const chunks: Uint8Array[] = []
  let byteOffset = 0

  const writeBytes = (data: Uint8Array) => {
    chunks.push(data)
    byteOffset += data.byteLength
  }

  const writeAscii = (text: string) => {
    writeBytes(encoder.encode(text))
  }

  // PDF 1.4 头 + 二进制注释行（确保传输工具以二进制流处理）
  writeAscii('%PDF-1.4\n')
  writeBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  // 1 0 obj: Catalog
  offsets[1] = byteOffset
  writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  // 2 0 obj: Pages
  const kidsRefs = pages.map((_, i) => `${5 + i * 3} 0 R`).join(' ')
  offsets[2] = byteOffset
  writeAscii(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRefs} ] /Count ${pages.length} >>\nendobj\n`)

  // 逐页写入 Image XObject、Content Stream 与 Page 对象
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]
    const imgObj = 3 + i * 3
    const contentObj = 4 + i * 3
    const pageObj = 5 + i * 3

    const imgW = Math.max(1, Math.round(page.width))
    const imgH = Math.max(1, Math.round(page.height))
    const colorSpace = detectJpegColorSpace(page.jpegBytes)
    const decodeArray = colorSpace === '/DeviceCMYK' ? ' /Decode [1 0 1 0 1 0 1 0]' : ''

    // Image XObject (/DCTDecode 无损直通 JPEG 字节)
    offsets[imgObj] = byteOffset
    writeAscii(
      `${imgObj} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} ` +
        `/ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode${decodeArray} ` +
        `/Length ${page.jpegBytes.byteLength} >>\nstream\n`,
    )
    writeBytes(page.jpegBytes)
    writeAscii('\nendstream\nendobj\n')

    // 计算保持宽高比的居中绘制矩形（PDF 坐标系原点在左下角）
    const scale = Math.min(availW / imgW, availH / imgH)
    const drawW = imgW * scale
    const drawH = imgH * scale
    const drawX = (pageW - drawW) / 2
    const drawY = (pageH - drawH) / 2

    const contentStream =
      `q\n${fmtNum(drawW)} 0 0 ${fmtNum(drawH)} ${fmtNum(drawX)} ${fmtNum(drawY)} cm\n/Im0 Do\nQ\n`
    const contentBytes = encoder.encode(contentStream)

    // Content stream object
    offsets[contentObj] = byteOffset
    writeAscii(`${contentObj} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`)
    writeBytes(contentBytes)
    writeAscii('endstream\nendobj\n')

    // Page object
    offsets[pageObj] = byteOffset
    writeAscii(
      `${pageObj} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtNum(pageW)} ${fmtNum(pageH)}] ` +
        `/Resources << /ProcSet [/PDF /ImageC /ImageB] /XObject << /Im0 ${imgObj} 0 R >> >> ` +
        `/Contents ${contentObj} 0 R >>\nendobj\n`,
    )
  }

  // 交叉引用表 (xref) —— 每条记录严格 20 字节
  const xrefOffset = byteOffset
  writeAscii(`xref\n0 ${totalObjs + 1}\n`)
  writeAscii('0000000000 65535 f \n')
  for (let id = 1; id <= totalObjs; id++) {
    writeAscii(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }

  // 文件尾 (trailer + startxref + %%EOF)
  writeAscii(
    `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  )

  // 合并为单一连续 ArrayBuffer，避免 Blob 碎片并兼容严格 TypeScript BlobPart 类型
  const out = new Uint8Array(byteOffset)
  let cursor = 0
  for (const chunk of chunks) {
    out.set(chunk, cursor)
    cursor += chunk.byteLength
  }

  return new Blob([out], { type: 'application/pdf' })
}
