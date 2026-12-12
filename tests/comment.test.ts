import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  COMMENT_PERSONAS,
  aggregateTopConcepts,
  generateComment,
  generatePageSummary,
  getCommentPersona,
  getEligibleBodyTemplates,
  inferThingFromCustomName,
  rerollComment,
  resolveThing,
  setCommentPersona,
  type CommentPersona,
} from '../src/ai/comment'
import { CATEGORY_NAME, inferTraits } from '../src/ai/taxonomy'
import type { Category, Thing } from '../src/ai/taxonomy'
import { resolveCategoryForLabel } from '../src/ai/zh-dict'

describe('comment generation & reroll deduplication', () => {
  it('generates clean Chinese comments without unresolved {n} placeholders for every category', () => {
    const categories = Object.keys(CATEGORY_NAME) as Category[]
    for (const cat of categories) {
      const thing: Thing = { name: CATEGORY_NAME[cat], category: cat, traits: inferTraits(CATEGORY_NAME[cat], cat) }
      const comment = generateComment({
        thing,
        now: new Date(2026, 4, 6, 12, 0, 0),
        pageDate: '2026-05-06',
      })
      expect(comment.length).toBeGreaterThan(4)
      expect(comment).not.toContain('{n}')
    }

    const nullComment = generateComment({ thing: null, now: new Date(2026, 4, 6, 12, 0, 0) })
    expect(nullComment.length).toBeGreaterThan(4)
    expect(nullComment).not.toContain('{n}')
  })

  it('avoids recentComments and rerollComment always returns a different line', () => {
    const thing = inferThingFromCustomName('生椰拿铁')!
    const ctx = {
      thing,
      now: new Date(2026, 4, 6, 10, 0, 0),
      pageDate: '2026-05-06',
    }

    const templates = getEligibleBodyTemplates(ctx).map((tpl) => tpl.replace(/\{n\}/g, thing.name))
    expect(templates.length).toBeGreaterThanOrEqual(8)

    // Put all but one template body into recentComments; generateComment must pick the untouched one
    const reserved = templates[0]
    const blocked = templates.slice(1)
    const picked = generateComment({ ...ctx, recentComments: blocked })
    expect(picked.endsWith(reserved)).toBe(true)

    // rerollComment should not repeat the old comment across consecutive rolls
    let current = picked
    const seen = new Set<string>([current])
    for (let i = 0; i < 6; i++) {
      const next = rerollComment(current, { ...ctx, recentComments: [...seen] })
      expect(next).not.toBe(current)
      seen.add(next)
      current = next
    }
    expect(seen.size).toBeGreaterThanOrEqual(5)
  })

  it('adds monthly count lead only for same-month library matches and suppresses late-night leads on backfill', () => {
    const ramen = inferThingFromCustomName('拉面')!
    const mayDate = new Date(2026, 4, 12, 12, 0, 0)
    const comment = generateComment({
      thing: ramen,
      now: mayDate,
      pageDate: '2026-05-12',
      library: [
        { label: '拉面', category: 'food', createdAt: new Date(2026, 4, 2, 12, 0, 0).getTime() },
        { label: '拉面', category: 'food', createdAt: new Date(2026, 4, 8, 18, 0, 0).getTime() },
        { label: '拉面', category: 'food', createdAt: new Date(2026, 3, 28, 12, 0, 0).getTime() }, // previous month
      ],
    })
    expect(comment).toContain('第 3 次')
    expect(comment).toContain('拉面')

    // Backfilling Wednesday with late-night Sunday `now` must never leak late-night or Sunday text
    const wednesdayThing = inferThingFromCustomName('螺蛳粉')!
    for (let i = 0; i < 30; i++) {
      const line = generateComment({
        thing: wednesdayThing,
        now: new Date(2026, 4, 10, 23, 45, 0), // Sunday 23:45
        pageDate: '2026-05-06', // Wednesday
      })
      expect(line).not.toMatch(/深夜加餐|这么晚了|夜深了|周日|周末/)
    }
  })

  it('counts by journal day before photo time and import time, ignoring later backfills', () => {
    const createdAt = new Date(2026, 10, 2).getTime()
    const capturedAt = new Date(2026, 4, 12).getTime()
    const line = generateComment({
      thing: inferThingFromCustomName('拉面'),
      pageDate: '2026-05-15',
      library: [
        { label: '拉面', journalDate: '2026-05-10', createdAt },
        { label: '拉面', journalDate: '2026-04-01', capturedAt, createdAt },
        { label: '拉面', journalDate: '2026-05-16', capturedAt, createdAt },
        { label: '拉面', capturedAt, createdAt },
      ],
    })
    expect(line).toContain('第 3 次')
  })
})

