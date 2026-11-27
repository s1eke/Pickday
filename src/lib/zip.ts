// 零依赖浏览器/Node 通用 ZIP v2 打包与解包器（STORE 无压缩 + 标准 IEEE CRC32 + UTF-8 文件名）
// 读路径同时兼容外部工具压缩的 DEFLATE（方法 8，浏览器/Node 原生 DecompressionStream('deflate-raw')）

const SIG_LOCAL_HEADER = 0x04034b50
const SIG_CENTRAL_HEADER = 0x02014b50
const SIG_EOCD = 0x06054b50
const FLAG_UTF8 = 0x0800
const METHOD_STORE = 0
const METHOD_DEFLATE = 8
const ZIP_VERSION = 20

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8')

// 标准 IEEE 802.3 CRC32 查找表（多项式 0xedb88320）
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export interface ZipEntryInput {
  name: string
  data: Uint8Array | string
  modTime?: Date | number
}

function toDosDateTime(input?: Date | number): { dosTime: number; dosDate: number } {
  const d = input instanceof Date ? input : typeof input === 'number' ? new Date(input) : new Date()
  const year = Math.min(2107, Math.max(1980, d.getFullYear()))
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hours = d.getHours()
  const minutes = d.getMinutes()
  const seconds = d.getSeconds()
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | ((seconds >> 1) & 0x1f)
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f)
  return { dosTime, dosDate }
}

function normalizeEntryName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\/+/, '')
}

function toOwnedBytes(data: Uint8Array | string): Uint8Array<ArrayBuffer> {
  if (typeof data === 'string') {
    const encoded = textEncoder.encode(data)
    const out = new Uint8Array(new ArrayBuffer(encoded.byteLength))
    out.set(encoded)
    return out
  }
  if (data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
    return data as Uint8Array<ArrayBuffer>
  }
  const out = new Uint8Array(new ArrayBuffer(data.byteLength))
  out.set(data)
  return out
}

function buildZipParts(entries: ZipEntryInput[]): { parts: Uint8Array<ArrayBuffer>[]; totalLength: number } {
  const parts: Uint8Array<ArrayBuffer>[] = []
  const centralRecords: Uint8Array<ArrayBuffer>[] = []
  let offset = 0

  for (const entry of entries) {
    const cleanName = normalizeEntryName(entry.name)
    if (!cleanName) continue
    const nameBytes = toOwnedBytes(cleanName)
    const dataBytes = toOwnedBytes(entry.data)
    const checksum = crc32(dataBytes)
    const size = dataBytes.byteLength
    const { dosTime, dosDate } = toDosDateTime(entry.modTime)

    // Local File Header (30 + filename bytes)
    const localHeader = new Uint8Array(new ArrayBuffer(30 + nameBytes.byteLength))
    const lv = new DataView(localHeader.buffer)
    lv.setUint32(0, SIG_LOCAL_HEADER, true)
    lv.setUint16(4, ZIP_VERSION, true)
    lv.setUint16(6, FLAG_UTF8, true)
    lv.setUint16(8, METHOD_STORE, true)
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, checksum, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, nameBytes.byteLength, true)
    lv.setUint16(28, 0, true)
    localHeader.set(nameBytes, 30)

    parts.push(localHeader)
    if (size > 0) parts.push(dataBytes)

    // Central Directory Header (46 + filename bytes)
    const centralHeader = new Uint8Array(new ArrayBuffer(46 + nameBytes.byteLength))
    const cv = new DataView(centralHeader.buffer)
    cv.setUint32(0, SIG_CENTRAL_HEADER, true)
    cv.setUint16(4, ZIP_VERSION, true)
    cv.setUint16(6, ZIP_VERSION, true)
    cv.setUint16(8, FLAG_UTF8, true)
    cv.setUint16(10, METHOD_STORE, true)
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, checksum, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.byteLength, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    centralHeader.set(nameBytes, 46)
    centralRecords.push(centralHeader)

    offset += localHeader.byteLength + size
  }

  const centralOffset = offset
  let centralSize = 0
  for (const rec of centralRecords) {
    parts.push(rec)
    centralSize += rec.byteLength
  }

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(new ArrayBuffer(22))
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, SIG_EOCD, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, centralRecords.length, true)
  ev.setUint16(10, centralRecords.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, centralOffset, true)
  ev.setUint16(20, 0, true)
  parts.push(eocd)

  return { parts, totalLength: centralOffset + centralSize + eocd.byteLength }
}

/** 打包为连续 Uint8Array（适合测试或直接二进制处理） */
export function buildZip(entries: ZipEntryInput[]): Uint8Array<ArrayBuffer> {
  const { parts, totalLength } = buildZipParts(entries)
  const out = new Uint8Array(new ArrayBuffer(totalLength))
  let pos = 0
  for (const part of parts) {
    out.set(part, pos)
    pos += part.byteLength
  }
  return out
}

/** 分片拼接为 Blob，避免大备份额外分配一整块连续大内存 */
export function buildZipBlob(entries: ZipEntryInput[]): Blob {
  const { parts } = buildZipParts(entries)
  return new Blob(parts, { type: 'application/zip' })
}

