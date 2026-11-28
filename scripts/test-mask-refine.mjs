#!/usr/bin/env node
// Standalone verification & latency benchmark for src/ai/mask-refine.ts
// Run: node scripts/test-mask-refine.mjs
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import {
  buildAutoTrimap,
  distanceTransform2D,
  extractCandidateBlobs,
  refineCutoutGlobal,
  refineMaskLocalROI,
  renderEdtStickerBorder,
  rgbaToNchwTensor,
} from '../src/ai/mask-refine.ts'

function assertNoNaN(arr, label) {
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) {
      throw new Error(`${label}: non-finite value ${arr[i]} at index ${i}`)
    }
  }
}

function computeIoU(pred, gt, thresh = 0.5) {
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

function computeMAE(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

/** Synthesize a sharp anti-aliased coral-red rounded subject over a textured dark teal-blue background */
function makeSyntheticScene(w, h) {
  const rgba = new Uint8ClampedArray(w * h * 4)
  const gtAlpha = new Float32Array(w * h)
  const cx = w * 0.5
  const cy = h * 0.5
  const rx = w * 0.28
  const ry = h * 0.30

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const p = i * 4
      // Slight texture on both FG & BG to stress-test color-line & guided filter
      const texBg = ((x * 7 + y * 11) % 13) - 6
      const bR = Math.max(0, Math.min(255, 22 + texBg))
      const bG = Math.max(0, Math.min(255, 52 + texBg))
      const bB = Math.max(0, Math.min(255, 86 + texBg))

      const texFg = ((x * 5 + y * 3) % 11) - 5
      const fR = Math.max(0, Math.min(255, 228 + texFg))
      const fG = Math.max(0, Math.min(255, 74 + texFg))
      const fB = Math.max(0, Math.min(255, 58 + texFg))

      // Signed distance to ellipse (approximate in pixels)
      const nx = (x - cx) / rx
      const ny = (y - cy) / ry
      const ellip = Math.hypot(nx, ny)
      const approxPxDist = (ellip - 1) * Math.min(rx, ry)

      // 1.5px anti-aliased ground-truth alpha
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

console.log('=== Pickday mask-refine.ts Verification & Benchmark ===\n')

// 1. rgbaToNchwTensor normalization
{
  const rgba = new Uint8ClampedArray([255, 128, 0, 255, 0, 255, 128, 255])
  const tCustom = rgbaToNchwTensor(rgba, 2, 1, [0.5, 0.5, 0.5], [1, 1, 1])
  assert.equal(tCustom.length, 6)
  assert.ok(Math.abs(tCustom[0] - 0.5) < 1e-4, 'Custom mean/std R=255 -> 0.5')
  assert.ok(Math.abs(tCustom[1] - -0.5) < 1e-4, 'Custom mean/std R=0 -> -0.5')
  const tDefault = rgbaToNchwTensor(new Uint8ClampedArray(16).fill(255), 2, 2)
  assert.equal(tDefault.length, 12)
  assert.ok(Math.abs(tDefault[0] - (1 - 0.485) / 0.229) < 1e-4, 'Default ImageNet mean/std normalization')
  assertNoNaN(tCustom, 'rgbaToNchwTensor(custom)')
  assertNoNaN(tDefault, 'rgbaToNchwTensor(default)')
  console.log('[PASS] 1. rgbaToNchwTensor (custom mean/std + default normalization)')
}

// 2. Exact 2D EDT verification vs brute-force
{
  const w = 37
  const h = 29
  const seeds = new Uint8Array(w * h)
  const seedCoords = [
    [3, 4],
    [18, 12],
    [35, 27],
    [7, 25],
    [30, 2],
  ]
  for (const [sx, sy] of seedCoords) seeds[sy * w + sx] = 1

  const edt = distanceTransform2D(seeds, w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = Infinity
      for (const [sx, sy] of seedCoords) {
        const d2 = (x - sx) * (x - sx) + (y - sy) * (y - sy)
        if (d2 < best) best = d2
      }
      const idx = y * w + x
      assert.equal(edt.distSq[idx], best, `EDT mismatch at (${x},${y})`)
      const ni = edt.nearestIdx[idx]
      const nx = ni % w
      const ny = (ni / w) | 0
      assert.equal(seeds[ni], 1, 'nearestIdx must point to a seed')
      assert.equal((x - nx) * (x - nx) + (y - ny) * (y - ny), best)
    }
  }
  const emptyEdt = distanceTransform2D(new Uint8Array(100), 10, 10)
  assert.equal(emptyEdt.nearestIdx[0], -1)
  assert.equal(emptyEdt.distSq[0], Infinity)
  console.log('[PASS] 2. distanceTransform2D exact Euclidean distance & nearest-seed indices')
}

// 3. Stage 1: Hysteresis CC + Pinhole Fill + Micro-Speck Removal
{
  const w = 200
  const h = 200
  const raw = new Float32Array(w * h)
  // Main subject in center (60..140, 60..140)
  for (let y = 60; y <= 140; y++) {
    for (let x = 60; x <= 140; x++) {
      raw[y * w + x] = 0.96
    }
  }
  // Tiny 3x3 pinhole inside main subject -> MUST be filled
  for (let y = 80; y < 83; y++) {
    for (let x = 80; x < 83; x++) raw[y * w + x] = 0.0
  }
  // Large 22x22 cup-handle opening inside main subject -> MUST be preserved
  for (let y = 105; y < 127; y++) {
    for (let x = 105; x < 127; x++) raw[y * w + x] = 0.0
  }
  // Corner clutter blob at (0..30, 0..30) bridged by a weak 0.22 haze strip
  for (let y = 0; y < 30; y++) {
    for (let x = 0; x < 30; x++) raw[y * w + x] = 0.72
  }
  for (let k = 28; k <= 62; k++) {
    raw[k * w + k] = 0.22
    raw[k * w + (k - 1)] = 0.22
  }
  // Tiny 4x4 floating dust speck at (180..184, 180..184) -> MUST be discarded
  for (let y = 180; y < 184; y++) {
    for (let x = 180; x < 184; x++) raw[y * w + x] = 0.85
  }

  const { blobs, filteredMask } = extractCandidateBlobs(raw, w, h)
  assert.ok(blobs.length >= 2, `Expected clutter separated from main subject, got ${blobs.length} blobs`)
  assert.equal(blobs[0].selected, true)
  assert.equal(blobs[1].selected, false, 'Corner clutter should not be selected')
  assert.ok(filteredMask[81 * w + 81] >= 0.95, 'Tiny 3x3 interior pinhole must be filled')
  assert.ok(filteredMask[116 * w + 116] < 0.1, 'Large 22x22 cup-handle opening must be preserved')
  assert.equal(filteredMask[182 * w + 182], 0, 'Tiny 4x4 micro-speck must be discarded')
  console.log('[PASS] 3. Stage 1 Hysteresis CC (haze bridge broken, pinhole filled, handle hole kept, micro-speck dropped)')
}

// 4. Stages 2-5: Global 2nd-Pass Refinement Accuracy, Color Decontamination & Latency
{
  const w = 600
  const h = 720
  const { rgba, gtAlpha, cx, cy, rx, ry } = makeSyntheticScene(w, h)

  // Build degraded coarse mask simulating 384px over-segmentation (+7px halo + soft ramp + stray speck)
  const coarse = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry)
      // Over-segmented outward by +7px with an 8px muddy ramp
      const t = (7 - d) / 8
      coarse[y * w + x] = t <= 0 ? 0 : t >= 1 ? 1 : t
    }
  }
  // Add stray 3x3 noise speck outside object
  for (let y = 30; y < 33; y++) {
    for (let x = 30; x < 33; x++) coarse[y * w + x] = 0.8
  }

  const iouBefore = computeIoU(coarse, gtAlpha)
  const maeBefore = computeMAE(coarse, gtAlpha)

  const t0 = performance.now()
  const res = refineCutoutGlobal(rgba, coarse, w, h)
  const elapsedMs = performance.now() - t0

  assertNoNaN(res.alpha, 'refineCutoutGlobal.alpha')
  assert.ok(res.rgba && res.rgba.length === w * h * 4)
  assertNoNaN(res.rgba, 'refineCutoutGlobal.rgba')

  const iouAfter = computeIoU(res.alpha, gtAlpha)
  const maeAfter = computeMAE(res.alpha, gtAlpha)

  assert.ok(iouAfter > 0.97, `Expected refined IoU > 0.97, got ${iouAfter.toFixed(4)} (before: ${iouBefore.toFixed(4)})`)
  assert.ok(maeAfter < maeBefore * 0.25, `Expected >75% MAE reduction, got ${maeAfter.toFixed(5)} vs ${maeBefore.toFixed(5)}`)
  assert.equal(res.alpha[31 * w + 31], 0, 'Stray floating speck should be removed')

  // Verify RGB decontamination on semi-transparent border pixels & zero RGB where alpha === 0
  let semiCount = 0
  let rawRedMinusBlueSum = 0
  let decRedMinusBlueSum = 0
  for (let i = 0; i < w * h; i++) {
    const a = res.alpha[i]
    const p = i * 4
    if (a <= 0.02) {
      assert.equal(res.rgba[p], 0)
      assert.equal(res.rgba[p + 1], 0)
      assert.equal(res.rgba[p + 2], 0)
      assert.equal(res.rgba[p + 3], 0)
    } else if (a > 0.15 && a < 0.75) {
      semiCount++
      rawRedMinusBlueSum += rgba[p] - rgba[p + 2]
      decRedMinusBlueSum += res.rgba[p] - res.rgba[p + 2]
    }
  }
  assert.ok(semiCount > 50, `Expected semi-transparent AA border pixels, got ${semiCount}`)
  const avgRawRB = rawRedMinusBlueSum / semiCount
  const avgDecRB = decRedMinusBlueSum / semiCount
  assert.ok(
    avgDecRB > avgRawRB + 45,
    `Expected strong color decontamination toward coral FG (R-B raw=${avgRawRB.toFixed(1)} -> dec=${avgDecRB.toFixed(1)})`,
  )

  console.log(
    `[PASS] 4. Global 2nd-Pass (600x720): IoU ${iouBefore.toFixed(4)} -> ${iouAfter.toFixed(4)}, ` +
      `MAE ${maeBefore.toFixed(5)} -> ${maeAfter.toFixed(5)}, ` +
      `border (R-B) ${avgRawRB.toFixed(1)} -> ${avgDecRB.toFixed(1)}, ` +
      `latency ${elapsedMs.toFixed(1)} ms`,
  )
}

