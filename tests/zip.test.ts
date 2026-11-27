import { describe, expect, it } from 'vitest'
import {
  buildZip,
  buildZipBlob,
  crc32,
  isZipBlob,
  isZipBytes,
  parseZip,
  readZip,
} from '../src/lib/zip'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8')

/** Craft a minimal valid ZIP containing one DEFLATE (method 8) entry using Web CompressionStream */
async function buildDeflateZip(name: string, payload: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw')
  const writer = cs.writable.getWriter()
  await writer.write(new Uint8Array(payload))
  await writer.close()
  const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer())

  const nameBytes = textEncoder.encode(name)
  const checksum = crc32(payload)

  const localHeader = new Uint8Array(30 + nameBytes.length)
  const lv = new DataView(localHeader.buffer)
  lv.setUint32(0, 0x04034b50, true)
  lv.setUint16(4, 20, true)
  lv.setUint16(6, 0x0800, true)
  lv.setUint16(8, 8, true) // DEFLATE
  lv.setUint32(14, checksum, true)
  lv.setUint32(18, compressed.length, true)
  lv.setUint32(22, payload.length, true)
  lv.setUint16(26, nameBytes.length, true)
  localHeader.set(nameBytes, 30)

  const centralOffset = localHeader.length + compressed.length
  const centralHeader = new Uint8Array(46 + nameBytes.length)
  const cv = new DataView(centralHeader.buffer)
  cv.setUint32(0, 0x02014b50, true)
  cv.setUint16(4, 20, true)
  cv.setUint16(6, 20, true)
  cv.setUint16(8, 0x0800, true)
  cv.setUint16(10, 8, true) // DEFLATE
  cv.setUint32(16, checksum, true)
  cv.setUint32(20, compressed.length, true)
  cv.setUint32(24, payload.length, true)
  cv.setUint16(28, nameBytes.length, true)
  cv.setUint32(42, 0, true)
  centralHeader.set(nameBytes, 46)

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, 1, true)
  ev.setUint16(10, 1, true)
  ev.setUint32(12, centralHeader.length, true)
  ev.setUint32(16, centralOffset, true)

  const out = new Uint8Array(centralOffset + centralHeader.length + eocd.length)
  out.set(localHeader, 0)
  out.set(compressed, localHeader.length)
  out.set(centralHeader, centralOffset)
  out.set(eocd, centralOffset + centralHeader.length)
  return out
}