/** 通过前两字节魔数判断是否为 ZIP（PK） */
export function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b
}

export async function isZipBlob(blob: Blob): Promise<boolean> {
  if (blob.size < 4) return false
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
  return isZipBytes(head)
}

interface ParsedEntryMeta {
  name: string
  method: number
  expectedCrc: number
  compSize: number
  uncompSize: number
  dataStart: number
  dataEnd: number
}

function locateEntries(bytes: Uint8Array): ParsedEntryMeta[] {
  if (bytes.byteLength < 22 || !isZipBytes(bytes)) {
    throw new Error('不是有效的 ZIP 备份文件')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  // 从末尾向前寻找 EOCD（支持最长 65535 字节的注释）
  const minPos = Math.max(0, bytes.byteLength - 22 - 0xffff)
  let eocdPos = -1
  for (let p = bytes.byteLength - 22; p >= minPos; p--) {
    if (view.getUint32(p, true) === SIG_EOCD) {
      const commentLen = view.getUint16(p + 20, true)
      if (p + 22 + commentLen === bytes.byteLength) {
        eocdPos = p
        break
      }
    }
  }
  if (eocdPos < 0) {
    throw new Error('ZIP 目录结构不完整，无法读取备份')
  }

  const totalEntries = view.getUint16(eocdPos + 10, true)
  const cdSize = view.getUint32(eocdPos + 12, true)
  const cdOffset = view.getUint32(eocdPos + 16, true)
  if (cdOffset + cdSize > eocdPos) {
    throw new Error('ZIP 中央目录越界，备份文件可能已损坏')
  }

  const metas: ParsedEntryMeta[] = []
  let pos = cdOffset
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdOffset + cdSize || view.getUint32(pos, true) !== SIG_CENTRAL_HEADER) {
      throw new Error('ZIP 条目头损坏，无法解析备份')
    }
    const method = view.getUint16(pos + 10, true)
    const expectedCrc = view.getUint32(pos + 16, true)
    const compSize = view.getUint32(pos + 20, true)
    const uncompSize = view.getUint32(pos + 24, true)
    const nameLen = view.getUint16(pos + 28, true)
    const extraLen = view.getUint16(pos + 30, true)
    const commentLen = view.getUint16(pos + 32, true)
    const localOffset = view.getUint32(pos + 42, true)

    const nameEnd = pos + 46 + nameLen
    if (nameEnd > bytes.byteLength) {
      throw new Error('ZIP 文件名越界，备份文件可能已损坏')
    }
    const name = textDecoder.decode(bytes.subarray(pos + 46, nameEnd))
    pos = nameEnd + extraLen + commentLen

    // 跳过目录条目
    if (name.endsWith('/')) continue

    if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== SIG_LOCAL_HEADER) {
      throw new Error('ZIP 本地文件头损坏，无法解析备份')
    }
    const localNameLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compSize
    if (dataEnd > bytes.byteLength) {
      throw new Error('ZIP 文件数据截断，备份文件可能已损坏')
    }

    metas.push({ name, method, expectedCrc, compSize, uncompSize, dataStart, dataEnd })
  }
  return metas
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前环境不支持解压 DEFLATE 格式的 ZIP 文件')
  }
  const owned = toOwnedBytes(compressed)
  const ds = new DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  await writer.write(owned)
  await writer.close()
  const outBuf = await new Response(ds.readable).arrayBuffer()
  return new Uint8Array(outBuf)
}

/** 同步解析 STORE（无压缩）ZIP */
export function parseZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const metas = locateEntries(bytes)
  const files = new Map<string, Uint8Array>()
  for (const m of metas) {
    if (m.method !== METHOD_STORE) {
      throw new Error(`同步解包不支持压缩方法 ${m.method}，请改用 readZip`)
    }
    const data = bytes.slice(m.dataStart, m.dataEnd)
    if (crc32(data) !== m.expectedCrc) {
      throw new Error(`备份文件校验失败（${m.name}）`)
    }
    files.set(m.name, data)
  }
  return files
}

/** 异步解析 ZIP（同时支持 STORE 与外部工具生成的 DEFLATE） */
export async function readZip(input: Uint8Array | ArrayBuffer | Blob): Promise<Map<string, Uint8Array>> {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(await input.arrayBuffer())

  const metas = locateEntries(bytes)
  const files = new Map<string, Uint8Array>()
  for (const m of metas) {
    const raw = bytes.subarray(m.dataStart, m.dataEnd)
    let data: Uint8Array
    if (m.method === METHOD_STORE) {
      data = bytes.slice(m.dataStart, m.dataEnd)
    } else if (m.method === METHOD_DEFLATE) {
      data = await inflateRaw(raw)
    } else {
      throw new Error(`不支持的 ZIP 压缩方式（method=${m.method}）`)
    }
    if (data.byteLength !== m.uncompSize || crc32(data) !== m.expectedCrc) {
      throw new Error(`备份文件校验失败（${m.name}）`)
    }
    files.set(m.name, data)
  }
  return files
}
