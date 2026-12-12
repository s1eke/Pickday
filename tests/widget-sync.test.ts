import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isValidDateKey,
  listenWidgetAction,
  parseWidgetDeepLink,
  type WidgetDeepLink,
  type WidgetSyncState,
} from '../src/lib/native-extras'
import { disableLock, setAutoLockMinutes, setupPin, subscribeLockChange } from '../src/lib/privacy-lock'
import type { Page, StickerItem, StickerMeta, TipItem } from '../src/lib/types'
import {
  MAX_UNIQUE_ASSETS,
  MAX_WIDGET_DECK,
  MAX_WIDGET_MEMORIES,
  buildRecent7Days,
  buildWidgetSyncPlan,
  bytesToBase64,
  computeWidgetStreak,
  createWidgetSyncController,
  extractPageSnippet,
  getPageVisualCandidates,
  normalizeSnippet,
  normalizeStickerLabel,
  safePageVisualKey,
  safeStickerVisualKey,
  selectMemoryPages,
} from '../src/lib/widget-sync'

function makeSticker(overrides: Partial<StickerItem> & { imgId: string }): StickerItem {
  return {
    id: overrides.id ?? `st_${overrides.imgId}`,
    kind: 'sticker',
    imgId: overrides.imgId,
    x: 180,
    y: 260,
    w: overrides.w ?? 160,
    h: overrides.h ?? 160,
    rot: 0,
    scale: overrides.scale ?? 1,
    comment: overrides.comment,
    decorative: overrides.decorative,
  }
}

function makeTip(text: string, id = 'tip_1'): TipItem {
  return {
    id,
    kind: 'tip',
    x: 180,
    y: 420,
    rot: 0,
    scale: 1,
    text,
    style: 'bubble',
    color: '#f6b8ae',
  }
}

function makePage(date: string, items: Page['items'], overrides?: Partial<Page>): Page {
  return {
    date,
    paper: overrides?.paper ?? 'grid',
    weather: overrides?.weather ?? 'sunny',
    mood: overrides?.mood ?? 'happy',
    items,
    updatedAt: overrides?.updatedAt ?? 1_700_000_000_000,
  }
}

function makeMeta(imgId: string, overrides?: Partial<StickerMeta>): StickerMeta {
  return {
    imgId,
    w: 512,
    h: 512,
    createdAt: 1_700_000_000_000,
    ...overrides,
  }
}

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

function createMockNativeController(opts?: {
  cachedKeys?: string[]
  missingImgIds?: Set<string>
  thumbs?: Map<string, Blob>
}) {
  const syncedPayloads: WidgetSyncState[] = []
  let cachedKeysOnDisk = [...(opts?.cachedKeys ?? [])]

  const getImage = vi.fn(async (id: string) => {
    if (opts?.missingImgIds?.has(id)) return null
    return new Blob([`img:${id}`], { type: 'image/webp' })
  })
  const getThumb = vi.fn(async (date: string) => opts?.thumbs?.get(date) ?? null)
  const encodeAsset = vi.fn(async (blob: Blob, kind: 'sticker' | 'page') => ({
    format: (kind === 'sticker' ? 'webp' : 'jpeg') as 'webp' | 'jpeg',
    base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
  }))
  const getCachedAssetKeys = vi.fn(async () => [...cachedKeysOnDisk])
  const syncState = vi.fn(async (state: WidgetSyncState) => {
    syncedPayloads.push(structuredClone(state))
    cachedKeysOnDisk = state.privacyLocked ? [] : [...state.keepAssetKeys]
    return { ok: true, cachedAssetKeys: [...cachedKeysOnDisk] }
  })

  const ctrl = createWidgetSyncController({
    isAndroidNative: () => true,
    getImage,
    getThumb,
    encodeAsset,
    getCachedAssetKeys,
    syncState,
  })

  return { ctrl, syncedPayloads, getImage, getThumb, encodeAsset, getCachedAssetKeys, syncState }
}