describe('zip utilities', () => {
  it('computes standard IEEE CRC32 checksums', () => {
    expect(crc32(new Uint8Array(0))).toBe(0x00000000)
    expect(crc32(textEncoder.encode('123456789'))).toBe(0xcbf43926)
  })

  it('round-trips buildZipBlob and readZip with text, empty, and nested entries', async () => {
    const manifest = JSON.stringify({ version: 2, app: '拾光', count: 3 })
    const blob = buildZipBlob([
      { name: 'manifest.json', data: manifest, modTime: new Date(2026, 4, 1, 12, 30, 0) },
      { name: 'empty.txt', data: '' },
      { name: '/leading/slash\\nested\\note.txt', data: 'hello pickday' },
      { name: '', data: 'ignored-empty-name' },
    ])

    expect(blob.type).toBe('application/zip')
    expect(await isZipBlob(blob)).toBe(true)

    const entries = await readZip(blob)
    expect(entries.size).toBe(3)
    expect(textDecoder.decode(entries.get('manifest.json'))).toBe(manifest)
    expect(entries.get('empty.txt')?.byteLength).toBe(0)
    expect(textDecoder.decode(entries.get('leading/slash/nested/note.txt'))).toBe('hello pickday')
  })

  it('detects ZIP vs non-ZIP blobs and byte slices accurately', async () => {
    const zipBlob = buildZipBlob([{ name: 'a.txt', data: 'ok' }])
    expect(await isZipBlob(zipBlob)).toBe(true)
    expect(isZipBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(true)

    expect(await isZipBlob(new Blob([]))).toBe(false)
    expect(await isZipBlob(new Blob(['PK']))).toBe(false) // < 4 bytes
    expect(await isZipBlob(new Blob(['{"journal":true}']))).toBe(false)
    expect(isZipBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false)
  })

  it('preserves UTF-8 Chinese filenames and emoji paths', async () => {
    const cnPath1 = '手账备份/2026年5月/猫猫贴纸_煤球.txt'
    const cnPath2 = '评语记录/拾光✨日记.json'
    const blob = buildZipBlob([
      { name: cnPath1, data: '今天吸猫很开心' },
      { name: cnPath2, data: '{"mood":"loved"}' },
    ])

    const files = await readZip(blob)
    expect([...files.keys()]).toEqual([cnPath1, cnPath2])
    expect(textDecoder.decode(files.get(cnPath1))).toBe('今天吸猫很开心')
    expect(textDecoder.decode(files.get(cnPath2))).toBe('{"mood":"loved"}')
  })

  it('preserves exact binary data integrity across all byte values and large buffers', async () => {
    const allBytes = new Uint8Array(256)
    for (let i = 0; i < 256; i++) allBytes[i] = i

    const bigPayload = new Uint8Array(65_537)
    let state = 0x12345678
    for (let i = 0; i < bigPayload.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      bigPayload[i] = state & 0xff
    }

    // Pass a sub-slice with non-zero byteOffset to verify owned-buffer handling
    const sliceSource = new Uint8Array(300)
    sliceSource.set(allBytes, 17)
    const subSlice = sliceSource.subarray(17, 17 + 256)

    const bytes = buildZip([
      { name: 'all-bytes.bin', data: subSlice },
      { name: 'blobs/photo.webp', data: bigPayload },
    ])

    const syncMap = parseZip(bytes)
    expect(syncMap.get('all-bytes.bin')).toEqual(allBytes)
    expect(syncMap.get('blobs/photo.webp')).toEqual(bigPayload)

    const asyncMap = await readZip(bytes.buffer)
    expect(asyncMap.get('all-bytes.bin')).toEqual(allBytes)
    expect(asyncMap.get('blobs/photo.webp')).toEqual(bigPayload)
  })

  it('reads DEFLATE-compressed archives via readZip and rejects them in sync parseZip', async () => {
    const text = '拾光手账压缩测试数据 —— '.repeat(200)
    const payload = textEncoder.encode(text)
    const deflateZip = await buildDeflateZip('日记/deflate.txt', payload)

    expect(() => parseZip(deflateZip)).toThrow(/不支持压缩方法/)
    const entries = await readZip(deflateZip)
    expect(textDecoder.decode(entries.get('日记/deflate.txt'))).toBe(text)
  })

  it('handles empty archives and throws clear errors on corrupt or truncated inputs', async () => {
    const emptyBlob = buildZipBlob([])
    expect(await isZipBlob(emptyBlob)).toBe(true)
    const emptyMap = await readZip(emptyBlob)
    expect(emptyMap.size).toBe(0)

    // Completely empty / non-ZIP data
    await expect(readZip(new Uint8Array(0))).rejects.toThrow(/不是有效的 ZIP/)
    await expect(readZip(textEncoder.encode('not a zip archive at all'))).rejects.toThrow(/不是有效的 ZIP/)

    // Truncated archive (missing EOCD)
    const valid = buildZip([{ name: 'a.txt', data: 'hello world' }])
    await expect(readZip(valid.subarray(0, valid.length - 10))).rejects.toThrow(/目录结构不完整/)

    // Flipped byte inside payload triggers CRC mismatch
    const badCrc = valid.slice()
    const payloadOffset = 30 + 'a.txt'.length
    badCrc[payloadOffset] ^= 0xff
    expect(() => parseZip(badCrc)).toThrow(/校验失败/)
    await expect(readZip(badCrc)).rejects.toThrow(/校验失败/)

    // Corrupted central directory offset beyond EOCD
    const badCd = valid.slice()
    const eocdStart = badCd.length - 22
    new DataView(badCd.buffer).setUint32(eocdStart + 16, 0x00ffffff, true)
    await expect(readZip(badCd)).rejects.toThrow(/中央目录越界/)
  })
})
