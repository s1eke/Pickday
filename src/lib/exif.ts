// 纯前端 EXIF 拍摄时间解析与手账日期智能对齐（支持 JPEG APP1 与 WebP EXIF，兼容 II / MM 字节序）

export interface PhotoTimeInfo {
  /** 用于生成评语（早午晚餐、星期几、本月第几次）的基准时间 */
  date: Date
  /** 是否拥有可信的具体拍摄小时（补记往日手账且照片非当日拍摄时为 false，避免误报「深夜加餐 / 周日」） */
  hasExactHour: boolean
  /** 时间来源 */
  source: 'exif' | 'file' | 'page' | 'now'
  /** 从照片元数据中解析出的原始 EXIF 拍摄时间（无则为 null） */
  exifDate: Date | null
}

const TAG_EXIF_IFD = 0x8769
const TAG_DATETIME_ORIGINAL = 0x9003
const TAG_DATETIME_DIGITIZED = 0x9004
const TAG_DATETIME = 0x0132

const pad2 = (n: number) => String(n).padStart(2, '0')

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function parsePageNoon(pageDate: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(pageDate.trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const d = new Date(year, month - 1, day, 12, 0, 0, 0)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return d
}

function combinePageDateAndTime(pageNoon: Date, timeSource: Date): Date {
  return new Date(
    pageNoon.getFullYear(),
    pageNoon.getMonth(),
    pageNoon.getDate(),
    timeSource.getHours(),
    timeSource.getMinutes(),
    timeSource.getSeconds(),
    0,
  )
}

/** 解析 EXIF 时间字符串："YYYY:MM:DD HH:MM:SS"（亦兼容 '-' 分隔） */
export function parseExifDateString(raw: string): Date | null {
  const cleaned = raw.replace(/\0+$/, '').trim()
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})\s+(\d{2}):(\d{2}):(\d{2})/.exec(cleaned)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const hour = Number(m[4])
  const minute = Number(m[5])
  const second = Number(m[6])
  if (
    year < 1990 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null
  }
  const d = new Date(year, month - 1, day, hour, minute, second, 0)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return d
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(bytes.length, offset + length)
  let out = ''
  for (let i = offset; i < end; i++) {
    const c = bytes[i]
    if (c === 0) break
    out += String.fromCharCode(c)
  }
  return out
}

/** 解析 TIFF 头部起始的字节块（II 小端 / MM 大端）提取拍摄时间 */
export function parseTiffExifDate(bytes: Uint8Array, tiffOffset: number, maxLen?: number): Date | null {
  const limit = maxLen !== undefined ? Math.min(bytes.length, tiffOffset + maxLen) : bytes.length
  if (tiffOffset < 0 || tiffOffset + 8 > limit) return null

  const b0 = bytes[tiffOffset]
  const b1 = bytes[tiffOffset + 1]
  let littleEndian: boolean
  if (b0 === 0x49 && b1 === 0x49) littleEndian = true // 'II'
  else if (b0 === 0x4d && b1 === 0x4d) littleEndian = false // 'MM'
  else return null

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (pos: number) => (pos + 2 <= limit ? view.getUint16(pos, littleEndian) : 0)
  const u32 = (pos: number) => (pos + 4 <= limit ? view.getUint32(pos, littleEndian) : 0)

  if (u16(tiffOffset + 2) !== 0x002a) return null
  const ifd0Rel = u32(tiffOffset + 4)
  if (ifd0Rel < 8) return null

  const readIfdStrings = (ifdPos: number): Map<number, string> => {
    const found = new Map<number, string>()
    if (ifdPos + 2 > limit) return found
    const count = u16(ifdPos)
    // 防御损坏头部：单个 IFD 条目数不应超过合理上限
    const safeCount = Math.min(count, 256)
    for (let i = 0; i < safeCount; i++) {
      const entry = ifdPos + 2 + i * 12
      if (entry + 12 > limit) break
      const tag = u16(entry)
      const type = u16(entry + 2)
      const numValues = u32(entry + 4)
      if (tag === TAG_EXIF_IFD && (type === 4 || type === 3)) {
        const ptr = type === 4 ? u32(entry + 8) : u16(entry + 8)
        found.set(TAG_EXIF_IFD, String(ptr))
        continue
      }
      if (
        (tag === TAG_DATETIME_ORIGINAL || tag === TAG_DATETIME_DIGITIZED || tag === TAG_DATETIME) &&
        (type === 2 || type === 7) &&
        numValues >= 10 &&
        numValues <= 64
      ) {
        const valPos = numValues <= 4 ? entry + 8 : tiffOffset + u32(entry + 8)
        if (valPos >= tiffOffset && valPos < limit) {
          found.set(tag, readAscii(bytes, valPos, Math.min(numValues, limit - valPos)))
        }
      }
    }
    return found
  }

  const ifd0 = readIfdStrings(tiffOffset + ifd0Rel)
  const subPtrStr = ifd0.get(TAG_EXIF_IFD)
  if (subPtrStr) {
    const subPtr = Number(subPtrStr)
    if (subPtr > 0 && tiffOffset + subPtr < limit) {
      const exifIfd = readIfdStrings(tiffOffset + subPtr)
      const orig = exifIfd.get(TAG_DATETIME_ORIGINAL)
      if (orig) {
        const d = parseExifDateString(orig)
        if (d) return d
      }
      const digi = exifIfd.get(TAG_DATETIME_DIGITIZED)
      if (digi) {
        const d = parseExifDateString(digi)
        if (d) return d
      }
    }
  }

  // 部分精简相机将 DateTimeOriginal 直接写在 IFD0，或仅保留 IFD0 DateTime
  for (const tag of [TAG_DATETIME_ORIGINAL, TAG_DATETIME_DIGITIZED, TAG_DATETIME]) {
    const raw = ifd0.get(tag)
    if (raw) {
      const d = parseExifDateString(raw)
      if (d) return d
    }
  }
  return null
}

