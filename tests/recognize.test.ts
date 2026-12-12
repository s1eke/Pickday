import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeFloat16, type VisionClassifyOutput } from '../src/ai/cls-engine'
import { encodeEmbedding } from '../src/ai/memory'
import { hasColorVariation } from '../src/ai/photo-quality'
import { recognizeSubject } from '../src/ai/recognize'

const photo = { width: 384, height: 384 } as HTMLCanvasElement
const fullPhoto = { x: 0, y: 0, w: 384, h: 384 }
const foreground = { ok: true, box: { x: 100, y: 100, w: 160, h: 160 } }

function mockCanvas(flat = false) {
  const ctx = {
    drawImage() {},
    getImageData(_x: number, _y: number, w: number, h: number) {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < data.length; i += 4) {
        data[i + 3] = 255
        data[i] = flat || i < data.length / 2 ? 255 : 64
      }
      return { data }
    },
  }
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) })
}

function prediction(p: number): VisionClassifyOutput {
  return {
    embed: new Float32Array(512).fill(0.5),
    maxSim: 0.24,
    topConcepts: [{ index: 0, name: '苹果', category: 'fruit', prob: p, sim: 0.24 }],
    vibe: null,
    vibeScores: {},
  }
}

afterEach(() => vi.unstubAllGlobals())

it('decodes the smallest vocabulary weights including binary16 subnormal numbers', () => {
  expect(decodeFloat16(0x0001)).toBe(2 ** -24)
  expect(decodeFloat16(0x83ff)).toBe(-1023 * 2 ** -24)
  expect(decodeFloat16(0x0400)).toBe(2 ** -14)
})

describe('adaptive recognition', () => {
  it('rejects flat colors before running TinyCLIP, keeping explicitly named matches', async () => {
    mockCanvas(true)
    expect(hasColorVariation(new Uint8ClampedArray([0, 254, 0, 255, 0, 255, 0, 255]))).toBe(false)
    const raw = prediction(0.9)
    const runner = vi.fn(async () => raw)
    const old = { label: '猜测', embed: encodeEmbedding(raw.embed) }
    const result = await recognizeSubject(photo, fullPhoto, { library: [old], classifyRunner: runner })
    expect(result.thing).toBeNull()
    expect(result.candidates).toEqual([])
    expect(runner).not.toHaveBeenCalled()
    const named = await recognizeSubject(photo, fullPhoto, {
      library: [{ ...old, label: '红色卡片', labelSource: 'confirmed' }],
      classifyRunner: runner,
    })
    expect(named.fromMemory).toBe(true)
    expect(named.candidates.map((t) => t.name)).toEqual(['红色卡片'])
  })

  it('stops after one confident view and only computes two extra views on ambiguity', async () => {
    mockCanvas()
    const runner = vi.fn(async () => prediction(0.8))
    await recognizeSubject(photo, foreground, { classifyRunner: runner })
    expect(runner).toHaveBeenCalledTimes(1)
    const first = prediction(0.03)
    const calls: number[] = []
    const result = await recognizeSubject(photo, foreground, {
      classifyRunner: async (input, size, count, weights, firstEmbed) => {
        calls.push(count)
        expect(input.length).toEqual(size * size * 3 * count)
        structuredClone(input, { transfer: [input.buffer] })
        if (count === 1) return first
        expect(firstEmbed).toBe(first.embed)
        expect(weights).toEqual([0.5, 0.25, 0.25])
        return prediction(0.5)
      },
    })
    expect(calls).toEqual([1, 2])
    expect(result.thing?.name).toBe('苹果')
  })

  it('can force a single view or a complete three-view pass', async () => {
    mockCanvas()
    const calls: number[] = []
    for (const mode of ['single', 'full'] as const) {
      await recognizeSubject(photo, fullPhoto, {
        mode,
        classifyRunner: async (_input, _size, count) => {
          calls.push(count)
          return prediction(0.03)
        },
      })
    }
    expect(calls).toEqual([1, 3])
  })

  it('skips all remaining views after cancellation', async () => {
    mockCanvas()
    const controller = new AbortController()
    const runner = vi.fn(async () => {
      controller.abort()
      return prediction(0.03)
    })
    await expect(recognizeSubject(photo, foreground, {
      signal: controller.signal,
      classifyRunner: runner,
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(runner).toHaveBeenCalledTimes(1)
  })
})
