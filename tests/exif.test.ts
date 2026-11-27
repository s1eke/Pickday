import { describe, expect, it } from 'vitest'
import {
  extractExifDate,
  parseExifDate,
  parseExifDateString,
  parseTiffExifDate,
  resolvePhotoTime,
} from '../src/lib/exif'

/** Build a minimal TIFF payload containing IFD0 -> ExifIFD -> DateTimeOriginal (or custom tag) */
function makeTiffExif(
  dateStr: string,
  opts: { littleEndian?: boolean; tag?: number; inExifIfd?: boolean } = {},
): Uint8Array<ArrayBuffer> {
  const le = opts.littleEndian ?? true
  const tag = opts.tag ?? 0x9003 // DateTimeOriginal
  const inExifIfd = opts.inExifIfd ?? true
  const ascii = new TextEncoder().encode(`${dateStr}\0`)

  if (!inExifIfd) {
    // 8-byte TIFF header + 2-byte count + 12-byte IFD0 entry + 4-byte nextIFD + ASCII string
    const strOffset = 8 + 2 + 12 + 4
    const buf = new Uint8Array(strOffset + ascii.length)
    const v = new DataView(buf.buffer)
    buf[0] = le ? 0x49 : 0x4d
    buf[1] = le ? 0x49 : 0x4d
    v.setUint16(2, 0x002a, le)
    v.setUint32(4, 8, le)

    // IFD0 at 8
    v.setUint16(8, 1, le)
    v.setUint16(10, tag, le)
    v.setUint16(12, 2, le) // ASCII
    v.setUint32(14, ascii.length, le)
    v.setUint32(18, strOffset, le)
    v.setUint32(22, 0, le)
    buf.set(ascii, strOffset)
    return buf
  }

  // Layout:
  // 0..7:   TIFF header (ifd0 = 8)
  // 8..25:  IFD0 (1 entry: ExifIFD pointer at 26)
  // 26..43: ExifIFD (1 entry: tag pointing to 44)
  // 44..:   ASCII timestamp
  const exifIfdOffset = 26
  const strOffset = 44
  const buf = new Uint8Array(strOffset + ascii.length)
  const v = new DataView(buf.buffer)

  buf[0] = le ? 0x49 : 0x4d
  buf[1] = le ? 0x49 : 0x4d
  v.setUint16(2, 0x002a, le)
  v.setUint32(4, 8, le)

  // IFD0: 1 entry (0x8769 ExifIFD)
  v.setUint16(8, 1, le)
  v.setUint16(10, 0x8769, le)
  v.setUint16(12, 4, le) // LONG
  v.setUint32(14, 1, le)
  v.setUint32(18, exifIfdOffset, le)
  v.setUint32(22, 0, le)

  // ExifIFD: 1 entry (DateTimeOriginal / DateTimeDigitized)
  v.setUint16(exifIfdOffset, 1, le)
  v.setUint16(exifIfdOffset + 2, tag, le)
  v.setUint16(exifIfdOffset + 4, 2, le) // ASCII
  v.setUint32(exifIfdOffset + 6, ascii.length, le)
  v.setUint32(exifIfdOffset + 10, strOffset, le)
  v.setUint32(exifIfdOffset + 14, 0, le)

  buf.set(ascii, strOffset)
  return buf
}

/** Wrap a TIFF payload in a minimal valid JPEG with APP0 + APP1 Exif + EOI */
function makeJpegWithExif(
  dateStr: string,
  opts: { littleEndian?: boolean; tag?: number; inExifIfd?: boolean } = {},
): Uint8Array<ArrayBuffer> {
  const tiff = makeTiffExif(dateStr, opts)
  const exifPrefix = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]) // "Exif\0\0"
  const app0 = new Uint8Array([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]) // minimal APP0 before APP1
  const app1Len = 2 + exifPrefix.length + tiff.length

  const jpeg = new Uint8Array(2 + app0.length + 2 + app1Len + 2)
  let p = 0
  jpeg[p++] = 0xff
  jpeg[p++] = 0xd8 // SOI
  jpeg.set(app0, p)
  p += app0.length
  jpeg[p++] = 0xff
  jpeg[p++] = 0xe1 // APP1
  jpeg[p++] = (app1Len >> 8) & 0xff
  jpeg[p++] = app1Len & 0xff
  jpeg.set(exifPrefix, p)
  p += exifPrefix.length
  jpeg.set(tiff, p)
  p += tiff.length
  jpeg[p++] = 0xff
  jpeg[p++] = 0xd9 // EOI
  return jpeg
}

