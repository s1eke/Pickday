// 在四条边都有证据的硬质物体上校正局部粘连。所有坐标从画框向内量，
// t 沿边移动，d 表示深度。四个方向共用相同的拟合、保护和抗锯齿逻辑。
interface Scan {
  start: number
  along: number
  inward: number
  depth: number
}

interface Line {
  slope: number
  intercept: number
  first: number
  last: number
  fraction: number
}

interface Side extends Scan {
  prior: Float32Array
  edge: Float32Array
  line: Line
}

type Pixels = Uint8Array | Uint8ClampedArray

// 插值取透明度 0.5 的位置。缺失或被相框截断的扫描线不参与拟合。
function trace(mask: Float32Array, count: number, { start, along, inward, depth }: Scan) {
  const out = new Float32Array(count).fill(NaN)
  for (let t = 0; t < count; t++) {
    let i = start + t * along
    let d = 0
    while (d < depth && mask[i] < 0.5) {
      i += inward
      d++
    }
    if (d > 0 && d < depth) out[t] = d - (mask[i] - 0.5) / (mask[i] - mask[i - inward])
  }
  return out
}

// 等距采样长弦，选支持点最多的直线。仅用近线点做最小二乘拟合，
// 避免圆角、按键和成片阴影拉偏斜率。候选数量与照片分辨率无关。
function fit(points: Float32Array): Line | null {
  let lo = 0, hi = points.length - 1
  while (lo < hi && !Number.isFinite(points[lo])) lo++
  while (hi > lo && !Number.isFinite(points[hi])) hi--
  const span = hi - lo
  if (span < 80) return null
  const tol = Math.max(1.5, Math.min(4, span * 0.005))
  const step = Math.round(span / 48)
  let slope = 0, intercept = 0, best = 0
  for (let a = lo; a < hi; a += step) {
    for (let b = a + Math.round(span * 0.24); b <= hi; b += step) {
      const m = (points[b] - points[a]) / (b - a)
      if (!Number.isFinite(m) || Math.abs(m) > 1.1) continue
      const c = points[a] - m * a
      let score = 0
      for (let t = lo; t <= hi; t += 3) {
        const delta = Math.abs(points[t] - (m * t + c))
        if (delta < tol) score += 1 - (delta / tol) ** 2
      }
      if (score > best) {
        best = score
        slope = m
        intercept = c
      }
    }
  }
  if (best * 3 < span * 0.19) return null
  let first = hi, last = lo
  let count = 0, x = 0, y = 0, xx = 0, xy = 0
  for (let t = lo; t <= hi; t++) {
    const p = points[t]
    if (!Number.isFinite(p) || Math.abs(p - (slope * t + intercept)) > tol) continue
    first = Math.min(first, t)
    last = t
    count++
    x += t
    y += p
    xx += t * t
    xy += t * p
  }
  if (count < 2) return null
  slope = (count * xy - x * y) / (count * xx - x * x)
  intercept = (y - slope * x) / count
  return { slope, intercept, first, last, fraction: count / (span + 1) }
}

// 接触阴影有时会带偏整段蒙版。寻找照片里方向相近、跨过大半条边的
// 连续色差峰。峰值可能落在机壳内沿，用外轮廓间距的低分位数保留边框。
function guideLine(photo: Pixels, side: Side, size: number): Line {
  const { start, along, inward, depth, prior, edge, line } = side
  const peaks = new Float32Array(prior.length).fill(NaN)
  const reach = Math.round(size * 0.05)
  const k = Math.max(1, Math.round(size * 0.002))
  for (let t = line.first; t <= line.last; t++) {
    const base = start + t * along
    const center = Math.round(prior[t])
    let best = 22
    for (let d = Math.max(k, center - reach); d <= Math.min(depth - 1 - k, center + reach); d++) {
      const i = (base + (d - k) * inward) * 4
      const j = (base + (d + k) * inward) * 4
      const diff = Math.abs(photo[i] - photo[j]) + Math.abs(photo[i + 1] - photo[j + 1]) +
        Math.abs(photo[i + 2] - photo[j + 2])
      const score = diff / 3 / (1 + ((d - prior[t]) / reach) ** 2)
      if (score > best) {
        peaks[t] = d
        best = score
      }
    }
  }
  const guide = fit(peaks)
  if (!guide || guide.fraction < 0.35 || guide.last - guide.first < (line.last - line.first) * 0.6) return line
  const delta = Math.abs(guide.slope - line.slope)
  if (delta < 0.015 || delta > 0.11) return line

  const offsets: number[] = []
  for (let t = line.first; t <= line.last; t++) {
    if (Number.isFinite(edge[t])) offsets.push(guide.slope * t + guide.intercept - edge[t])
  }
  if (offsets.length < (line.last - line.first) / 2) return line
  offsets.sort((a, b) => a - b)
  const offset = Math.max(0, Math.min(size * 0.015, offsets[Math.floor(0.2 * offsets.length)]))
  return { ...guide, intercept: guide.intercept - offset }
}