// 5. Stage 6: Exact 2D EDT White Sticker Border (haze immunity + circular isotropy + latency)
{
  const w = 800
  const h = 800
  const alpha = new Uint8Array(w * h)
  const cx = 400
  const cy = 400
  const objR = 200
  const borderR = 19

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - cx, y - cy)
      if (d <= objR) alpha[y * w + x] = 255
      else if (d <= objR + 40) alpha[y * w + x] = 28 // faint 11% stray haze -> MUST NOT create white warts!
    }
  }

  const t0 = performance.now()
  const borderRgba = renderEdtStickerBorder(alpha, w, h, borderR, true)
  const elapsedMs = performance.now() - t0
  assert.equal(borderRgba.length, w * h * 4)

  // Check axis (0 deg) vs diagonal (45 deg) outer radius match
  const pAxisIn = (cy * w + (cx + objR + borderR - 2)) * 4 + 3
  const pAxisOut = (cy * w + (cx + objR + borderR + 3)) * 4 + 3
  const diagD = Math.round((objR + borderR - 2) * Math.SQRT1_2)
  const diagDOut = Math.round((objR + borderR + 3) * Math.SQRT1_2)
  const pDiagIn = ((cy + diagD) * w + (cx + diagD)) * 4 + 3
  const pDiagOut = ((cy + diagDOut) * w + (cx + diagDOut)) * 4 + 3

  assert.equal(borderRgba[pAxisIn], 255, 'Border solid inside radius on axis')
  assert.equal(borderRgba[pAxisOut], 0, 'Border clean outside radius (haze ignored) on axis')
  assert.equal(borderRgba[pDiagIn], 255, 'Border solid inside radius on 45-deg diagonal')
  assert.equal(borderRgba[pDiagOut], 0, 'Border clean outside radius on 45-deg diagonal')
  console.log(`[PASS] 5. Stage 6 EDT Sticker Border (800x800, r=19px): isotropic & haze-immune, latency ${elapsedMs.toFixed(1)} ms`)
}