/** Wrap a TIFF payload in a minimal valid RIFF WEBP with an EXIF chunk */
function makeWebpWithExif(dateStr: string, littleEndian = true): Uint8Array<ArrayBuffer> {
  const tiff = makeTiffExif(dateStr, { littleEndian })
  const pad = tiff.length & 1
  const totalPayload = 4 + 8 + tiff.length + pad
  const webp = new Uint8Array(8 + totalPayload)
  const v = new DataView(webp.buffer)

  webp.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  v.setUint32(4, totalPayload, true)
  webp.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  webp.set([0x45, 0x58, 0x49, 0x46], 12) // EXIF
  v.setUint32(16, tiff.length, true)
  webp.set(tiff, 20)
  return webp
}

describe('EXIF parsing', () => {
  it('parses valid EXIF date strings and rejects invalid calendar dates', () => {
    const d1 = parseExifDateString('2026:05:18 08:42:15\0')
    expect(d1).not.toBeNull()
    expect(d1!.getFullYear()).toBe(2026)
    expect(d1!.getMonth()).toBe(4)
    expect(d1!.getDate()).toBe(18)
    expect(d1!.getHours()).toBe(8)
    expect(d1!.getMinutes()).toBe(42)
    expect(d1!.getSeconds()).toBe(15)

    const d2 = parseExifDateString('2024-02-29 23:59:59')
    expect(d2?.getDate()).toBe(29)

    expect(parseExifDateString('2025:02:29 12:00:00')).toBeNull() // non-leap year
    expect(parseExifDateString('1985:01:01 00:00:00')).toBeNull() // before 1990
    expect(parseExifDateString('2026:05:18 25:00:00')).toBeNull() // invalid hour
    expect(parseExifDateString('not-a-date')).toBeNull()
  })

  it('extracts DateTimeOriginal from minimal crafted JPEG (both II little-endian and MM big-endian)', async () => {
    const jpegLE = makeJpegWithExif('2026:04:12 15:20:35', { littleEndian: true })
    const parsedLE = parseExifDate(jpegLE)
    expect(parsedLE).not.toBeNull()
    expect(parsedLE!.getFullYear()).toBe(2026)
    expect(parsedLE!.getMonth()).toBe(3)
    expect(parsedLE!.getDate()).toBe(12)
    expect(parsedLE!.getHours()).toBe(15)
    expect(parsedLE!.getMinutes()).toBe(20)
    expect(parsedLE!.getSeconds()).toBe(35)

    const jpegBE = makeJpegWithExif('2025:11:03 07:05:09', { littleEndian: false })
    const extractedBE = await extractExifDate(new Blob([jpegBE], { type: 'image/jpeg' }))
    expect(extractedBE).not.toBeNull()
    expect(extractedBE!.getFullYear()).toBe(2025)
    expect(extractedBE!.getMonth()).toBe(10)
    expect(extractedBE!.getDate()).toBe(3)
    expect(extractedBE!.getHours()).toBe(7)
    expect(extractedBE!.getMinutes()).toBe(5)
  })

  it('supports fallback IFD0 DateTime, bare TIFF blocks, WebP EXIF chunks, and rejects junk bytes', () => {
    const ifd0Jpeg = makeJpegWithExif('2026:01:20 19:10:00', { tag: 0x0132, inExifIfd: false })
    expect(parseExifDate(ifd0Jpeg)?.getHours()).toBe(19)

    const bareTiff = makeTiffExif('2026:07:04 11:12:13')
    expect(parseTiffExifDate(bareTiff, 0)?.getMonth()).toBe(6)
    expect(parseExifDate(bareTiff)?.getDate()).toBe(4)

    const webp = makeWebpWithExif('2026:08:15 20:30:40')
    const webpDate = parseExifDate(webp)
    expect(webpDate?.getFullYear()).toBe(2026)
    expect(webpDate?.getMonth()).toBe(7)
    expect(webpDate?.getHours()).toBe(20)

    expect(parseExifDate(new Uint8Array(0))).toBeNull()
    expect(parseExifDate(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull()
    expect(parseExifDate(new Uint8Array(64).fill(0xab))).toBeNull()
  })
})

describe('resolvePhotoTime date alignment', () => {
  it('uses exact EXIF time when photo was taken on the same day as today page', async () => {
    const now = new Date(2026, 4, 10, 18, 0, 0) // 2026-05-10
    const jpeg = makeJpegWithExif('2026:05:10 08:15:00')
    const info = await resolvePhotoTime(new Blob([jpeg]), '2026-05-10', now)

    expect(info.source).toBe('exif')
    expect(info.hasExactHour).toBe(true)
    expect(info.date.getFullYear()).toBe(2026)
    expect(info.date.getMonth()).toBe(4)
    expect(info.date.getDate()).toBe(10)
    expect(info.date.getHours()).toBe(8)
    expect(info.exifDate?.getHours()).toBe(8)
  })

  it('aligns an older photo pasted on today page to today while keeping its photo hour', async () => {
    const now = new Date(2026, 4, 10, 21, 0, 0) // 2026-05-10
    const oldJpeg = makeJpegWithExif('2026:05:02 09:30:12')
    const info = await resolvePhotoTime(new Blob([oldJpeg]), '2026-05-10', now)

    expect(info.source).toBe('exif')
    expect(info.hasExactHour).toBe(true)
    expect(info.date.getFullYear()).toBe(2026)
    expect(info.date.getMonth()).toBe(4)
    expect(info.date.getDate()).toBe(10) // aligned to today page
    expect(info.date.getHours()).toBe(9) // preserves photo shooting hour
    expect(info.date.getMinutes()).toBe(30)
    expect(info.exifDate?.getDate()).toBe(2)
  })

  it('preserves exact EXIF time when backfilling a past page with a photo from that exact day', async () => {
    const now = new Date(2026, 4, 10, 23, 30, 0) // Sunday 2026-05-10
    const pastJpeg = makeJpegWithExif('2026:05:06 12:45:00') // Wednesday 2026-05-06
    const info = await resolvePhotoTime(new Blob([pastJpeg]), '2026-05-06', now)

    expect(info.source).toBe('exif')
    expect(info.hasExactHour).toBe(true)
    expect(info.date.getDate()).toBe(6)
    expect(info.date.getHours()).toBe(12)
    expect(info.date.getMinutes()).toBe(45)
  })

  it('locks date to page noon and disables hasExactHour when backfilling past page with a different-day photo', async () => {
    const now = new Date(2026, 4, 10, 23, 30, 0) // Sunday late night
    const sundayJpeg = makeJpegWithExif('2026:05:10 23:25:00')
    const info = await resolvePhotoTime(new Blob([sundayJpeg]), '2026-05-06', now)

    expect(info.source).toBe('page')
    expect(info.hasExactHour).toBe(false)
    expect(info.date.getFullYear()).toBe(2026)
    expect(info.date.getMonth()).toBe(4)
    expect(info.date.getDate()).toBe(6)
    expect(info.date.getHours()).toBe(12)
    expect(info.exifDate?.getDate()).toBe(10)
  })

  it('handles missing EXIF for today vs backfill past page and File.lastModified age threshold', async () => {
    const now = new Date(2026, 4, 10, 15, 0, 0)
    const plainBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])])

    // Today page without EXIF -> falls back to now with exact hour
    const todayInfo = await resolvePhotoTime(plainBlob, '2026-05-10', now)
    expect(todayInfo.source).toBe('now')
    expect(todayInfo.hasExactHour).toBe(true)
    expect(todayInfo.date.getTime()).toBe(now.getTime())
    expect(todayInfo.exifDate).toBeNull()

    // Backfill past page without EXIF -> locks to page noon, hasExactHour: false
    const backfillInfo = await resolvePhotoTime(plainBlob, '2026-05-06', now)
    expect(backfillInfo.source).toBe('page')
    expect(backfillInfo.hasExactHour).toBe(false)
    expect(backfillInfo.date.getDate()).toBe(6)
    expect(backfillInfo.date.getHours()).toBe(12)
    expect(backfillInfo.exifDate).toBeNull()

    // File with historical lastModified (> 2 min old) matching past page -> trusts file time
    const pastTs = new Date(2026, 4, 6, 10, 20, 0).getTime()
    const historicalFile = new File([plainBlob], 'past.jpg', { lastModified: pastTs })
    const fileInfo = await resolvePhotoTime(historicalFile, '2026-05-06', now)
    expect(fileInfo.source).toBe('file')
    expect(fileInfo.hasExactHour).toBe(true)
    expect(fileInfo.date.getHours()).toBe(10)

    // Fresh File (lastModified within 2 min of now) -> ignored as non-historical
    const freshFile = new File([plainBlob], 'fresh.jpg', { lastModified: now.getTime() - 30_000 })
    const freshBackfill = await resolvePhotoTime(freshFile, '2026-05-06', now)
    expect(freshBackfill.source).toBe('page')
    expect(freshBackfill.hasExactHour).toBe(false)
  })
})