function hasExifHeader(bytes: Uint8Array, pos: number): boolean {
  return (
    pos + 6 <= bytes.length &&
    bytes[pos] === 0x45 && // E
    bytes[pos + 1] === 0x78 && // x
    bytes[pos + 2] === 0x69 && // i
    bytes[pos + 3] === 0x66 && // f
    bytes[pos + 4] === 0x00 &&
    bytes[pos + 5] === 0x00
  )
}

/** 从内存字节流（JPEG / WebP / 裸 TIFF EXIF 块）解析拍摄时间 */
export function parseExifDate(input: ArrayBuffer | Uint8Array): Date | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length < 12) return null

  // 1. JPEG: SOI 0xFFD8
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) {
        pos++
        continue
      }
      // 跳过填充 0xFF
      while (pos < bytes.length && bytes[pos] === 0xff) pos++
      if (pos >= bytes.length) break
      const marker = bytes[pos]
      pos++
      // SOS (0xDA) 或 EOI (0xD9)：元数据段已结束
      if (marker === 0xda || marker === 0xd9) break
      // 无长度字段的独立标记
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (pos + 2 > bytes.length) break
      const segLen = (bytes[pos] << 8) | bytes[pos + 1]
      if (segLen < 2) break
      const payloadStart = pos + 2
      const payloadLen = segLen - 2
      if (marker === 0xe1 && payloadLen >= 14 && hasExifHeader(bytes, payloadStart)) {
        const d = parseTiffExifDate(bytes, payloadStart + 6, payloadLen - 6)
        if (d) return d
      }
      pos += segLen
    }
    return null
  }

  // 2. WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let pos = 12
    while (pos + 8 <= bytes.length) {
      const c0 = bytes[pos]
      const c1 = bytes[pos + 1]
      const c2 = bytes[pos + 2]
      const c3 = bytes[pos + 3]
      const chunkSize = view.getUint32(pos + 4, true)
      const dataStart = pos + 8
      if (c0 === 0x45 && c1 === 0x58 && c2 === 0x49 && c3 === 0x46) {
        // WebP EXIF chunk 既可能直接是 TIFF 头（II / MM），也可能带 6 字节 Exif\0\0 前缀
        const avail = Math.min(chunkSize, bytes.length - dataStart)
        if (avail >= 8) {
          const tiffStart = hasExifHeader(bytes, dataStart) ? dataStart + 6 : dataStart
          const tiffLen = avail - (tiffStart - dataStart)
          const d = parseTiffExifDate(bytes, tiffStart, tiffLen)
          if (d) return d
        }
      }
      // RIFF chunk 按偶数字节对齐
      const padded = chunkSize + (chunkSize & 1)
      if (padded < 0 || dataStart + padded <= pos) break
      pos = dataStart + padded
    }
    return null
  }

  // 3. 裸 Exif\0\0 或裸 TIFF 块（便于单元测试或直接传入元数据段）
  if (hasExifHeader(bytes, 0)) return parseTiffExifDate(bytes, 6)
  if ((bytes[0] === 0x49 && bytes[1] === 0x49) || (bytes[0] === 0x4d && bytes[1] === 0x4d)) {
    return parseTiffExifDate(bytes, 0)
  }

  return null
}