function correctSide(alpha: Float32Array, coarse: Float32Array, photo: Pixels, side: Side, size: number) {
  const { start, along, inward, depth, prior, edge } = side
  const { slope, intercept } = guideLine(photo, side, size)
  const unit = Math.sqrt(1 + slope * slope)
  const line = (t: number) => slope * t + intercept
  const reach = size * 0.052
  const blend = Math.max(6, size * 0.015)
  let first = prior.length, last = 0
  for (let t = 0; t < prior.length; t++) {
    if (Math.min(Math.abs(prior[t] - line(t)), Math.abs(edge[t] - line(t))) < 3) {
      first = Math.min(first, t)
      last = t
    }
  }
  if (last - first < 4 * blend) return

  // 保留超出修正带的结构、模型已支持的细线，以及按键一类有平顶的短凸起。
  const keep = new Uint8Array(prior.length)
  for (const profile of [prior, edge]) {
    let t = first
    while (t <= last) {
      const a = t
      let peak = 0, sum = 0
      while (t <= last && line(t) - profile[t] >= 1.7) {
        const d = line(t) - profile[t]
        peak = Math.max(peak, d)
        sum += d
        t++
      }
      const width = t - a
      if (width === 0) {
        t++
        continue
      }
      const strand = width <= 6 && peak > 4 && coarse[start + a * along + Math.round(profile[a]) * inward] >= 0.18
      const plateau = width >= 8 && peak > 2.5 && peak < Math.max(6, size * 0.008) && sum / width > peak * 0.84
      if (peak > reach || strand || plateau) keep.fill(1, a, t)
    }
  }

  for (let t = 0; t < prior.length; t++) {
    if (keep[t] || !Number.isFinite(prior[t]) || !Number.isFinite(edge[t])) continue
    const base = start + t * along
    const target = line(t)
    if (target < 2 || target >= depth - 2 || Math.abs(edge[t] - target) > reach) continue
    const at = Math.round(edge[t])
    const p = base + at * inward
    if (at < 2 || at + 2 >= depth) continue

    // 两次轮廓都落在同一条清晰的色彩边界上时，保留真实的齿、凹槽和凸起。
    if (Math.abs(edge[t] - prior[t]) < 1.5) {
      const a = (p - 2 * inward) * 4, b = (p + 2 * inward) * 4
      const contrast = Math.abs(photo[a] - photo[b]) + Math.abs(photo[a + 1] - photo[b + 1]) +
        Math.abs(photo[a + 2] - photo[b + 2])
      const sharpPrior = coarse[p - inward] < 0.08 && coarse[p + inward] > 0.9
      if (coarse[p - 2 * inward] < 0.18 && contrast > (sharpPrior ? 60 : 150) &&
        alpha[p - 2 * inward] < 0.03 && alpha[p + 2 * inward] > 0.95) continue
    }

    // 外侧若还有另一个被选中的物体，不跨过背景缝隙修正这条扫描线。
    let separated = false
    for (let d = at + 1; d < target; d++) {
      const i = base + d * inward
      if (coarse[i] < 0.18 && alpha[i] < 0.18) {
        separated = true
        break
      }
    }
    if (separated) continue

    // 转角处保留原有弧线，仅用初始蒙版压低精修带来的半透明残影。
    if (t < first + blend || t > last - blend) {
      const end = Math.min(depth - 1, Math.ceil(edge[t] + blend))
      for (let d = Math.max(0, Math.floor(edge[t] - blend)); d <= end; d++) {
        const i = base + d * inward
        if (alpha[i] > 0.02 && alpha[i] < 0.98) {
          alpha[i] = Math.max(0, Math.min(1, (alpha[i] * 0.6 + coarse[i] * 0.4 - 0.37) * 3))
        }
      }
    }
    if (t <= first || t >= last) continue
    if (Math.abs(edge[t] - target) < 1.5 && alpha[p - 2 * inward] < 0.03 && alpha[p + 2 * inward] > 0.95) continue

    const begin = Math.max(0, Math.floor(target - reach - 2))
    const end = Math.min(depth - 1, Math.ceil(Math.max(target, edge[t]) + blend))
    if (alpha[base + end * inward] < 0.85) continue
    const fade = Math.min(1, (t - first) / blend, (last - t) / blend)
    // 明显内凹时只补到粗蒙版提供支撑的位置，保留深缺口和内部孔洞。
    let boundary = target
    if (edge[t] - target > 6) {
      while (boundary < edge[t] && coarse[base + Math.round(boundary) * inward] < 0.18) boundary++
      boundary = Math.max(target, boundary - 2)
    }
    for (let d = begin; d <= end; d++) {
      const i = base + d * inward
      if (d > edge[t] + 2 && coarse[i] < 0.18 && alpha[i] < 0.45) break
      const a = Math.min(1, Math.max(0, 0.5 + (d - boundary) / (unit * 1.6)))
      alpha[i] += (a - alpha[i]) * fade * Math.min(1, (end - d) / (blend * 0.65))
    }
  }
}

/** 只对有两组成对直边的主体生效。手动蒙版及局部涂抹不走这条路径。 */
export function refineStraightEdges(alpha: Float32Array, coarse: Float32Array, w: number, h: number, photo: Pixels) {
  if (Math.min(w, h) < 80) return
  function side(count: number, scan: Scan): Side | null {
    const prior = trace(coarse, count, scan)
    const initial = fit(prior)
    if (!initial) return null
    const edge = trace(alpha, count, scan)
    const refined = fit(edge)
    const line = refined && refined.fraction >= initial.fraction * 0.95 &&
      Math.abs(initial.slope - refined.slope) < 0.08 ? refined : initial
    return { ...scan, prior, edge, line }
  }
  const top = side(w, { start: 0, along: 1, inward: w, depth: h })
  if (!top) return
  const bottom = side(w, { start: (h - 1) * w, along: 1, inward: -w, depth: h })
  if (!bottom || Math.abs(Math.atan(top.line.slope) + Math.atan(bottom.line.slope)) > 0.38) return
  const left = side(h, { start: 0, along: w, inward: 1, depth: w })
  if (!left) return
  const right = side(h, { start: w - 1, along: w, inward: -1, depth: w })
  if (!right || Math.abs(Math.atan(left.line.slope) + Math.atan(right.line.slope)) > 0.38) return
  const sides = [top, bottom, left, right]
  if (sides.filter(s => s.line.fraction >= 0.36).length < 3) return
  for (const s of sides) correctSide(alpha, coarse, photo, s, Math.max(w, h))
}