describe('widget deep-link parsing and atomic listener', () => {
  it('validates strict YYYY-MM-DD calendar dates', () => {
    expect(isValidDateKey('2026-11-28')).toBe(true)
    expect(isValidDateKey('2024-02-29')).toBe(true)
    expect(isValidDateKey('2026-02-29')).toBe(false)
    expect(isValidDateKey('2026-13-01')).toBe(false)
    expect(isValidDateKey('2026-00-10')).toBe(false)
    expect(isValidDateKey('2026-1-5')).toBe(false)
    expect(isValidDateKey('2026/11/28')).toBe(false)
    expect(isValidDateKey('')).toBe(false)
    expect(isValidDateKey(null)).toBe(false)
  })

  it('parses legacy strings, v2 structured openDate, and stickers deep links', () => {
    expect(parseWidgetDeepLink('capture')).toEqual({ action: 'capture' })
    expect(parseWidgetDeepLink('today')).toEqual({ action: 'today' })
    expect(parseWidgetDeepLink('stickers')).toEqual({ action: 'stickers' })
    expect(parseWidgetDeepLink({ action: 'capture' })).toEqual({ action: 'capture' })
    expect(parseWidgetDeepLink({ action: 'today' })).toEqual({ action: 'today' })
    expect(parseWidgetDeepLink({ action: 'stickers' })).toEqual({ action: 'stickers' })
    expect(parseWidgetDeepLink({ action: 'openDate', date: '2025-11-14' })).toEqual({
      action: 'openDate',
      date: '2025-11-14',
    })

    // Invalid payloads rejected safely
    expect(parseWidgetDeepLink({ action: 'openDate' })).toBeNull()
    expect(parseWidgetDeepLink({ action: 'openDate', date: '2025-02-31' })).toBeNull()
    expect(parseWidgetDeepLink({ action: 'openDate', date: '../etc/passwd' })).toBeNull()
    expect(parseWidgetDeepLink({ action: 'unknown' })).toBeNull()
    expect(parseWidgetDeepLink('openDate')).toBeNull()
    expect(parseWidgetDeepLink(undefined)).toBeNull()
  })

  it('consumes cold-start buffer atomically and prevents duplicate delivery across remounts', () => {
    const listeners = new Map<string, Set<(ev: Event) => void>>()
    const fakeWindow: Record<string, unknown> = {
      __PICKDAY_WIDGET_ACTION__: { action: 'openDate', date: '2026-11-14' },
      addEventListener(type: string, fn: (ev: Event) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener(type: string, fn: (ev: Event) => void) {
        listeners.get(type)?.delete(fn)
      },
      dispatchEvent(ev: { type: string; detail?: unknown }) {
        for (const fn of listeners.get(ev.type) ?? []) {
          fn(ev as unknown as Event)
        }
        return true
      },
    }

    const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true })

    try {
      const received: WidgetDeepLink[] = []
      const unsub1 = listenWidgetAction((link) => received.push(link))
      expect(received).toEqual([{ action: 'openDate', date: '2026-11-14' }])
      expect(fakeWindow.__PICKDAY_WIDGET_ACTION__).toBeUndefined()

      // Remounting (e.g. StrictMode) must NOT replay the consumed cold-start action
      unsub1()
      const unsub2 = listenWidgetAction((link) => received.push(link))
      expect(received).toHaveLength(1)

      // Warm-start event sets global + dispatches CustomEvent: delivered once and cleared atomically
      const warmPayload = { action: 'stickers' }
      fakeWindow.__PICKDAY_WIDGET_ACTION__ = warmPayload
      ;(fakeWindow.dispatchEvent as (ev: { type: string; detail: unknown }) => void)({
        type: 'pickday:widget-action',
        detail: warmPayload,
      })
      expect(received).toEqual([
        { action: 'openDate', date: '2026-11-14' },
        { action: 'stickers' },
      ])
      expect(fakeWindow.__PICKDAY_WIDGET_ACTION__).toBeUndefined()

      unsub2()
    } finally {
      if (origWindow) {
        Object.defineProperty(globalThis, 'window', origWindow)
      } else {
        delete (globalThis as Record<string, unknown>).window
      }
    }
  })
})

describe('privacy-lock subscribeLockChange', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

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

  it('notifies subscribers immediately on enable, timeout update, and disable', async () => {
    const events: boolean[] = []
    const unsub = subscribeLockChange((cfg) => events.push(cfg.enabled))
    const unsubThrowing = subscribeLockChange(() => {
      throw new Error('boom')
    })

    await setupPin('2580', 5)
    setAutoLockMinutes(1)
    await disableLock('2580')

    unsub()
    unsubThrowing()
    await setupPin('1357', 5)

    expect(events).toEqual([true, true, false])
  })
})