/** 从照片 Blob 异步提取 EXIF 拍摄时间（按需切片读取，避免把整张大图读进内存） */
export async function extractExifDate(blob: Blob): Promise<Date | null> {
  if (!blob || blob.size < 12) return null
  try {
    const headSize = Math.min(blob.size, 256 * 1024)
    const headBuf = await blob.slice(0, headSize).arrayBuffer()
    const headBytes = new Uint8Array(headBuf)
    const firstTry = parseExifDate(headBytes)
    if (firstTry) return firstTry

    // WebP 的 EXIF chunk 常常排在图像编码数据之后（超过 256KB），对合理体积的 WebP 继续按 RIFF chunk 扫描
    const isWebP =
      headBytes.length >= 12 &&
      headBytes[0] === 0x52 &&
      headBytes[1] === 0x49 &&
      headBytes[2] === 0x46 &&
      headBytes[3] === 0x46 &&
      headBytes[8] === 0x57 &&
      headBytes[9] === 0x45 &&
      headBytes[10] === 0x42 &&
      headBytes[11] === 0x50
    if (isWebP && blob.size > headSize && blob.size <= 20 * 1024 * 1024) {
      let pos = 12
      while (pos + 8 <= blob.size) {
        const hdr = new Uint8Array(await blob.slice(pos, pos + 8).arrayBuffer())
        if (hdr.length < 8) break
        const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength)
        const chunkSize = view.getUint32(4, true)
        const dataStart = pos + 8
        if (hdr[0] === 0x45 && hdr[1] === 0x58 && hdr[2] === 0x49 && hdr[3] === 0x46) {
          const end = Math.min(blob.size, dataStart + Math.min(chunkSize, 256 * 1024))
          const exifBytes = new Uint8Array(await blob.slice(dataStart, end).arrayBuffer())
          const tiffStart = hasExifHeader(exifBytes, 0) ? 6 : 0
          return parseTiffExifDate(exifBytes, tiffStart)
        }
        const padded = chunkSize + (chunkSize & 1)
        if (padded < 0 || dataStart + padded <= pos) break
        pos = dataStart + padded
      }
    }
  } catch {
    /* 切片读取异常时静默降级 */
  }
  return null
}

/**
 * 综合 EXIF DateTimeOriginal、File.lastModified（距今超过 2 分钟才采信）与手账页日期 pageDate，
 * 计算写评语应当使用的时间与是否具备精确小时。
 */
export async function resolvePhotoTime(
  blob: Blob,
  pageDate?: string,
  now: Date = new Date(),
): Promise<PhotoTimeInfo> {
  const exifDate = await extractExifDate(blob)
  const pageNoon = pageDate ? parsePageNoon(pageDate) : null
  const todayKey = toDateKey(now)
  const isBackdated = !!pageNoon && pageDate!.trim() !== todayKey

  // File.lastModified 仅在早于当前时间 2 分钟以上且处于合理年份范围内时视作真实历史文件时间
  let fileDate: Date | null = null
  const lastMod = (blob as Partial<File>).lastModified
  if (typeof lastMod === 'number' && Number.isFinite(lastMod)) {
    const ageMs = now.getTime() - lastMod
    if (ageMs > 2 * 60 * 1000 && lastMod >= 631152000_000 && ageMs < 40 * 365 * 86400_000) {
      fileDate = new Date(lastMod)
    }
  }

  // 未指定手账日期：直接按 EXIF -> File.lastModified -> 当前时间返回
  if (!pageNoon) {
    if (exifDate) return { date: exifDate, hasExactHour: true, source: 'exif', exifDate }
    if (fileDate) return { date: fileDate, hasExactHour: true, source: 'file', exifDate: null }
    return { date: now, hasExactHour: true, source: 'now', exifDate: null }
  }

  const targetKey = toDateKey(pageNoon)

  // 1. 有 EXIF 拍摄时间
  if (exifDate) {
    if (toDateKey(exifDate) === targetKey) {
      return { date: exifDate, hasExactHour: true, source: 'exif', exifDate }
    }
    if (isBackdated) {
      // 补记过去某一天的手账，而照片并非那一天拍的（例如周日 23:30 现拍一张图贴到周三手账页）：
      // 严格锁定为周三且标记无精确小时，绝不冒出「慢悠悠的周日」或「深夜加餐」
      return { date: pageNoon, hasExactHour: false, source: 'page', exifDate }
    }
    // 在今天的手账页贴入以前某天拍的旧照片：日期星期对齐今天，但保留照片真实的早午晚餐时刻
    return { date: combinePageDateAndTime(pageNoon, exifDate), hasExactHour: true, source: 'exif', exifDate }
  }

  // 2. 无 EXIF，回退检查 File.lastModified（大于 2 分钟）
  if (fileDate) {
    if (toDateKey(fileDate) === targetKey) {
      return { date: fileDate, hasExactHour: true, source: 'file', exifDate: null }
    }
    if (isBackdated) {
      return { date: pageNoon, hasExactHour: false, source: 'page', exifDate: null }
    }
    return { date: combinePageDateAndTime(pageNoon, fileDate), hasExactHour: true, source: 'file', exifDate: null }
  }

  // 3. 现拍照片或刚导出的无元数据图片（<= 2 分钟）
  if (isBackdated) {
    return { date: pageNoon, hasExactHour: false, source: 'page', exifDate: null }
  }
  return { date: now, hasExactHour: true, source: 'now', exifDate: null }
}