describe('semantic slot safety', () => {
  it('never embeds non-edible or place items into food eating templates', () => {
    const placeFood: Thing = { name: '餐厅', category: 'food', traits: inferTraits('餐厅', 'food') }
    expect(placeFood.traits?.isPlace).toBe(true)
    expect(placeFood.traits?.edible).toBeFalsy()

    const templates = getEligibleBodyTemplates({ thing: placeFood, pageDate: '2026-05-06' })
    expect(templates.length).toBeGreaterThan(0)
    for (const tpl of templates) {
      expect(tpl).not.toContain('{n}')
    }

    // Even at meal hours with exact hour, place food must not trigger "今天的午饭是餐厅"
    for (let i = 0; i < 40; i++) {
      const line = generateComment({
        thing: placeFood,
        now: new Date(2026, 4, 6, 12, 30, 0),
        pageDate: '2026-05-06',
        hasExactHour: true,
      })
      expect(line).not.toContain('是餐厅')
      expect(line).not.toContain('这口餐厅')
      expect(line).not.toContain('餐厅端上桌')
    }
  })

  it('enforces drinkable, blooming, garmentPiece, takeHome, and medicine slot guards', () => {
    // Non-drinkable vessel in coffee/drink
    const coffeeMachine = inferThingFromCustomName('咖啡机')!
    expect(coffeeMachine.category).toBe('coffee')
    expect(coffeeMachine.traits?.drinkable).toBeFalsy()
    const coffeeGearTemplates = getEligibleBodyTemplates({ thing: coffeeMachine })
    for (const tpl of coffeeGearTemplates) {
      expect(tpl).not.toMatch(/一杯\{n\}|喝完这杯|咖啡因已到账|靠这杯/)
    }

    const tumbler = inferThingFromCustomName('保温杯')!
    expect(tumbler.traits?.drinkable).toBeFalsy()
    for (const tpl of getEligibleBodyTemplates({ thing: tumbler })) {
      expect(tpl).not.toMatch(/这杯\{n\}|喝一口|吨吨吨|喝口\{n\}/)
    }

    // Non-blooming plant (花瓶 / 多肉) must not use "{n}开得正好"
    const cactus = inferThingFromCustomName('多肉')!
    expect(cactus.category).toBe('plant')
    expect(cactus.traits?.blooming).toBeFalsy()
    for (const tpl of getEligibleBodyTemplates({ thing: cactus })) {
      expect(tpl).not.toMatch(/开得正好|花期/)
    }

    // Non-garment clothing (帆布包 / 跑鞋) must not use "就爱这件{n}"
    const toteBag = inferThingFromCustomName('帆布包')!
    expect(toteBag.category).toBe('clothing')
    expect(toteBag.traits?.garmentPiece).toBeFalsy()
    expect(toteBag.traits?.wearable).toBe(false)
    for (const tpl of getEligibleBodyTemplates({ thing: toteBag })) {
      expect(tpl).not.toContain('这件{n}')
      expect(tpl).not.toContain('穿上')
    }

    // Non-takeHome toy (旋转木马) must not say "带回家"
    const carousel: Thing = { name: '旋转木马', category: 'toy', traits: inferTraits('旋转木马', 'toy') }
    expect(carousel.traits?.takeHome).toBeFalsy()
    for (const tpl of getEligibleBodyTemplates({ thing: carousel })) {
      expect(tpl).not.toContain('带回家')
    }

    // Non-medicine health item (创可贴) must not say "按时吃药"
    const bandaid = inferThingFromCustomName('创可贴')!
    expect(bandaid.category).toBe('health')
    expect(bandaid.traits?.medicine).toBeFalsy()
    for (const tpl of getEligibleBodyTemplates({ thing: bandaid, mood: 'happy' })) {
      expect(tpl).not.toContain('按时吃药')
    }
  })
})