describe('widget-sync pure state & V2 sticker-first selection builders', () => {
  it('sanitizes multiline snippets, Unicode emoji, labels, base64, and asset keys', () => {
    expect(normalizeSnippet('  第一行\r\n第二行\t  第三行  ')).toBe('第一行 第二行 第三行')

    const longEmoji = '☕'.repeat(80)
    const clamped = normalizeSnippet(longEmoji)
    expect(Array.from(clamped).length).toBe(72)
    expect(clamped.endsWith('…')).toBe(true)

    expect(normalizeStickerLabel('   焦糖海盐拿铁咖啡加厚奶盖特调饮品   ')).toBe('焦糖海盐拿铁咖啡加厚奶盖特调饮品')
    const longLabel = normalizeStickerLabel('   焦糖海盐拿铁咖啡加厚奶盖特调饮品特大杯   ')
    expect(longLabel).toBe('焦糖海盐拿铁咖啡加厚奶盖特调饮…')
    expect(Array.from(longLabel ?? '').length).toBe(16)
    expect(normalizeStickerLabel('   ')).toBeUndefined()

    expect(bytesToBase64(new Uint8Array([80, 105, 99, 107, 100, 97, 121]))).toBe('UGlja2RheQ==')

    const k1 = safeStickerVisualKey('builtin:plaid-tape/中文?id=1')
    const k2 = safePageVisualKey('2026-11-28', 1732752000123)
    expect(k1).toMatch(/^[a-zA-Z0-9._-]{1,64}$/)
    expect(k2).toMatch(/^[a-zA-Z0-9._-]{1,64}$/)
    expect(k2).toBe('pg_2026-11-28_1732752000123')
  })

  it('produces clean First-Time Empty state when there are 0 non-empty pages and 0 user stickers', () => {
    const blankPage = makePage('2026-11-28', [])
    const builtinOnlyLib = [makeMeta('builtin:plaid-tape', { builtin: true, decorative: true, label: '暖橘格纹胶带' })]
    const plan = buildWidgetSyncPlan({
      pages: [blankPage],
      library: builtinOnlyLib,
      privacyLocked: false,
      today: '2026-11-28',
    })

    expect(plan.state).toEqual({
      schemaVersion: 2,
      syncedDate: '2026-11-28',
      privacyLocked: false,
      streak: 0,
      totalPages: 0,
      todayRecorded: false,
      todaySnippet: '',
      todayCard: null,
      memories: [],
      deck: [],
      userStickerCount: 0,
      recent7Days: [
        { date: '2026-11-22', recorded: false },
        { date: '2026-11-23', recorded: false },
        { date: '2026-11-24', recorded: false },
        { date: '2026-11-25', recorded: false },
        { date: '2026-11-26', recorded: false },
        { date: '2026-11-27', recorded: false },
        { date: '2026-11-28', recorded: false },
      ],
      assets: [],
      keepAssetKeys: [],
    })
  })

  it('orders visual candidates: commented main sticker > larger main sticker > page thumb > deco sticker', () => {
    const lib = [
      makeMeta('stk_small_comment', { label: '冰美式' }),
      makeMeta('stk_big_plain', { label: '面包' }),
      makeMeta('builtin:plaid-tape', { builtin: true, decorative: true, label: '暖橘格纹胶带' }),
    ]
    const page = makePage('2026-11-28', [
      makeSticker({ imgId: 'builtin:plaid-tape', w: 300, h: 300, decorative: true }),
      makeSticker({ imgId: 'stk_big_plain', w: 260, h: 260 }),
      makeSticker({ imgId: 'stk_small_comment', w: 120, h: 120, comment: '微苦回甘' }),
    ])

    const libMap = new Map(lib.map((m) => [m.imgId, m]))
    const cands = getPageVisualCandidates(page, libMap)

    expect(cands.map((c) => `${c.priority}:${c.visualKind}:${'imgId' in c ? c.imgId : c.date}`)).toEqual([
      '1:sticker:stk_small_comment',
      '1:sticker:stk_big_plain',
      '2:page:2026-11-28',
      '3:sticker:builtin:plaid-tape',
    ])
    expect(extractPageSnippet(page, libMap)).toBe('微苦回甘')
  })

  it('falls back snippet extraction to tip text and empty string when no text exists', () => {
    const tipPage = makePage('2026-11-28', [makeSticker({ imgId: 's1' }), makeTip('下午三点的阳光\n刚刚好')])
    expect(extractPageSnippet(tipPage)).toBe('下午三点的阳光 刚刚好')

    const noTextPage = makePage('2026-11-28', [makeSticker({ imgId: 's1' })])
    expect(extractPageSnippet(noTextPage)).toBe('')
  })

  it('strictly prioritizes real-sticker memories (Anniv w/ sticker > sticker+comment > sticker-only > text-only)', () => {
    const pages: Page[] = [
      // Text-only anniversary should lose to sticker anniversary and real-sticker memories
      makePage('2023-11-28', [makeTip('三年前纯文字日记')]),
      // Sticker anniversary (2 years ago) -> #1
      makePage('2024-11-28', [makeSticker({ imgId: 'ann_stk', comment: '两年前的初雪' })], { weather: 'snowy' }),
      // Sticker + comment -> Tier 2
      makePage('2026-11-27', [makeSticker({ imgId: 'u1', comment: '昨天的猫' })], { mood: 'loved' }),
      // Sticker only (no comment) -> Tier 3 (must still beat text-only pages!)
      makePage('2026-11-26', [makeSticker({ imgId: 'u2' })], { mood: 'happy' }),
      // Text only -> Tier 4
      makePage('2026-11-25', [makeTip('纯文字页')]),
      // Future page -> excluded
      makePage('2026-12-05', [makeSticker({ imgId: 'fut1', comment: '未来页' })]),
    ]

    expect(computeWidgetStreak(pages, '2026-11-28')).toBe(3)

    const byDate = new Map(pages.map((p) => [p.date, p]))
    const dots = buildRecent7Days(byDate, '2026-11-28')
    expect(dots).toHaveLength(7)
    expect(dots[0].date).toBe('2026-11-22')
    expect(dots[5]).toEqual({ date: '2026-11-27', recorded: true, mood: 'loved' })
    expect(dots[6]).toEqual({ date: '2026-11-28', recorded: false })

    const selected = selectMemoryPages(pages, [], '2026-11-28', MAX_WIDGET_MEMORIES)
    expect(selected.map((e) => e.page.date)).toEqual([
      '2024-11-28', // Anniv w/ sticker
      '2026-11-27', // Sticker + comment
      '2026-11-26', // Sticker only
      '2023-11-28', // Anniv text-only
      '2026-11-25', // Text-only
    ])
    expect(selected[0].isAnniversary).toBe(true)
    expect(selected[0].yearsAgo).toBe(2)
  })

  it('completely redacts personal data including deck when privacyLocked is true', () => {
    const pages = [
      makePage('2026-11-28', [makeSticker({ imgId: 'secret_img', comment: '私密心事' })], { mood: 'sad' }),
      makePage('2026-11-27', [makeSticker({ imgId: 'old_img', comment: '昨天秘密' })], { mood: 'loved' }),
    ]
    const plan = buildWidgetSyncPlan({
      pages,
      library: [makeMeta('secret_img', { label: '秘密对象' })],
      privacyLocked: true,
      today: '2026-11-28',
    })

    expect(plan.state.privacyLocked).toBe(true)
    expect(plan.state.streak).toBe(2)
    expect(plan.state.totalPages).toBe(2)
    expect(plan.state.userStickerCount).toBe(2)
    expect(plan.state.todayRecorded).toBe(true)
    expect(plan.state.todaySnippet).toBe('')
    expect(plan.state.todayCard).toBeNull()
    expect(plan.state.memories).toEqual([])
    expect(plan.state.deck).toEqual([])
    expect(plan.state.recent7Days).toEqual([])
    expect(plan.state.assets).toEqual([])
    expect(plan.state.keepAssetKeys).toEqual([])
  })

  it('does not invent mood or weather on unmarked days and standalone stickers', () => {
    const today = '2026-11-28'
    const page = makePage(today, [makeSticker({ imgId: 'today' })], { mood: 'unknown', weather: 'unknown' })
    const study = buildWidgetSyncPlan({ pages: [page], today, privacyLocked: false, library: [makeMeta('today')] })
    expect(study.state.recent7Days.at(-1)).toEqual({ date: today, recorded: true })
    expect(study.state.todayCard).toMatchObject({ weather: 'unknown', mood: 'unknown' })
    const gallery = buildWidgetSyncPlan({ pages: [], today, privacyLocked: false, library: [makeMeta('old')] })
    expect(gallery.deckSlots[0].card).toMatchObject({ weather: 'unknown', mood: 'unknown' })
  })
})