// 6. All 6 Local ROI Modes (220x220 typical interactive mobile ROI)
{
  const w = 220
  const h = 220
  const { rgba, gtAlpha, cx, cy, rx, ry } = makeSyntheticScene(w, h)

  // 6a. edge-refine: messy +6px over-segmented blurred border painted roughly by user
  {
    const badAlpha = new Float32Array(w * h)
    const stroke = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry)
        const i = y * w + x
        badAlpha[i] = Math.max(0, Math.min(1, (6 - d) / 7))
        // Rough 24px wide swipe along right boundary
        if (x >= cx + rx - 10 && x <= cx + rx + 16 && Math.abs(y - cy) < 55) {
          stroke[i] = 255
        }
      }
    }
    const t0 = performance.now()
    const out = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: badAlpha,
      roiW: w,
      roiH: h,
      mode: 'edge-refine',
      strokeMask: stroke,
      decontaminate: true,
    })
    const ms = performance.now() - t0
    assertNoNaN(out.roiAlpha, 'edge-refine.roiAlpha')
    assert.ok(out.dirtyRect.w > 0 && out.dirtyRect.h > 0)

    let errBefore = 0
    let errAfter = 0
    let cnt = 0
    for (let i = 0; i < w * h; i++) {
      if (stroke[i]) {
        errBefore += Math.abs(badAlpha[i] - gtAlpha[i])
        errAfter += Math.abs(out.roiAlpha[i] - gtAlpha[i])
        cnt++
      }
    }
    assert.ok(errAfter < errBefore * 0.35, `edge-refine MAE inside stroke: ${(errBefore / cnt).toFixed(3)} -> ${(errAfter / cnt).toFixed(3)}`)
    console.log(
      `[PASS] 6a. Local ROI 'edge-refine' (220x220): stroke MAE ${(errBefore / cnt).toFixed(3)} -> ${(errAfter / cnt).toFixed(3)}, latency ${ms.toFixed(1)} ms`,
    )
  }

  // 6b. smart-erase: unwanted BG chunk stuck to object; user roughly paints BG chunk AND grazes 5px into FG object
  {
    const badAlpha = new Float32Array(gtAlpha)
    const stroke = new Uint8Array(w * h)
    // Create unwanted BG leakage patch to the right of the coral object
    for (let y = cy - 30; y <= cy + 30; y++) {
      for (let x = Math.round(cx + rx); x <= Math.round(cx + rx + 26); x++) {
        badAlpha[y * w + x] = 1
      }
    }
    // User rough swipe covers BG leakage AND accidentally grazes 5px into the coral FG object
    for (let y = cy - 22; y <= cy + 22; y++) {
      for (let x = Math.round(cx + rx - 5); x <= Math.round(cx + rx + 22); x++) {
        stroke[y * w + x] = 255
      }
    }
    const t0 = performance.now()
    const out = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: badAlpha,
      roiW: w,
      roiH: h,
      mode: 'smart-erase',
      strokeMask: stroke,
      decontaminate: true,
    })
    const ms = performance.now() - t0
    assertNoNaN(out.roiAlpha, 'smart-erase.roiAlpha')

    const bgLeakVal = out.roiAlpha[Math.round(cy) * w + Math.round(cx + rx + 12)]
    const grazedFgVal = out.roiAlpha[Math.round(cy) * w + Math.round(cx + rx - 3)]
    assert.ok(bgLeakVal < 0.15, `BG leakage should be cleanly erased, got ${bgLeakVal.toFixed(3)}`)
    assert.ok(grazedFgVal > 0.75, `Accidentally grazed coral FG edge should be protected, got ${grazedFgVal.toFixed(3)}`)
    console.log(
      `[PASS] 6b. Local ROI 'smart-erase' (220x220): BG leak=${bgLeakVal.toFixed(3)}, grazed FG=${grazedFgVal.toFixed(3)}, latency ${ms.toFixed(1)} ms`,
    )
  }

  // 6c. smart-restore: missing chunk of coral object; user roughly paints it AND grazes 5px into teal BG
  {
    const badAlpha = new Float32Array(gtAlpha)
    const stroke = new Uint8Array(w * h)
    // Bite a missing chunk out of the left side of the coral object
    for (let y = cy - 26; y <= cy + 26; y++) {
      for (let x = Math.round(cx - rx); x <= Math.round(cx - rx + 24); x++) {
        badAlpha[y * w + x] = 0
      }
    }
    // User rough swipe covers missing chunk AND accidentally grazes 6px into teal BG
    for (let y = cy - 20; y <= cy + 20; y++) {
      for (let x = Math.round(cx - rx - 6); x <= Math.round(cx - rx + 20); x++) {
        stroke[y * w + x] = 255
      }
    }
    const t0 = performance.now()
    const out = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: badAlpha,
      roiW: w,
      roiH: h,
      mode: 'smart-restore',
      strokeMask: stroke,
      decontaminate: true,
    })
    const ms = performance.now() - t0
    assertNoNaN(out.roiAlpha, 'smart-restore.roiAlpha')

    const restoredFgVal = out.roiAlpha[Math.round(cy) * w + Math.round(cx - rx + 12)]
    const grazedBgVal = out.roiAlpha[Math.round(cy) * w + Math.round(cx - rx - 4)]
    assert.ok(restoredFgVal > 0.8, `Missing FG should be restored, got ${restoredFgVal.toFixed(3)}`)
    assert.ok(grazedBgVal < 0.2, `Accidentally grazed BG should remain clean, got ${grazedBgVal.toFixed(3)}`)
    console.log(
      `[PASS] 6c. Local ROI 'smart-restore' (220x220): restored FG=${restoredFgVal.toFixed(3)}, grazed BG=${grazedBgVal.toFixed(3)}, latency ${ms.toFixed(1)} ms`,
    )
  }

  // 6d. lasso-keep, lasso-erase, lasso-auto
  {
    // lasso-keep: circle around missed object when mask is completely empty
    const emptyMask = new Float32Array(w * h)
    const lasso = new Uint8Array(w * h)
    for (let y = 24; y < h - 24; y++) {
      for (let x = 24; x < w - 24; x++) lasso[y * w + x] = 255
    }
    const t0 = performance.now()
    const resKeep = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: emptyMask,
      roiW: w,
      roiH: h,
      mode: 'lasso-keep',
      strokeMask: lasso,
    })
    const msKeep = performance.now() - t0
    const iouKeep = computeIoU(resKeep.roiAlpha, gtAlpha)
    assert.ok(iouKeep > 0.94, `lasso-keep should recover full object cleanly, got IoU=${iouKeep.toFixed(4)}`)

    // lasso-auto on background-only mask -> routes to lasso-keep
    const t1 = performance.now()
    const resAuto = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: emptyMask,
      roiW: w,
      roiH: h,
      mode: 'lasso-auto',
      strokeMask: lasso,
    })
    const msAuto = performance.now() - t1
    const iouAuto = computeIoU(resAuto.roiAlpha, gtAlpha)
    assert.ok(iouAuto > 0.94, `lasso-auto on empty mask should recover object, got IoU=${iouAuto.toFixed(4)}`)

    // lasso-erase on an unwanted BG block inside FG mask
    const leakMask = new Float32Array(gtAlpha)
    const eraseLasso = new Uint8Array(w * h)
    for (let y = cy - 25; y <= cy + 25; y++) {
      for (let x = Math.round(cx + rx); x <= Math.round(cx + rx + 25); x++) {
        leakMask[y * w + x] = 1
        eraseLasso[y * w + x] = 255
      }
    }
    const t2 = performance.now()
    const resErase = refineMaskLocalROI({
      roiRgba: rgba,
      roiAlpha: leakMask,
      roiW: w,
      roiH: h,
      mode: 'lasso-erase',
      strokeMask: eraseLasso,
    })
    const msErase = performance.now() - t2
    assert.ok(resErase.roiAlpha[Math.round(cy) * w + Math.round(cx + rx + 12)] < 0.15)
    assert.ok(resErase.roiAlpha[Math.round(cy) * w + Math.round(cx)] > 0.95)
    console.log(
      `[PASS] 6d. Local ROI 'lasso-keep' (IoU=${iouKeep.toFixed(4)}, ${msKeep.toFixed(1)} ms), ` +
        `'lasso-auto' (IoU=${iouAuto.toFixed(4)}, ${msAuto.toFixed(1)} ms), ` +
        `'lasso-erase' (${msErase.toFixed(1)} ms)`,
    )
  }
}