describe('inferThingFromCustomName & zh-dict & library memory', () => {
  it('resolves exact Chinese dictionary entries and pattern suffixes with accurate traits', () => {
    const latte = inferThingFromCustomName('生椰拿铁')
    expect(latte?.category).toBe('coffee')
    expect(latte?.traits?.drinkable).toBe(true)

    const tea = inferThingFromCustomName('霸王茶姬')
    expect(tea?.category).toBe('drink')
    expect(tea?.traits?.drinkable).toBe(true)

    const noodles = inferThingFromCustomName('螺蛳粉')
    expect(noodles?.category).toBe('food')
    expect(noodles?.traits?.edible).toBe(true)

    // Pattern-matched compound names
    const keyboard = inferThingFromCustomName('复古机械键盘')
    expect(keyboard?.category).toBe('digital')
    expect(keyboard?.traits?.screenDevice).toBe(false)

    const tablet = inferThingFromCustomName('我的iPad')
    expect(tablet?.category).toBe('digital')
    expect(tablet?.traits?.screenDevice).toBe(true)

    const med = inferThingFromCustomName('布洛芬缓释胶囊')
    expect(med?.category).toBe('health')
    expect(med?.traits?.medicine).toBe(true)

    const bouquet = inferThingFromCustomName('粉玫瑰花束')
    expect(bouquet?.category).toBe('plant')
    expect(bouquet?.traits?.blooming).toBe(true)
  })

  it('prefers personal library memory category over dictionary or generic fallback', () => {
    const unknown = inferThingFromCustomName('煤球')
    expect(unknown?.category).toBe('generic')

    const fromLibrary = inferThingFromCustomName('煤球', [
      { label: '煤球', category: 'cat' },
    ])
    expect(fromLibrary?.name).toBe('煤球')
    expect(fromLibrary?.category).toBe('cat')

    // Explicit generic in library is ignored so dictionary/fallback still works
    expect(resolveCategoryForLabel('螺蛳粉', 'generic')).toBe('food')
    expect(resolveCategoryForLabel('煤球', 'cat')).toBe('cat')
    expect(inferThingFromCustomName('   ')).toBeNull()
  })

  it('prevents many tiny tail scores from outranking a high-confidence specific concept', () => {
    const entries: { thing: Thing; prob: number }[] = [
      { thing: { name: '生椰拿铁', category: 'coffee' }, prob: 0.34 },
    ]
    // Add 20 weak dog/animal tail items that sum to 0.60 collectively
    for (let i = 0; i < 20; i++) {
      entries.push({ thing: { name: `犬种${i}`, category: 'dog' }, prob: 0.03 })
    }

    const res = aggregateTopConcepts(entries)
    expect(res.thing?.name).toBe('生椰拿铁')
    expect(res.thing?.category).toBe('coffee')

    // Low-confidence uniform noise returns null thing
    const noise = aggregateTopConcepts([
      { thing: { name: '橘猫', category: 'cat' }, prob: 0.04 },
      { thing: { name: '拉面', category: 'food' }, prob: 0.04 },
    ])
    expect(noise.thing).toBeNull()
  })

  it('resolves open-vocab scored concepts via resolveThing with automatic trait inference', () => {
    expect(resolveThing(null)).toEqual({ thing: null, candidates: [] })
    expect(resolveThing([])).toEqual({ thing: null, candidates: [] })

    const res = resolveThing([
      { name: '生椰拿铁', category: 'coffee', prob: 0.42 },
      { name: '冰美式', category: 'coffee', prob: 0.14 },
      { name: '咖啡杯', category: 'coffee', prob: 0.05 },
      { name: '牛角包', category: 'food', prob: 0.04 },
    ])
    expect(res.thing?.name).toBe('生椰拿铁')
    expect(res.thing?.category).toBe('coffee')
    expect(res.thing?.traits?.drinkable).toBe(true)
    expect(res.candidates.map((c) => c.name)).toContain('冰美式')

    // Below threshold noise returns null thing
    const low = resolveThing([
      { name: '橘猫', category: 'cat', prob: 0.03 },
      { name: '拉面', category: 'food', prob: 0.02 },
    ])
    expect(low.thing).toBeNull()
  })

  it('keeps near-tied concepts selectable without pre-filling a name', () => {
    const result = resolveThing([
      { name: '橘猫', category: 'cat', prob: 0.45 },
      { name: '狐狸', category: 'animal', prob: 0.43 },
    ])
    expect(result.thing).toBeNull()
    expect(result.candidates.map((c) => c.name)).toEqual(['橘猫', '狐狸'])
    expect(inferThingFromCustomName('煤球', [{ label: '煤球', category: 'cat', labelSource: 'auto' }])?.category).toBe('generic')
  })
})

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
  }
}

