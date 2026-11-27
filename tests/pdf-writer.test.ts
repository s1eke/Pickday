import { describe, expect, it } from 'vitest'
import { A5_HEIGHT_PT, A5_WIDTH_PT, buildJpegPdf } from '../src/lib/pdf-writer'

/** Build a synthetic minimal JPEG byte stream with SOI, SOF0 (given component count), and EOI */
function makeFakeJpeg(width: number, height: number, components: 1 | 3 | 4 = 3): Uint8Array {
  // SOI (2) + SOF0 marker (2) + length=11 (2) + precision=8 (1) + H (2) + W (2) + Nf (1) + 1 dummy comp (3) + EOI (2)
  const segLen = 8 + components * 3
  const buf = new Uint8Array(2 + 2 + segLen + 2)
  let p = 0
  buf[p++] = 0xff
  buf[p++] = 0xd8 // SOI
  buf[p++] = 0xff
  buf[p++] = 0xc0 // SOF0
  buf[p++] = (segLen >> 8) & 0xff
  buf[p++] = segLen & 0xff
  buf[p++] = 8 // 8-bit precision
  buf[p++] = (height >> 8) & 0xff
  buf[p++] = height & 0xff
  buf[p++] = (width >> 8) & 0xff
  buf[p++] = width & 0xff
  buf[p++] = components
  for (let i = 0; i < components; i++) {
    buf[p++] = i + 1
    buf[p++] = 0x11
    buf[p++] = 0
  }
  buf[p++] = 0xff
  buf[p++] = 0xd9 // EOI
  return buf
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i])
  return out
}

describe('pdf-writer (buildJpegPdf)', () => {
  it('throws when given zero pages', () => {
    expect(() => buildJpegPdf([])).toThrow(/至少需要 1 页/)
  })

  it('produces valid PDF 1.4 header, /DCTDecode XObjects, exact 20-byte xref offsets, startxref, and %%EOF', async () => {
    const pages = [
      { jpegBytes: makeFakeJpeg(1080, 1800, 3), width: 1080, height: 1800 },
      { jpegBytes: makeFakeJpeg(720, 1200, 1), width: 720, height: 1200 },
      { jpegBytes: makeFakeJpeg(600, 900, 4), width: 600, height: 900 },
    ]

    const blob = buildJpegPdf(pages)
    expect(blob.type).toBe('application/pdf')

    const bytes = new Uint8Array(await blob.arrayBuffer())
    const text = bytesToLatin1(bytes)

    // Header + binary comment line
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(Array.from(bytes.slice(9, 15))).toEqual([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])

    // Page tree & ColorSpace / DCTDecode metadata
    expect(text).toContain('/Type /Catalog /Pages 2 0 R')
    expect(text).toContain('/Kids [ 5 0 R 8 0 R 11 0 R ] /Count 3')
    expect(text).toContain(`/MediaBox [0 0 ${A5_WIDTH_PT} ${A5_HEIGHT_PT}]`)
    expect(text).toContain('/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode')
    expect(text).toContain('/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode')
    expect(text).toContain('/ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /DCTDecode /Decode [1 0 1 0 1 0 1 0]')

    // Trailer, startxref, and %%EOF
    const trailerMatch = text.match(/trailer\n<< \/Size (\d+) \/Root 1 0 R >>\nstartxref\n(\d+)\n%%EOF\n$/)
    expect(trailerMatch).not.toBeNull()
    const totalEntries = Number(trailerMatch![1])
    const xrefOffset = Number(trailerMatch![2])
    expect(totalEntries).toBe(1 + 2 + pages.length * 3) // 12 entries (0..11)

    // Verify startxref points directly to "xref\n0 <N>\n"
    const xrefStartStr = text.slice(xrefOffset)
    const xrefHeader = `xref\n0 ${totalEntries}\n`
    expect(xrefStartStr.startsWith(xrefHeader)).toBe(true)

    // Verify every single xref row is strictly 20 bytes and points to exact "<id> 0 obj\n" byte offset
    const entriesBlockStart = xrefOffset + xrefHeader.length
    for (let id = 0; id < totalEntries; id++) {
      const rowStart = entriesBlockStart + id * 20
      const rowBytes = bytes.slice(rowStart, rowStart + 20)
      expect(rowBytes.byteLength).toBe(20)
      const row = bytesToLatin1(rowBytes)
      if (id === 0) {
        expect(row).toBe('0000000000 65535 f \n')
      } else {
        expect(row).toMatch(/^\d{10} 00000 n \n$/)
        const objOffset = Number(row.slice(0, 10))
        const objPrefix = bytesToLatin1(bytes.slice(objOffset, objOffset + 16))
        expect(objPrefix.startsWith(`${id} 0 obj\n`)).toBe(true)
      }
    }
  })

  it('respects custom page dimensions and margins', async () => {
    const jpeg = makeFakeJpeg(400, 400, 3)
    const blob = buildJpegPdf([{ jpegBytes: jpeg, width: 400, height: 400 }], {
      pageWidthPt: 300,
      pageHeightPt: 500,
      marginPt: 30,
    })
    const text = bytesToLatin1(new Uint8Array(await blob.arrayBuffer()))
    expect(text).toContain('/MediaBox [0 0 300 500]')
    expect(text).toContain('/Count 1')
    // Available area = 240 x 440 -> square image drawn at 240x240 centered at x=30, y=130
    expect(text).toContain('240 0 0 240 30 130 cm')
  })
})
