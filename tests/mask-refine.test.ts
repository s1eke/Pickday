import { describe, expect, it } from 'vitest'
import {
  buildAutoTrimap,
  computeLetterbox,
  computeMaskDims,
  distanceTransform2D,
  evaluateMaskQuality,
  extractCandidateBlobs,
  fillLetterboxPaddingRgba,
  letterboxCropRgba,
  measureMaskBounds,
  planSecondPassCrop,
  refineCutoutGlobal,
  refineMaskLocalROI,
  renderEdtStickerBorder,
  renderStickerBorderLayers,
  rgbaToNchwTensor,
  scaleBoxToPhoto,
  unpadLetterboxMask,
} from '../src/ai/mask-refine'

function assertAllFinite(arr: ArrayLike<number>) {
  for (let i = 0; i < arr.length; i++) {
    expect(Number.isFinite(arr[i])).toBe(true)
  }
}

function computeIoU(pred: Float32Array, gt: Float32Array, thresh = 0.5): number {
  let inter = 0
  let union = 0
  for (let i = 0; i < pred.length; i++) {
    const p = pred[i] >= thresh ? 1 : 0
    const g = gt[i] >= thresh ? 1 : 0
    if (p && g) inter++
    if (p || g) union++
  }
  return union > 0 ? inter / union : 1
}

function computeMAE(a: Float32Array, b: Float32Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

/** Synthesize a coral-red rounded subject over a textured dark teal background */
function makeSyntheticScene(w: number, h: number) {
  const rgba = new Uint8ClampedArray(w * h * 4)
  const gtAlpha = new Float32Array(w * h)
  const cx = w * 0.5
  const cy = h * 0.5
  const rx = w * 0.28
  const ry = h * 0.3

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const p = i * 4
      const texBg = ((x * 7 + y * 11) % 13) - 6
      const bR = Math.max(0, Math.min(255, 22 + texBg))
      const bG = Math.max(0, Math.min(255, 52 + texBg))
      const bB = Math.max(0, Math.min(255, 86 + texBg))

      const texFg = ((x * 5 + y * 3) % 11) - 5
      const fR = Math.max(0, Math.min(255, 228 + texFg))
      const fG = Math.max(0, Math.min(255, 74 + texFg))
      const fB = Math.max(0, Math.min(255, 58 + texFg))

      const ellip = Math.hypot((x - cx) / rx, (y - cy) / ry)
      const approxPxDist = (ellip - 1) * Math.min(rx, ry)

      let a = 0
      if (approxPxDist <= -0.75) a = 1
      else if (approxPxDist >= 0.75) a = 0
      else a = (0.75 - approxPxDist) / 1.5

      gtAlpha[i] = a
      rgba[p] = Math.round(a * fR + (1 - a) * bR)
      rgba[p + 1] = Math.round(a * fG + (1 - a) * bG)
      rgba[p + 2] = Math.round(a * fB + (1 - a) * bB)
      rgba[p + 3] = 255
    }
  }
  return { rgba, gtAlpha, cx, cy, rx, ry }
}