describe('V2 Sticker-First Deck, Collage, Library Enrichment & 14-Asset Budget', () => {
  it('Case A: rotates Today multi-sticker heroes + 1-3 collageKeys and appends past sticker memories', async () => {
    const { ctrl, syncedPayloads } = createMockNativeController()
    const pages = [
      makePage('2026-11-28', [
        makeSticker({ imgId: 't_latte', w: 180, h: 180, comment: '早安桂花拿铁' }),
        makeSticker({ imgId: 't_croissant', w: 160, h: 160, comment: '酥脆可颂' }),
        makeSticker({ imgId: 't_cat', w: 220, h: 220 }),
        makeSticker({ imgId: 'builtin:plaid-tape', w: 300, h: 300, decorative: true }),
      ]),
      makePage('2026-11-20', [
        makeSticker({ imgId: 'm_book', w: 170, h: 170, comment: '周末书店' }),
        makeSticker({ imgId: 'm_tea', w: 150, h: 150 }),
      ]),
    ]
    const library = [
      makeMeta('t_latte', { label: '桂花拿铁' }),
      makeMeta('t_croissant', { label: '可颂' }),
      makeMeta('t_cat', { label: '橘猫' }),
      makeMeta('m_book', { label: '旧书' }),
      makeMeta('m_tea', { label: '煎茶' }),
    ]

    await ctrl.syncNow({ pages, library, privacyLocked: false, today: '2026-11-28' })

    const s = syncedPayloads[0]
    const deck = s.deck ?? []
    expect(deck).toHaveLength(5)

    const kLatte = safeStickerVisualKey('t_latte')
    const kCroissant = safeStickerVisualKey('t_croissant')
    const kCat = safeStickerVisualKey('t_cat')
    const kBook = safeStickerVisualKey('m_book')
    const kTea = safeStickerVisualKey('m_tea')

    // deck[0..2]: Today's 3 stickers rotated as hero with their own comment, label & foreground collage order
    expect(deck[0]).toMatchObject({
      date: '2026-11-28',
      source: 'today',
      hasUserSticker: true,
      snippet: '早安桂花拿铁',
      stickerLabel: '桂花拿铁',
      visualKey: kLatte,
      visualKind: 'sticker',
      collageKeys: [kLatte, kCroissant, kCat],
    })
    expect(deck[1]).toMatchObject({
      date: '2026-11-28',
      source: 'today',
      hasUserSticker: true,
      snippet: '酥脆可颂',
      stickerLabel: '可颂',
      visualKey: kCroissant,
      collageKeys: [kCroissant, kCat, kLatte],
    })
    expect(deck[2]).toMatchObject({
      date: '2026-11-28',
      source: 'today',
      hasUserSticker: true,
      stickerLabel: '橘猫',
      visualKey: kCat,
      collageKeys: [kCat, kLatte, kCroissant],
    })

    // deck[3]: Past sticker memory with its 2-sticker collage
    expect(deck[3]).toMatchObject({
      date: '2026-11-20',
      source: 'memory',
      hasUserSticker: true,
      snippet: '周末书店',
      visualKey: kBook,
      collageKeys: [kBook, kTea],
    })

    // deck[4]: Remaining library sticker (m_tea) enriched into deck so 2x2 can also showcase it
    expect(deck[4]).toMatchObject({
      date: '2026-11-20',
      source: 'library',
      hasUserSticker: true,
      stickerLabel: '煎茶',
      visualKey: kTea,
    })

    expect(s.todayCard).toEqual(deck[0])
    expect(s.memories).toEqual([deck[3], deck[4]])
    expect(s.userStickerCount).toBe(5)
  })

  it('deduplicates deck cards when a corrupt Today sticker falls back to its sibling sticker', async () => {
    const { ctrl, syncedPayloads } = createMockNativeController({
      missingImgIds: new Set(['t_broken']),
    })
    const pages = [
      makePage('2026-11-28', [
        makeSticker({ imgId: 't_broken', comment: '损坏图' }),
        makeSticker({ imgId: 't_good', comment: '完好图' }),
      ]),
    ]
    const library = [makeMeta('t_broken', { label: '坏图' }), makeMeta('t_good', { label: '完好贴纸' })]

    await ctrl.syncNow({ pages, library, privacyLocked: false, today: '2026-11-28' })

    const deck = syncedPayloads[0].deck ?? []
    expect(deck).toHaveLength(1)
    expect(deck[0]).toMatchObject({
      source: 'today',
      visualKey: safeStickerVisualKey('t_good'),
      stickerLabel: '完好贴纸',
      collageKeys: [safeStickerVisualKey('t_good')],
    })
  })

  it('Case B: when Today has only text/doodles, promotes real past stickers and enriches from personal library', async () => {
    const { ctrl, syncedPayloads } = createMockNativeController()
    const pages = [
      makePage('2026-11-28', [makeTip('今天只写了一段心情')]),
      makePage('2026-11-21', [makeSticker({ imgId: 'past_mug', comment: '陶瓷杯' })]),
      makePage('2026-11-18', [makeTip('纯文字旧页不应抢在实拍贴纸之前')]),
    ]
    const library = [
      makeMeta('past_mug', { label: '陶瓷杯', createdAt: 100 }),
      makeMeta('lib_donut', { label: '甜甜圈', createdAt: 300 }),
      makeMeta('lib_camera', { label: '胶片机', createdAt: 200 }),
      makeMeta('builtin:wax-seal', { builtin: true, decorative: true, label: '火漆章', createdAt: 999 }),
    ]

    await ctrl.syncNow({ pages, library, privacyLocked: false, today: '2026-11-28' })

    const s = syncedPayloads[0]
    const deck = s.deck ?? []
    expect(s.todayRecorded).toBe(true)
    expect(s.userStickerCount).toBe(3)
    expect(deck).toHaveLength(3)

    // deck[0]: Past page with real sticker
    expect(deck[0]).toMatchObject({
      date: '2026-11-21',
      source: 'memory',
      hasUserSticker: true,
      visualKey: safeStickerVisualKey('past_mug'),
      collageKeys: [safeStickerVisualKey('past_mug')],
    })

    // deck[1..2]: Personal library stickers bundled into multi-sticker collages, date="" for unpasted
    const kDonut = safeStickerVisualKey('lib_donut')
    const kCamera = safeStickerVisualKey('lib_camera')
    expect(deck[1]).toMatchObject({
      date: '',
      source: 'library',
      hasUserSticker: true,
      stickerLabel: '甜甜圈',
      visualKey: kDonut,
      collageKeys: [kDonut, kCamera],
    })
    expect(deck[2]).toMatchObject({
      date: '',
      source: 'library',
      hasUserSticker: true,
      stickerLabel: '胶片机',
      visualKey: kCamera,
      collageKeys: [kCamera, kDonut],
    })
    // Text-only past page must NOT crowd out real stickers
    expect(deck.some((c) => c.date === '2026-11-18')).toBe(false)
  })

  it('Case B: falls back purely to personal library stickers even when totalPages === 0', async () => {
    const { ctrl, syncedPayloads } = createMockNativeController()
    const library = [
      makeMeta('lib_1', { label: '冰美式', createdAt: 100 }),
      makeMeta('lib_2', { label: '草莓蛋糕', createdAt: 300 }),
      makeMeta('lib_3', { label: '手冲壶', createdAt: 200 }),
    ]

    await ctrl.syncNow({ pages: [], library, privacyLocked: false, today: '2026-11-28' })

    const s = syncedPayloads[0]
    expect(s.totalPages).toBe(0)
    expect(s.userStickerCount).toBe(3)
    expect(s.deck).toHaveLength(3)
    // Newest library sticker first
    expect(s.deck?.[0]).toMatchObject({
      date: '',
      source: 'library',
      hasUserSticker: true,
      stickerLabel: '草莓蛋糕',
      visualKey: safeStickerVisualKey('lib_2'),
      collageKeys: [safeStickerVisualKey('lib_2'), safeStickerVisualKey('lib_3'), safeStickerVisualKey('lib_1')],
    })
  })

  it('ranks frequent "常客" library stickers ahead of unused ones and links their latest page date', async () => {
    const { ctrl, syncedPayloads } = createMockNativeController()
    // Frequent sticker used on 2 pages (not in deck heroes because today has 3 different stickers? Use Case B with >0 freq)
    // Make past pages only have 1 page with freq_cat? Wait: to keep freq_cat eligible for library slot,
    // put freq_cat as secondary sticker on 2 pages while another sticker is hero on those pages!
    const pages = [
      makePage('2026-11-27', [
        makeSticker({ imgId: 'hero_1', comment: '主角1' }),
        makeSticker({ imgId: 'freq_cat', w: 80, h: 80 }),
      ]),
      makePage('2026-11-26', [
        makeSticker({ imgId: 'hero_2', comment: '主角2' }),
        makeSticker({ imgId: 'freq_cat', w: 80, h: 80 }),
      ]),
    ]
    const library = [
      makeMeta('hero_1', { createdAt: 500 }),
      makeMeta('hero_2', { createdAt: 400 }),
      makeMeta('freq_cat', { label: '常客小猫', createdAt: 100 }),
      makeMeta('unpasted_new', { label: '新贴纸', createdAt: 900 }),
    ]

    await ctrl.syncNow({ pages, library, privacyLocked: false, today: '2026-11-28' })

    const deck = syncedPayloads[0].deck ?? []
    const libCards = deck.filter((c) => c.source === 'library')
    expect(libCards).toHaveLength(2)
    // freq_cat (used 2x) ranks ahead of unpasted_new (used 0x) and links to latest page 2026-11-27
    expect(libCards[0]).toMatchObject({
      source: 'library',
      date: '2026-11-27',
      stickerLabel: '常客小猫',
      visualKey: safeStickerVisualKey('freq_cat'),
    })
    expect(libCards[1]).toMatchObject({
      source: 'library',
      date: '',
      stickerLabel: '新贴纸',
      visualKey: safeStickerVisualKey('unpasted_new'),
    })
  })

  it('enforces MAX_UNIQUE_ASSETS = 14 prioritizing every deck primary visualKey before deck[0..3] collage companions', async () => {
    const { ctrl, syncedPayloads } = createMockNativeController()

    // 8 past pages, EACH with 3 unique user stickers = 24 unique stickers total (> 14 budget!)
    const pages: Page[] = []
    for (let i = 1; i <= 8; i++) {
      const dd = String(20 - i).padStart(2, '0')
      pages.push(
        makePage(`2026-11-${dd}`, [
          makeSticker({ imgId: `p${i}_a`, comment: `第${i}天主贴纸` }),
          makeSticker({ imgId: `p${i}_b`, w: 150, h: 150 }),
          makeSticker({ imgId: `p${i}_c`, w: 140, h: 140 }),
        ]),
      )
    }

    await ctrl.syncNow({ pages, library: [], privacyLocked: false, today: '2026-11-28' })

    const s = syncedPayloads[0]
    const deck = s.deck ?? []
    expect(deck).toHaveLength(MAX_WIDGET_DECK)
    expect(s.keepAssetKeys.length).toBeLessThanOrEqual(MAX_UNIQUE_ASSETS)
    expect(s.keepAssetKeys.length).toBe(MAX_UNIQUE_ASSETS)
    expect(s.assets?.length).toBeLessThanOrEqual(MAX_UNIQUE_ASSETS)

    // Pass 1 guarantee: EVERY ONE of the 8 deck cards must have its primary visualKey cached!
    const keepSet = new Set(s.keepAssetKeys)
    for (const card of deck) {
      expect(card.visualKey).toBeTruthy()
      expect(keepSet.has(card.visualKey!)).toBe(true)
      expect(card.collageKeys?.[0]).toBe(card.visualKey)
      for (const ck of card.collageKeys ?? []) {
        expect(keepSet.has(ck)).toBe(true)
      }
    }

    // Pass 2 guarantee: with 8 primaries + 6 remaining slots, deck[0..2] each get full 3-sticker collages (2 companions × 3 = 6)!
    expect(deck[0].collageKeys).toHaveLength(3)
    expect(deck[1].collageKeys).toHaveLength(3)
    expect(deck[2].collageKeys).toHaveLength(3)
    // Later cards degrade cleanly to 1-sticker hero without breaking the 14-asset cap
    expect(deck[4].collageKeys).toHaveLength(1)
    expect(deck[7].collageKeys).toHaveLength(1)
  })
})