describe('comment personas & persistence & cross-persona slot safety', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const personas: CommentPersona[] = ['warm', 'witty', 'poetic', 'foodie']

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    if (originalLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc)
    } else {
      delete (globalThis as Record<string, unknown>).localStorage
    }
  })

  it('persists persona selection safely and falls back to warm for invalid values', () => {
    expect(COMMENT_PERSONAS.map((p) => p.key)).toEqual(personas)
    expect(getCommentPersona()).toBe('warm')

    for (const p of personas) {
      setCommentPersona(p)
      expect(getCommentPersona()).toBe(p)
    }

    globalThis.localStorage.setItem('pickday:comment-persona', 'nonexistent')
    expect(getCommentPersona()).toBe('warm')
  })

  it('generates distinct clean Chinese comments across all 4 personas without unresolved {n}', () => {
    const categories = Object.keys(CATEGORY_NAME) as Category[]
    const foodSampleByPersona = new Map<CommentPersona, string[]>()

    for (const persona of personas) {
      for (const cat of categories) {
        const thing: Thing = { name: CATEGORY_NAME[cat], category: cat, traits: inferTraits(CATEGORY_NAME[cat], cat) }
        const line = generateComment({
          thing,
          now: new Date(2026, 4, 6, 12, 0, 0),
          pageDate: '2026-05-06',
          persona,
        })
        expect(line.length).toBeGreaterThan(4)
        expect(line).not.toContain('{n}')
      }

      const latte = inferThingFromCustomName('生椰拿铁')!
      foodSampleByPersona.set(persona, getEligibleBodyTemplates({ thing: latte, persona }))
    }

    // Each persona has its own distinct template pool
    expect(foodSampleByPersona.get('witty')).not.toEqual(foodSampleByPersona.get('warm'))
    expect(foodSampleByPersona.get('poetic')).not.toEqual(foodSampleByPersona.get('warm'))
    expect(foodSampleByPersona.get('foodie')).not.toEqual(foodSampleByPersona.get('warm'))
  })

  it('enforces semantic slot safety across all 4 personas', () => {
    const placeFood: Thing = { name: '餐厅', category: 'food', traits: inferTraits('餐厅', 'food') }
    const coffeeMachine = inferThingFromCustomName('咖啡机')!
    const cactus = inferThingFromCustomName('多肉')!
    const toteBag = inferThingFromCustomName('帆布包')!
    const carousel: Thing = { name: '旋转木马', category: 'toy', traits: inferTraits('旋转木马', 'toy') }
    const bandaid = inferThingFromCustomName('创可贴')!

    for (const persona of personas) {
      for (const tpl of getEligibleBodyTemplates({ thing: placeFood, persona })) {
        expect(tpl).not.toContain('{n}')
      }
      for (const tpl of getEligibleBodyTemplates({ thing: coffeeMachine, persona })) {
        expect(tpl).not.toMatch(/一杯\{n\}|喝完这杯|喝口\{n\}|这杯\{n\}/)
      }
      for (const tpl of getEligibleBodyTemplates({ thing: cactus, persona })) {
        expect(tpl).not.toMatch(/开得正好|花期/)
      }
      for (const tpl of getEligibleBodyTemplates({ thing: toteBag, persona })) {
        expect(tpl).not.toMatch(/这件\{n\}|穿上/)
      }
      for (const tpl of getEligibleBodyTemplates({ thing: carousel, persona })) {
        expect(tpl).not.toContain('带回家')
      }
      for (const tpl of getEligibleBodyTemplates({ thing: bandaid, persona })) {
        expect(tpl).not.toContain('按时吃药')
      }
    }
  })

  it('synthesizes generatePageSummary across personas, ignoring decorative/builtin stickers and handling empty pages', () => {
    const library = [
      { imgId: 's1', label: '生椰拿铁', category: 'coffee', createdAt: 100 },
      { imgId: 's2', label: '橘猫', category: 'cat', createdAt: 200 },
      { imgId: 's3', label: '自制胶带', category: 'stationery', createdAt: 300 },
    ]
    const pageWithItems = {
      date: '2026-05-06',
      weather: 'sunny',
      mood: 'happy',
      items: [
        { kind: 'sticker', imgId: 's1', comment: '好喝' },
        { kind: 'sticker', imgId: 's2', comment: '黏人' },
        { kind: 'sticker', imgId: 's3', decorative: true },
        { kind: 'sticker', imgId: 'builtin:polka-tape', decorative: true },
      ],
    }

    const outputs = new Set<string>()
    for (const persona of personas) {
      const summary = generatePageSummary(pageWithItems, library, persona)
      expect(summary).toContain('5月6日')
      expect(summary).toContain('生椰拿铁')
      expect(summary).toContain('橘猫')
      expect(summary).not.toContain('自制胶带')
      expect(summary).not.toContain('{n}')
      outputs.add(summary)
    }
    expect(outputs.size).toBe(4)

    // Empty page & notes-only page
    const emptyPage = { date: '2026-05-07', weather: 'rainy', mood: 'sleepy', items: [] }
    const notesOnlyPage = {
      date: '2026-05-07',
      weather: 'rainy',
      mood: 'sleepy',
      items: [{ kind: 'tip', text: '今天听雨发呆' }],
    }
    for (const persona of personas) {
      const emptySummary = generatePageSummary(emptyPage, library, persona)
      const notesSummary = generatePageSummary(notesOnlyPage, library, persona)
      expect(emptySummary).toContain('5月7日')
      expect(notesSummary).toContain('5月7日')
      expect(emptySummary).not.toBe(notesSummary)
    }
  })
})