describe('mask-refine geometry, letterbox, bounds, and quality evaluation', () => {
  it('matches independent borders for shared and different morphological radii', () => {
    const alpha = Uint8Array.from({ length: 40 * 40 }, (_, i) => i % 40 < 20 ? 255 : 0)
    const radii = [19, 21.6, 5]
    const layers = renderStickerBorderLayers(alpha, 40, 40, radii)
    layers.forEach((layer, i) => {
      expect(layer).toEqual(renderEdtStickerBorder(alpha, 40, 40, radii[i]))
    })
  })
  it('skips duplicate or negligible second passes but zooms into small subjects', () => {
    expect(planSecondPassCrop(1280, 960, { x: 140, y: 120, w: 1000, h: 720 }, 0.5)).toBeNull()
    expect(planSecondPassCrop(1280, 960, { x: 200, y: 180, w: 870, h: 620 }, 0.42)).toBeNull()
    expect(planSecondPassCrop(1280, 960, { x: 100, y: 200, w: 100, h: 80 }, 0.005))
      .toEqual({ x: 78, y: 178, w: 144, h: 124 })
  })
  it('computes aspect-preserving mask dimensions without upscaling small inputs', () => {
    expect(computeMaskDims(1600, 800, 768)).toEqual({ maskW: 768, maskH: 384 })
    expect(computeMaskDims(600, 1200, 768)).toEqual({ maskW: 384, maskH: 768 })
    expect(computeMaskDims(400, 300, 768)).toEqual({ maskW: 400, maskH: 300 })
  })

  it('computes letterbox geometry, replicates border pixels, and unpads masks cleanly', () => {
    const land = computeLetterbox(1600, 800, 384)
    expect(land.innerW).toBe(384)
    expect(land.innerH).toBe(192)
    expect(land.padX).toBe(0)
    expect(land.padY).toBe(96)

    const port = computeLetterbox(600, 1200, 384)
    expect(port.innerW).toBe(192)
    expect(port.innerH).toBe(384)
    expect(port.padX).toBe(96)
    expect(port.padY).toBe(0)

    // Edge-replicated letterbox fill avoids artificial black padding bars
    const srcW = 40
    const srcH = 20
    const srcRgba = new Uint8ClampedArray(srcW * srcH * 4)
    for (let i = 0; i < srcW * srcH; i++) {
      srcRgba[i * 4] = 120
      srcRgba[i * 4 + 1] = 180
      srcRgba[i * 4 + 2] = 210
      srcRgba[i * 4 + 3] = 255
    }
    const { rgba: boxed, spec } = letterboxCropRgba(srcRgba, srcW, srcH, { x: 0, y: 0, w: srcW, h: srcH }, 32)
    expect(spec.innerW).toBe(32)
    expect(spec.innerH).toBe(16)
    expect(spec.padY).toBe(8)
    // Top padded row (y=0) should match inner edge RGB rather than 0,0,0
    expect(boxed[0]).toBe(120)
    expect(boxed[1]).toBe(180)
    expect(boxed[2]).toBe(210)
    expect(boxed[3]).toBe(255)

    // Direct fillLetterboxPaddingRgba on a pre-drawn portrait canvas
    const portSpec = computeLetterbox(16, 32, 32)
    const buf = new Uint8Array(32 * 32 * 4)
    for (let y = 0; y < 32; y++) {
      for (let x = portSpec.padX; x < portSpec.padX + portSpec.innerW; x++) {
        const p = (y * 32 + x) * 4
        buf[p] = 77
        buf[p + 1] = 88
        buf[p + 2] = 99
        buf[p + 3] = 255
      }
    }
    fillLetterboxPaddingRgba(buf, portSpec)
    expect(buf[0]).toBe(77)
    expect(buf[1]).toBe(88)
    expect(buf[2]).toBe(99)
    expect(buf[3]).toBe(255)

    // Unpad a centered square mask back to landscape aspect ratio
    const sqMask = new Float32Array(32 * 32)
    for (let y = 12; y < 20; y++) {
      for (let x = 10; x < 22; x++) sqMask[y * 32 + x] = 1
    }
    const unpadded = unpadLetterboxMask(sqMask, spec, srcW, srcH)
    expect(unpadded.length).toBe(srcW * srcH)
    expect(unpadded[10 * srcW + 20]).toBeGreaterThan(0.95)
    expect(unpadded[0]).toBe(0)
  })

  it('measures mask bounds and scales bounding box to photo coordinates safely', () => {
    const w = 100
    const h = 80
    const empty = measureMaskBounds(new Float32Array(w * h), w, h)
    expect(empty.hasForeground).toBe(false)
    expect(empty.coverage).toBe(0)
    expect(empty.box).toEqual({ x: 0, y: 0, w, h })

    const mask = new Float32Array(w * h)
    for (let y = 20; y < 50; y++) {
      for (let x = 10; x < 60; x++) mask[y * w + x] = 0.9
    }
    const m = measureMaskBounds(mask, w, h)
    expect(m.hasForeground).toBe(true)
    expect(m.box).toEqual({ x: 10, y: 20, w: 50, h: 30 })
    expect(m.coverage).toBeCloseTo((50 * 30) / (w * h), 4)

    const scaled = scaleBoxToPhoto(m.box, w, h, 1000, 800)
    expect(scaled.x).toBe(90)
    expect(scaled.y).toBe(190)
    expect(scaled.w).toBe(520)
    expect(scaled.h).toBe(320)

    // Edge-clamped box never exceeds photo bounds
    const clamped = scaleBoxToPhoto({ x: 0, y: 0, w, h }, w, h, 500, 400)
    expect(clamped).toEqual({ x: 0, y: 0, w: 500, h: 400 })
  })

  it('evaluates mask quality across valid, empty, too_small, too_large, border_wall, and low_confidence cases', () => {
    expect(evaluateMaskQuality(new Float32Array(0), 0, 0)).toMatchObject({ ok: false, reason: 'empty' })

    const w = 100
    const h = 100

    // Clean centered subject (25% coverage, crisp bimodal separation)
    const good = new Float32Array(w * h)
    for (let y = 25; y < 75; y++) {
      for (let x = 25; x < 75; x++) good[y * w + x] = 0.95
    }
    const qGood = evaluateMaskQuality(good, w, h)
    expect(qGood.ok).toBe(true)
    expect(qGood.coverage).toBeCloseTo(0.25, 2)
    expect(qGood.separation).toBeGreaterThan(0.9)

    // Too small (< 0.8% coverage)
    const tiny = new Float32Array(w * h)
    tiny[50 * w + 50] = 1
    expect(evaluateMaskQuality(tiny, w, h)).toMatchObject({ ok: false, reason: 'too_small' })

    // Too large (> 92% coverage)
    const full = new Float32Array(w * h).fill(0.95)
    expect(evaluateMaskQuality(full, w, h)).toMatchObject({ ok: false, reason: 'too_large' })

    // Border wall (perimeter solid > 74% while total coverage <= 92%)
    const frame = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x < 4 || x >= w - 4 || y < 4 || y >= h - 4) frame[y * w + x] = 0.95
      }
    }
    expect(evaluateMaskQuality(frame, w, h)).toMatchObject({ ok: false, reason: 'border_wall' })

    // Low confidence (fg barely above 0.45 with raised background haze)
    const muddy = new Float32Array(w * h).fill(0.18)
    for (let y = 25; y < 75; y++) {
      for (let x = 25; x < 75; x++) muddy[y * w + x] = 0.48
    }
    expect(evaluateMaskQuality(muddy, w, h)).toMatchObject({ ok: false, reason: 'low_confidence' })
  })
})