describe('createWidgetSyncController (incremental cache, fallbacks, privacy round-trip, Web no-op)', () => {
  it('is a zero-work no-op on Web/PWA platforms', async () => {
    const getImage = vi.fn()
    const getThumb = vi.fn()
    const encodeAsset = vi.fn()
    const getCachedAssetKeys = vi.fn()
    const syncState = vi.fn()

    const ctrl = createWidgetSyncController({
      isAndroidNative: () => false,
      getImage,
      getThumb,
      encodeAsset,
      getCachedAssetKeys,
      syncState,
    })

    const pages = [makePage('2026-11-28', [makeSticker({ imgId: 's1', comment: 'hello' })])]
    ctrl.schedule({ pages, library: [], privacyLocked: false, today: '2026-11-28' }, { immediate: true })
    const synced = await ctrl.syncNow({ pages, library: [], privacyLocked: false, today: '2026-11-28' })

    expect(synced).toBe(false)
    expect(getCachedAssetKeys).not.toHaveBeenCalled()
    expect(getImage).not.toHaveBeenCalled()
    expect(getThumb).not.toHaveBeenCalled()
    expect(encodeAsset).not.toHaveBeenCalled()
    expect(syncState).not.toHaveBeenCalled()
  })

  it('uploads only uncached assets, deduplicates identical syncs, and skips re-upload on comment edit', async () => {
    const cachedKey = safeStickerVisualKey('cached_stk')
    const newKey = safeStickerVisualKey('new_stk')
    const { ctrl, syncedPayloads, getImage, getCachedAssetKeys, syncState } = createMockNativeController({
      cachedKeys: [cachedKey],
    })

    const pages = [
      makePage('2026-11-28', [makeSticker({ imgId: 'new_stk', comment: '早安拿铁' })]),
      makePage('2026-11-27', [makeSticker({ imgId: 'cached_stk', comment: '昨天散步' })]),
      makePage('2026-11-26', [makeSticker({ imgId: 'new_stk', comment: '同款杯子' })]),
    ]

    expect(await ctrl.syncNow({ pages, library: [], privacyLocked: false, today: '2026-11-28' })).toBe(true)
    expect(getCachedAssetKeys).toHaveBeenCalledTimes(1)
    expect(getImage).toHaveBeenCalledTimes(1)
    expect(getImage).toHaveBeenCalledWith('new_stk')
    expect(syncedPayloads[0].assets?.map((a) => a.key)).toEqual([newKey])
    expect(syncedPayloads[0].keepAssetKeys).toEqual([newKey, cachedKey])
    expect(syncedPayloads[0].todayCard?.visualKey).toBe(newKey)
    expect(syncedPayloads[0].memories.find((m) => m.date === '2026-11-27')?.visualKey).toBe(cachedKey)

    // Identical state: completely skipped
    expect(await ctrl.syncNow({ pages, library: [], privacyLocked: false, today: '2026-11-28' })).toBe(false)
    expect(syncState).toHaveBeenCalledTimes(1)

    // Editing comment on today's sticker: syncs new text with ZERO image re-uploads
    const editedPages = [
      makePage('2026-11-28', [makeSticker({ imgId: 'new_stk', comment: '改了一句更温柔的评语' })]),
      pages[1],
      pages[2],
    ]
    expect(await ctrl.syncNow({ pages: editedPages, library: [], privacyLocked: false, today: '2026-11-28' })).toBe(
      true,
    )
    expect(syncState).toHaveBeenCalledTimes(2)
    expect(getImage).toHaveBeenCalledTimes(1)
    expect(syncedPayloads[1].assets).toEqual([])
    expect(syncedPayloads[1].todayCard?.snippet).toBe('改了一句更温柔的评语')
  })

  it('gracefully falls back P1 missing sticker -> P2 page thumb -> P4 text-only without dangling visualKey', async () => {
    const thumbs = new Map([['2026-11-28', new Blob(['thumb-bytes'], { type: 'image/jpeg' })]])
    const { ctrl, syncedPayloads } = createMockNativeController({
      missingImgIds: new Set(['broken_1', 'builtin:wax-seal']),
      thumbs,
    })

    const pages = [
      makePage('2026-11-28', [makeSticker({ imgId: 'broken_1', comment: '有缩略图兜底' })], { updatedAt: 999 }),
      makePage('2026-11-27', [makeSticker({ imgId: 'builtin:wax-seal', decorative: true })]),
      makePage('2026-11-26', [makeTip('纯文字无图页')]),
    ]

    await ctrl.syncNow({ pages, library: [], privacyLocked: false, today: '2026-11-28' })

    expect(syncedPayloads).toHaveLength(1)
    expect(syncedPayloads[0].todayCard?.visualKind).toBe('page')
    expect(syncedPayloads[0].todayCard?.visualKey).toBe('pg_2026-11-28_999')
    expect(syncedPayloads[0].todayCard?.hasUserSticker).toBe(false)
    expect(syncedPayloads[0].todayCard?.collageKeys).toBeUndefined()
    expect(syncedPayloads[0].keepAssetKeys).toEqual(['pg_2026-11-28_999'])
  })

  it('uses P3 decorative sticker when 0 real user stickers and no cached thumb exist', async () => {
    const decoKey = safeStickerVisualKey('builtin:pressed-daisy')
    const { ctrl, syncedPayloads } = createMockNativeController()

    const pages = [makePage('2026-11-28', [makeSticker({ imgId: 'builtin:pressed-daisy', decorative: true })])]
    await ctrl.syncNow({
      pages,
      library: [makeMeta('builtin:pressed-daisy', { builtin: true, decorative: true, label: '小雏菊压花' })],
      privacyLocked: false,
      today: '2026-11-28',
    })

    expect(syncedPayloads).toHaveLength(1)
    expect(syncedPayloads[0].todayCard?.visualKind).toBe('sticker')
    expect(syncedPayloads[0].todayCard?.visualKey).toBe(decoKey)
    expect(syncedPayloads[0].todayCard?.hasUserSticker).toBe(false)
    expect(syncedPayloads[0].todayCard?.stickerLabel).toBe('小雏菊压花')
    expect(syncedPayloads[0].keepAssetKeys).toEqual([decoKey])
  })

  it('clears losing first sticker label when winning P1 hero sticker is unlabeled (both upload and cache-hit)', async () => {
    const heroKey = safeStickerVisualKey('stk_hero_unlabeled')
    const { ctrl, syncedPayloads } = createMockNativeController()

    const pages = [
      makePage('2026-11-28', [
        makeSticker({ imgId: 'stk_first_labeled', w: 200, h: 200 }),
        makeSticker({ imgId: 'stk_hero_unlabeled', w: 150, h: 150, comment: '真正的主角贴纸' }),
      ]),
    ]
    const library = [makeMeta('stk_first_labeled', { label: '错误标签咖啡' }), makeMeta('stk_hero_unlabeled')]

    await ctrl.syncNow({ pages, library, privacyLocked: false, today: '2026-11-28' })
    expect(syncedPayloads[0].todayCard?.visualKey).toBe(heroKey)
    expect(syncedPayloads[0].todayCard?.stickerLabel).toBeUndefined()

    const editedPages = [
      makePage('2026-11-28', [
        makeSticker({ imgId: 'stk_first_labeled', w: 200, h: 200 }),
        makeSticker({ imgId: 'stk_hero_unlabeled', w: 150, h: 150, comment: '更新后的主角评语' }),
      ]),
    ]
    await ctrl.syncNow({ pages: editedPages, library, privacyLocked: false, today: '2026-11-28' })
    expect(syncedPayloads[1].todayCard?.visualKey).toBe(heroKey)
    expect(syncedPayloads[1].todayCard?.stickerLabel).toBeUndefined()
  })

  it('handles privacy lock false -> true -> false round-trip and aborts stale in-flight unlocked sync', async () => {
    let nativeDiskKeys = new Set<string>()
    const syncedPayloads: WidgetSyncState[] = []

    let resolveSlowImage: ((b: Blob | null) => void) | null = null
    let slowOnce = true

    const getImage = vi.fn((id: string) => {
      if (slowOnce) {
        slowOnce = false
        return new Promise<Blob | null>((resolve) => {
          resolveSlowImage = resolve
        })
      }
      return Promise.resolve(new Blob([`fresh:${id}`], { type: 'image/webp' }))
    })

    const ctrl = createWidgetSyncController({
      isAndroidNative: () => true,
      getImage,
      getThumb: vi.fn(async () => null),
      encodeAsset: vi.fn(async (blob: Blob) => ({
        format: 'webp' as const,
        base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
      })),
      getCachedAssetKeys: vi.fn(async () => Array.from(nativeDiskKeys)),
      syncState: vi.fn(async (state: WidgetSyncState) => {
        syncedPayloads.push(structuredClone(state))
        if (state.privacyLocked) {
          nativeDiskKeys = new Set()
        } else {
          nativeDiskKeys = new Set(state.keepAssetKeys)
        }
        return { ok: true, cachedAssetKeys: Array.from(nativeDiskKeys) }
      }),
    })

    const pages = [makePage('2026-11-28', [makeSticker({ imgId: 'hero_1', comment: '私密日记' })])]
    const heroKey = safeStickerVisualKey('hero_1')

    const staleUnlockedPromise = ctrl.syncNow({ pages, library: [], privacyLocked: false, today: '2026-11-28' })
    await Promise.resolve()
    await Promise.resolve()

    ctrl.schedule({ pages, library: [], privacyLocked: true, today: '2026-11-28' }, { immediate: true })
    await Promise.resolve()
    await Promise.resolve()

    resolveSlowImage?.(new Blob(['stale'], { type: 'image/webp' }))
    expect(await staleUnlockedPromise).toBe(false)

    expect(syncedPayloads).toHaveLength(1)
    expect(syncedPayloads[0].privacyLocked).toBe(true)
    expect(syncedPayloads[0].todayCard).toBeNull()
    expect(syncedPayloads[0].deck).toEqual([])
    expect(syncedPayloads[0].assets).toEqual([])
    expect(syncedPayloads[0].keepAssetKeys).toEqual([])

    ctrl.schedule({ pages, library: [], privacyLocked: false, today: '2026-11-28' }, { immediate: true })
    await vi.waitFor(() => {
      expect(syncedPayloads).toHaveLength(2)
    })

    expect(syncedPayloads[1].privacyLocked).toBe(false)
    expect(syncedPayloads[1].deck?.[0]?.visualKey).toBe(heroKey)
    expect(syncedPayloads[1].deck?.[0]?.collageKeys).toEqual([heroKey])
    expect(syncedPayloads[1].assets?.map((a) => a.key)).toEqual([heroKey])
    expect(syncedPayloads[1].keepAssetKeys).toEqual([heroKey])
  })

  it('debounces rapid edits into one idle sync', async () => {
    vi.useFakeTimers()
    try {
      const syncState = vi.fn(async (state: WidgetSyncState) => ({
        ok: true,
        cachedAssetKeys: state.keepAssetKeys,
      }))
      const ctrl = createWidgetSyncController({
        isAndroidNative: () => true,
        getImage: vi.fn(async () => null),
        getThumb: vi.fn(async () => null),
        encodeAsset: vi.fn(async () => null),
        getCachedAssetKeys: vi.fn(async () => []),
        syncState,
        debounceMs: 300,
        scheduleIdle: (fn) => {
          const id = setTimeout(fn, 10)
          return () => clearTimeout(id)
        },
      })

      ctrl.schedule({ pages: [makePage('2026-11-28', [makeTip('v1')])], library: [], privacyLocked: false, today: '2026-11-28' })
      vi.advanceTimersByTime(150)
      ctrl.schedule({ pages: [makePage('2026-11-28', [makeTip('v2')])], library: [], privacyLocked: false, today: '2026-11-28' })
      vi.advanceTimersByTime(150)
      ctrl.schedule({ pages: [makePage('2026-11-28', [makeTip('v3')])], library: [], privacyLocked: false, today: '2026-11-28' })

      expect(syncState).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(320)

      expect(syncState).toHaveBeenCalledTimes(1)
      expect(syncState.mock.calls[0][0].todayCard?.snippet).toBe('v3')
    } finally {
      vi.useRealTimers()
    }
  })
})