// 7. Degenerate & NaN/Empty Guard Fuzzing
{
  const modes = ['edge-refine', 'smart-erase', 'smart-restore', 'lasso-auto', 'lasso-keep', 'lasso-erase']
  // Zero-size ROI
  for (const mode of modes) {
    const r0 = refineMaskLocalROI({
      roiRgba: new Uint8ClampedArray(0),
      roiAlpha: new Float32Array(0),
      roiW: 0,
      roiH: 0,
      mode,
      strokeMask: new Uint8Array(0),
    })
    assert.equal(r0.dirtyRect.w, 0)
  }
  // Uniform color + NaN/Infinity/negative alpha + full stroke
  const uRgba = new Uint8ClampedArray(16 * 16 * 4).fill(180)
  const nanAlpha = new Float32Array(16 * 16)
  nanAlpha.fill(NaN)
  nanAlpha[0] = Infinity
  nanAlpha[1] = -5
  const fullStroke = new Uint8Array(16 * 16).fill(255)
  for (const mode of modes) {
    const r = refineMaskLocalROI({
      roiRgba: uRgba,
      roiAlpha: nanAlpha,
      roiW: 16,
      roiH: 16,
      mode,
      strokeMask: fullStroke,
    })
    assertNoNaN(r.roiAlpha, `fuzz:${mode}:alpha`)
    if (r.roiRgba) assertNoNaN(r.roiRgba, `fuzz:${mode}:rgba`)
  }
  const g0 = refineCutoutGlobal(uRgba, nanAlpha, 16, 16)
  assertNoNaN(g0.alpha, 'fuzz:global:alpha')
  if (g0.rgba) assertNoNaN(g0.rgba, 'fuzz:global:rgba')
  const t0 = buildAutoTrimap(new Float32Array(100).fill(1), 10, 10)
  assert.equal(t0.length, 100)
  console.log('[PASS] 7. Degenerate / NaN / empty / uniform-image guard checks (0 NaNs, 0 crashes)')
}

console.log('\nAll mask-refine checks passed!')