describe('mask-refine core refinement, EDT, and local ROI invariants', () => {
  it('converts RGBA to NCHW tensors with custom and default mean/std normalization', () => {
    const rgba = new Uint8ClampedArray([255, 128, 0, 255, 0, 255, 128, 255])
    const tIsnet = rgbaToNchwTensor(rgba, 2, 1, [0.5, 0.5, 0.5], [1, 1, 1])
    expect(tIsnet.length).toBe(6)
    expect(tIsnet[0]).toBeCloseTo(0.5, 4)
    expect(tIsnet[1]).toBeCloseTo(-0.5, 4)
    assertAllFinite(tIsnet)

    const tDefault = rgbaToNchwTensor(new Uint8ClampedArray(16).fill(255), 2, 2)
    expect(tDefault.length).toBe(12)
    expect(tDefault[0]).toBeCloseTo((1 - 0.485) / 0.229, 4)
    assertAllFinite(tDefault)
  })

  it('computes exact 2D Euclidean distance transform matching brute force', () => {
    const w = 29
    const h = 23
    const seeds = new Uint8Array(w * h)
    const coords: [number, number][] = [
      [2, 3],
      [14, 11],
      [26, 20],
      [5, 19],
    ]
    for (const [sx, sy] of coords) seeds[sy * w + sx] = 1

    const edt = distanceTransform2D(seeds, w, h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let best = Infinity
        for (const [sx, sy] of coords) {
          const d2 = (x - sx) * (x - sx) + (y - sy) * (y - sy)
          if (d2 < best) best = d2
        }
        const idx = y * w + x
        expect(edt.distSq[idx]).toBe(best)
        const ni = edt.nearestIdx[idx]
        expect(seeds[ni]).toBe(1)
      }
    }

    const emptyEdt = distanceTransform2D(new Uint8Array(64), 8, 8)
    expect(emptyEdt.nearestIdx[0]).toBe(-1)
    expect(emptyEdt.distSq[0]).toBe(Infinity)
  })

  it('separates haze-bridged clutter, fills tiny pinholes, preserves handle holes, and drops micro-specks', () => {
    const w = 160
    const h = 160
    const raw = new Float32Array(w * h)
    for (let y = 45; y <= 115; y++) {
      for (let x = 45; x <= 115; x++) raw[y * w + x] = 0.96
    }
    // Tiny 3x3 pinhole -> filled
    for (let y = 60; y < 63; y++) {
      for (let x = 60; x < 63; x++) raw[y * w + x] = 0
    }
    // Large 20x20 handle opening -> preserved
    for (let y = 82; y < 102; y++) {
      for (let x = 82; x < 102; x++) raw[y * w + x] = 0
    }
    // Corner clutter bridged by weak 0.22 haze
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) raw[y * w + x] = 0.72
    }
    for (let k = 22; k <= 47; k++) {
      raw[k * w + k] = 0.22
      raw[k * w + (k - 1)] = 0.22
    }
    // Tiny 3x3 speck -> discarded
    for (let y = 145; y < 148; y++) {
      for (let x = 145; x < 148; x++) raw[y * w + x] = 0.85
    }

    const { blobs, filteredMask } = extractCandidateBlobs(raw, w, h)
    expect(blobs.length).toBeGreaterThanOrEqual(2)
    expect(blobs[0].selected).toBe(true)
    expect(blobs[1].selected).toBe(false)
    expect(filteredMask[61 * w + 61]).toBeGreaterThanOrEqual(0.95)
    expect(filteredMask[92 * w + 92]).toBeLessThan(0.1)
    expect(filteredMask[146 * w + 146]).toBe(0)
  })

  it('refines over-segmented global cutout with high IoU, color decontamination, and isotropic EDT sticker border', () => {
    const w = 240
    const h = 280
    const { rgba, gtAlpha, cx, cy, rx, ry } = makeSyntheticScene(w, h)
    const coarse = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry)
        const t = (6 - d) / 7
        coarse[y * w + x] = t <= 0 ? 0 : t >= 1 ? 1 : t
      }
    }
    // Stray speck
    for (let y = 12; y < 15; y++) {
      for (let x = 12; x < 15; x++) coarse[y * w + x] = 0.8
    }

    const maeBefore = computeMAE(coarse, gtAlpha)
    const res = refineCutoutGlobal(rgba, coarse, w, h)
    assertAllFinite(res.alpha)
    expect(res.rgba).toBeDefined()
    assertAllFinite(res.rgba!)

    expect(computeIoU(res.alpha, gtAlpha)).toBeGreaterThan(0.96)
    expect(computeMAE(res.alpha, gtAlpha)).toBeLessThan(maeBefore * 0.35)
    expect(res.alpha[13 * w + 13]).toBe(0)

    // Isotropic & haze-immune EDT white sticker border
    const bw = 200
    const bh = 200
    const alphaU8 = new Uint8Array(bw * bh)
    const objR = 50
    const borderR = 10
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const d = Math.hypot(x - 100, y - 100)
        if (d <= objR) alphaU8[y * bw + x] = 255
        else if (d <= objR + 20) alphaU8[y * bw + x] = 28 // 11% faint haze ignored
      }
    }
    const borderRgba = renderEdtStickerBorder(alphaU8, bw, bh, borderR, true)
    expect(borderRgba[(100 * bw + (100 + objR + borderR - 2)) * 4 + 3]).toBe(255)
    expect(borderRgba[(100 * bw + (100 + objR + borderR + 3)) * 4 + 3]).toBe(0)
    const diagIn = Math.round((objR + borderR - 2) * Math.SQRT1_2)
    const diagOut = Math.round((objR + borderR + 3) * Math.SQRT1_2)
    expect(borderRgba[((100 + diagIn) * bw + (100 + diagIn)) * 4 + 3]).toBe(255)
    expect(borderRgba[((100 + diagOut) * bw + (100 + diagOut)) * 4 + 3]).toBe(0)
  })

  it('rejects background stripes on a slanted edge without cutting real strands or a wider correction', () => {
    const w = 640, h = 192
    const coarse = new Float32Array(w * h)
    const rgba = new Uint8ClampedArray(w * h * 4)
    const edge = (y: number) => 490 + Math.floor(y / 5)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        const d = x - edge(y)
        const body = y >= 20 && y < 172 && x >= 100 && d <= 0
        const strand = y === 92 && d > 0 && d <= 18
        const stripe = (y === 40 || (y >= 64 && y < 67)) && d > 0 && d <= 18
        const correction = y >= 115 && y < 146 && d > 0 && d <= 4
        const halo = y > 50 && y < 80 && d > 0 ? Math.max(0, 1 - d * 0.14) : 0
        coarse[i] = body ? 1 : strand ? 0.4 : halo
        const value = body || strand || stripe || correction ? 20 : 230
        rgba.set([value, value, value, 255], i * 4)
      }
    }

    const { alpha, rgba: cut } = refineCutoutGlobal(rgba, coarse, w, h)
    for (const y of [40, 64, 65, 66]) {
      const i = y * w + edge(y)
      expect(alpha[i]).toBeGreaterThan(0.9)
      expect(Math.max(...alpha.subarray(i + 2, i + 19))).toBeLessThan(0.4)
      expect(cut![(i + 3) * 4 + 3]).toBeLessThan(80)
    }
    const start = 92 * w + edge(92) + 1
    expect(Math.min(...alpha.subarray(start, start + 18))).toBeGreaterThan(0.8)
    expect(alpha[130 * w + edge(130) + 4]).toBeGreaterThan(0.8)
    const manual = refineCutoutGlobal(rgba, coarse, w, h, { snapEdges: false, decontaminate: false })
    expect(manual.alpha.every((a, i) => a === coarse[i])).toBe(true)
  })

  it('keeps model-supported one-pixel lines at the photo boundary and in parallel groups', () => {
    const w = 640, h = 96
    const coarse = new Float32Array(w * h)
    const rgba = new Uint8ClampedArray(w * h * 4)
    const rows = [0, 36, 40, 44, 48, 52]
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        coarse[i] = x < 560 ? 1 : rows.includes(y) ? 0.5 : 0
        const value = coarse[i] ? 20 : 230
        rgba.set([value, value, value, 255], i * 4)
      }
    }
    const { filteredMask } = extractCandidateBlobs(coarse, w, h)
    const { alpha } = refineCutoutGlobal(rgba, filteredMask, w, h, { decontaminate: false })
    for (const y of rows) {
      expect(alpha[y * w + 600]).toBeGreaterThan(0.5)
      expect(alpha[y * w + 639]).toBeGreaterThan(0.5)
    }
  })

  it('keeps the requested rim width and ignores single-pixel seeds while retaining thin lines', () => {
    const w = 96, h = 96
    const alpha = new Float32Array(w * h)
    for (let y = 0; y < h; y++) alpha.fill(1, y * w, y * w + 31)
    alpha.fill(0.06, 24 * w + 31, 24 * w + 40)
    alpha[24 * w + 40] = 0.46
    alpha.fill(1, 72 * w + 31, 72 * w + 41)
    const bytes = Uint8Array.from(alpha, (a) => Math.round(a * 255))
    for (const mask of [alpha, bytes]) {
      const radii = [5, 10, 19]
      renderStickerBorderLayers(mask, w, h, radii).forEach((layer, index) => {
        const opacity = (x: number, y: number) => layer[(y * w + x) * 4 + 3]
        const r = radii[index]
        expect(opacity(30 + r, 24)).toBe(128)
        expect(opacity(31 + r, 24)).toBe(0)
        expect(opacity(40 + r, 72)).toBe(128)
      })
    }
  })

  it('handles local ROI modes (lasso-keep, smart-erase) and NaN/zero-size fuzz guards', () => {
    const w = 160
    const h = 160
    const { rgba, gtAlpha, cx, cy, rx } = makeSyntheticScene(w, h)

    // lasso-keep recovers missed object from empty mask
    const lasso = new Uint8Array(w * h)
    for (let y = 18; y < h - 18; y++) {
      for (let x = 18; x < w - 18; x++) lasso[y * w + x] = 255
    }
    const resKeep = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: new Float32Array(w * h),
      roiW: w,
      roiH: h,
      mode: 'lasso-keep',
      strokeMask: lasso,
    })
    expect(computeIoU(resKeep.roiAlpha, gtAlpha)).toBeGreaterThan(0.92)

    // smart-erase removes leaked BG while protecting grazed FG edge
    const badAlpha = new Float32Array(gtAlpha)
    const stroke = new Uint8Array(w * h)
    for (let y = cy - 20; y <= cy + 20; y++) {
      for (let x = Math.round(cx + rx); x <= Math.round(cx + rx + 20); x++) badAlpha[y * w + x] = 1
    }
    for (let y = cy - 16; y <= cy + 16; y++) {
      for (let x = Math.round(cx + rx - 4); x <= Math.round(cx + rx + 18); x++) stroke[y * w + x] = 255
    }
    const resErase = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: badAlpha,
      roiW: w,
      roiH: h,
      mode: 'smart-erase',
      strokeMask: stroke,
      decontaminate: true,
    })
    expect(resErase.roiAlpha[Math.round(cy) * w + Math.round(cx + rx + 10)]).toBeLessThan(0.15)
    expect(resErase.roiAlpha[Math.round(cy) * w + Math.round(cx + rx - 2)]).toBeGreaterThan(0.75)

    // Zero-size & NaN/Infinity guard fuzzing
    const modes = ['edge-refine', 'smart-erase', 'smart-restore', 'lasso-auto', 'lasso-keep', 'lasso-erase'] as const
    const uRgba = new Uint8ClampedArray(16 * 16 * 4).fill(180)
    const nanAlpha = new Float32Array(16 * 16).fill(NaN)
    nanAlpha[0] = Infinity
    nanAlpha[1] = -5
    const fullStroke = new Uint8Array(16 * 16).fill(255)
    for (const mode of modes) {
      const zeroRes = refineMaskLocalROI({
        roiRgba: new Uint8ClampedArray(0),
        roiAlpha: new Float32Array(0),
        roiW: 0,
        roiH: 0,
        mode,
        strokeMask: new Uint8Array(0),
      })
      expect(zeroRes.dirtyRect.w).toBe(0)

      const fuzzRes = refineMaskLocalROI({
        roiRgba: uRgba,
        roiAlpha: nanAlpha,
        roiW: 16,
        roiH: 16,
        mode,
        strokeMask: fullStroke,
      })
      assertAllFinite(fuzzRes.roiAlpha)
    }

    expect(buildAutoTrimap(new Float32Array(100).fill(1), 10, 10).length).toBe(100)
  })
})
