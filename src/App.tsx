import { lazy, startTransition, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { PhotoDraft } from './ui/capture/draft'
import { backStackSize, handleBack } from './lib/backstack'
import { computeSpecForRecord } from './lib/collection-layout'
import { dateKey } from './lib/dates'
import { listenWidgetAction, type WidgetDeepLink } from './lib/native-extras'
import {
  applyOtaNow,
  checkAndDownloadOta,
  dismissOtaBanner,
  notifyOtaReady,
  useOtaUpdater,
} from './lib/ota-updater'
import { isNative, listenSharedImages, pickPhotos } from './lib/platform'
import { isLockEnabled, shouldLockOnResume, subscribeLockChange } from './lib/privacy-lock'
import { whenSaved } from './lib/saver'
import {
  deleteCollection,
  listCollections,
  listDraftIds,
  listPageSummaries,
  loadDraft,
  type PageSummary,
  listPages,
  loadLibrary,
  loadPage,
  requestPersist,
  saveCollection,
  saveCollectionThumb,
  saveStickerComment,
  updateStickerMeta,
} from './lib/store'
import type { CollectionRecord, Page, StickerMeta } from './lib/types'
import { cancelScheduledWidgetSync, scheduleWidgetSync } from './lib/widget-sync'
import { Home } from './ui/Home'
import { WeeklyStory } from './ui/WeeklyStory'
import { LockScreen } from './ui/LockScreen'
import { Sheet, ToastHost, toast } from './ui/common'
import { Icon } from './ui/icons'

const CollectionShowcase = lazy(() => import('./ui/CollectionShowcase').then((m) => ({ default: m.CollectionShowcase })))
const loadEditor = () => import('./ui/Editor').then((m) => ({ default: m.Editor }))
const Editor = lazy(loadEditor)
const FlipbookReader = lazy(() => import('./ui/FlipbookReader').then((m) => ({ default: m.FlipbookReader })))
const Me = lazy(() => import('./ui/Me').then((m) => ({ default: m.Me })))
const Stickers = lazy(() => import('./ui/Stickers').then((m) => ({ default: m.Stickers })))

function Loading() {
  return <div className="home-empty-filter" role="status">正在翻开手账…</div>
}

type Tab = 'journal' | 'stickers' | 'me'

interface EditorRoute {
  date: string
  photos?: Blob[]
  draft?: PhotoDraft
  sticker?: StickerMeta | null
}

const WIDGET_DOUBLE_TAP_GUARD_MS = 400

export function App() {
  const [tab, setTab] = useState<Tab>('journal')
  const [editor, setEditor] = useState<EditorRoute | null>(null)
  const [editorRev, setEditorRev] = useState(0)
  const [readerDate, setReaderDate] = useState<string | null>(null)
  const [summaries, setSummaries] = useState<PageSummary[]>([])
  const [draftIds, setDraftIds] = useState<string[]>([])
  const [directoryReady, setDirectoryReady] = useState(false)
  const [dataReady, setDataReady] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [pages, setPages] = useState<Page[]>([])
  const [library, setLibrary] = useState<StickerMeta[]>([])
  const [collections, setCollections] = useState<CollectionRecord[]>([])
  const [activeCollection, setActiveCollection] = useState<CollectionRecord | null>(null)
  const [picker, setPicker] = useState(false)
  const [locked, setLocked] = useState(() => isLockEnabled())
  const ota = useOtaUpdater()

  const pagesLoadedRef = useRef(false)
  const pagesRef = useRef<Page[]>([])
  pagesRef.current = pages
  const libraryRef = useRef<StickerMeta[]>([])
  libraryRef.current = library
  const inEditor = useRef(false)
  inEditor.current = editor !== null
  const editorCanLeave = useRef<(() => Promise<boolean>) | null>(null)
  const leavingEditor = useRef(false)
  const editorKey = editor ? `${editor.date}:${editorRev}` : null
  const editorKeyRef = useRef(editorKey)
  editorKeyRef.current = editorKey
  const inReader = useRef(false)
  inReader.current = readerDate !== null
  const inCollection = useRef(false)
  inCollection.current = activeCollection !== null
  const lockedRef = useRef(locked)
  lockedRef.current = locked
  const lastActiveAtRef = useRef<number>(Date.now())
  const lastSyncedDayRef = useRef<string>(dateKey())
  const lastBgSyncAtRef = useRef<number>(0)
  const bgSyncInflightRef = useRef(false)
  const lastImmediateSyncPagesRef = useRef<Page[] | null>(null)
  const lastWidgetDispatchRef = useRef<{ key: string; at: number } | null>(null)
  const pendingWidgetActionRef = useRef<WidgetDeepLink | null>(null)
  const pendingSharedPhotosRef = useRef<Blob[] | null>(null)
  const readerPushedHistoryRef = useRef(false)
  const collectionPushedHistoryRef = useRef(false)
  const skipNextPopRef = useRef(false)

  // 进入编辑器时作废旧查询，避免迟到的结果覆盖新手账的目录。
  const directoryRev = useRef(0)
  const refreshDirectory = useCallback(async () => {
    const rev = ++directoryRev.current
    await whenSaved()
    const [summaryList, drafts] = await Promise.all([listPageSummaries(), listDraftIds()])
    if (rev !== directoryRev.current) return
    setSummaries(summaryList)
    setDraftIds(drafts.reverse())
    setDirectoryReady(true)
  }, [])

  const pendingLoad = useRef<Promise<Page[]> | null>(null)
  const refresh = useCallback(() => {
    const task = whenSaved().then(async () => {
      const [p, l, c] = await Promise.all([listPages(), loadLibrary(), listCollections()])
      if (pendingLoad.current === task) {
        pagesRef.current = p
        libraryRef.current = l
        pagesLoadedRef.current = true
        setPages(p)
        setLibrary(l)
        setCollections(c)
        startTransition(() => setDataReady(true))
        setLoadError(false)
      }
      return p
    }).finally(() => {
      if (pendingLoad.current === task) pendingLoad.current = null
    })
    pendingLoad.current = task
    return task
  }, [])

  const requireData = useCallback(async () => {
    if (pendingLoad.current) await pendingLoad.current
    else if (!pagesLoadedRef.current) await refresh()
  }, [refresh])

  const reportReadError = useCallback(() => {
    setLoadError(true)
    toast('本机手账读取失败，请重试')
  }, [])

  const refreshAll = useCallback(() => {
    void Promise.all([refreshDirectory(), refresh()]).catch(reportReadError)
  }, [refresh, refreshDirectory, reportReadError])

  const editing = !!editor
  useEffect(() => {
    if (editing) {
      const invalidate = () => {
        directoryRev.current++
        pendingLoad.current = null
        pagesLoadedRef.current = false
        setDataReady(false)
        setDirectoryReady(false)
      }
      invalidate()
      return invalidate
    }
    if (locked) return
    void refreshDirectory().then(() => {
      // Android 的桌面小组件需要全文。先让目录可用，再在后台准备小组件。
      if (isNative && !inEditor.current) return requireData()
    }).catch(reportReadError)
  }, [editing, locked, refreshDirectory, requireData, reportReadError])

  useEffect(() => {
    if (!editing && !locked && tab !== 'journal') void requireData().catch(reportReadError)
  }, [editing, locked, tab, requireData, reportReadError])

  // 隐私锁与退后台同步：监听网页可见性与 Android 前后台切换，按超时上锁并在编辑页直接按 Home 退出时即时刷新小组件
  useEffect(() => {
    const syncEditorOnBackground = async () => {
      if (!isNative || !inEditor.current || bgSyncInflightRef.current) return
      const now = Date.now()
      if (now - lastBgSyncAtRef.current < 500) return
      bgSyncInflightRef.current = true
      lastBgSyncAtRef.current = now
      try {
        await whenSaved()
        const [p, l] = await Promise.all([listPages(), loadLibrary()])
        if (!inEditor.current) return
        pagesRef.current = p
        libraryRef.current = l
        lastImmediateSyncPagesRef.current = p
        setPages(p)
        setLibrary(l)
        const today = dateKey()
        lastSyncedDayRef.current = today
        scheduleWidgetSync(
          {
            pages: p,
            library: l,
            privacyLocked: isLockEnabled(),
            today,
          },
          { immediate: true },
        )
      } catch {
        // 退后台期间静默忽略读取异常
      } finally {
        bgSyncInflightRef.current = false
      }
    }
    const onBackground = () => {
      lastActiveAtRef.current = Date.now()
      void syncEditorOnBackground()
    }
    const onForeground = () => {
      if (!lockedRef.current && isLockEnabled() && shouldLockOnResume(lastActiveAtRef.current)) {
        setLocked(true)
      } else {
        lastActiveAtRef.current = Date.now()
      }
      const today = dateKey()
      if (today !== lastSyncedDayRef.current && pagesLoadedRef.current) {
        lastSyncedDayRef.current = today
        scheduleWidgetSync(
          {
            pages: pagesRef.current,
            library: libraryRef.current,
            privacyLocked: isLockEnabled(),
            today,
          },
          { immediate: true },
        )
      }
      if (isNative) {
        void checkAndDownloadOta({ silent: true })
      }
    }
    const onVisibility = () => {
      if (document.hidden) onBackground()
      else onForeground()
    }
    document.addEventListener('visibilitychange', onVisibility)

    let removeNative: (() => void) | undefined
    let gone = false
    if (isNative) {
      import('@capacitor/app').then(async ({ App: CapApp }) => {
        const h = await CapApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) onForeground()
          else onBackground()
        })
        if (gone) h.remove()
        else removeNative = () => h.remove()
      })
    }

    return () => {
      gone = true
      document.removeEventListener('visibilitychange', onVisibility)
      removeNative?.()
    }
  }, [])

  // 同步手账概览与主角贴纸/记忆池给 Android 桌面小组件（防抖 + 增量缓存）
  useEffect(() => {
    if (!pagesLoadedRef.current) return
    if (lastImmediateSyncPagesRef.current === pages) {
      lastImmediateSyncPagesRef.current = null
      return
    }
    const today = dateKey()
    lastSyncedDayRef.current = today
    scheduleWidgetSync({
      pages,
      library,
      privacyLocked: isLockEnabled(),
      today,
    })
  }, [pages, library])

  // 隐私锁配置切换时立刻双向同步（开启即刻脱敏清缓存，关闭即刻恢复完整视觉）
  useEffect(() => {
    const unsub = subscribeLockChange((cfg) => {
      const today = dateKey()
      lastSyncedDayRef.current = today
      if (!isNative) return
      if (!cfg.enabled && !pagesLoadedRef.current) {
        void refresh().catch(reportReadError)
        return
      }
      scheduleWidgetSync(
        {
          pages: pagesRef.current,
          library: libraryRef.current,
          privacyLocked: cfg.enabled,
          today,
        },
        { immediate: true },
      )
    })
    return () => {
      unsub()
      cancelScheduledWidgetSync()
    }
  }, [refresh, reportReadError])

  // 明确退出编辑器时，草稿弹层可能还没有卸载。不要让它再次消费同一条返回事件。
  const closeEditor = useCallback(() => {
    if (!inEditor.current) return
    inEditor.current = false
    setEditor(null)
    if (history.state?.editor) {
      skipNextPopRef.current = true
      history.back()
    }
  }, [])

  const requestEditorExit = useCallback(async () => {
    const key = editorKeyRef.current
    const canLeave = editorCanLeave.current
    if (leavingEditor.current || !key || !canLeave) return
    leavingEditor.current = true
    try {
      if (!(await canLeave())) return
      // 保存期间可能已经换页或打开了新的弹层。
      if (key !== editorKeyRef.current || lockedRef.current || inReader.current || inCollection.current || backStackSize()) return
      closeEditor()
    } catch {
      toast('这页未能保存，请检查存储空间后重试')
    } finally {
      leavingEditor.current = false
    }
  }, [closeEditor])

  // 浏览器后退（含 Android 上 PWA 的返回键）：有弹层/翻页阅读器先关，否则从编辑页回到首页
  useEffect(() => {
    const onPop = () => {
      if (skipNextPopRef.current) {
        skipNextPopRef.current = false
        return
      }
      if (lockedRef.current) return
      if (inCollection.current) {
        const hadNestedOverlay = backStackSize() > 1
        if (handleBack()) {
          if (hadNestedOverlay) {
            history.pushState({ collection: true }, '')
          } else {
            collectionPushedHistoryRef.current = false
          }
          return
        }
        collectionPushedHistoryRef.current = false
        setActiveCollection(null)
        return
      }
      if (inReader.current) {
        const hadNestedOverlay = backStackSize() > 1
        if (handleBack()) {
          if (hadNestedOverlay) {
            history.pushState({ reader: true }, '')
          } else {
            readerPushedHistoryRef.current = false
          }
          return
        }
        readerPushedHistoryRef.current = false
        setReaderDate(null)
        return
      }
      if (inEditor.current) {
        // 先补回编辑页的历史记录。保存成功后由 closeEditor 统一退出。
        history.pushState({ editor: true }, '')
        if (!handleBack()) void requestEditorExit()
      }
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [requestEditorExit])

  // APK 里的实体 / 手势返回键：锁屏时直接退后台；否则关弹层/阅读器 → 退出编辑页 → 回到桌面
  useEffect(() => {
    if (!isNative) return
    let remove: (() => void) | undefined
    let gone = false
    import('@capacitor/app').then(async ({ App: CapApp }) => {
      const h = await CapApp.addListener('backButton', () => {
        if (lockedRef.current) {
          CapApp.minimizeApp()
          return
        }
        if (handleBack()) return
        if (inCollection.current) {
          if (collectionPushedHistoryRef.current) {
            collectionPushedHistoryRef.current = false
            skipNextPopRef.current = true
            history.back()
          }
          setActiveCollection(null)
          return
        }
        if (inReader.current) {
          if (readerPushedHistoryRef.current) {
            readerPushedHistoryRef.current = false
            skipNextPopRef.current = true
            history.back()
          }
          setReaderDate(null)
          return
        }
        if (inEditor.current) void requestEditorExit()
        else CapApp.minimizeApp()
      })
      if (gone) h.remove()
      else remove = () => h.remove()
    })
    return () => {
      gone = true
      remove?.()
    }
  }, [requestEditorExit])

  // 只在用户选择照片或主动下载时预热模型，阅读和编辑手账不触发模型加载。
  useEffect(() => {
    if (!isNative) return
    void notifyOtaReady()
    const timer = setTimeout(() => void checkAndDownloadOta({ silent: true }), 2600)
    return () => clearTimeout(timer)
  }, [])

  const open = useCallback((route: EditorRoute) => {
    history.pushState({ editor: true }, '')
    setEditor(route)
    requestPersist()
  }, [])

  const resumeDraft = useCallback(async (id: string) => {
    try {
      const draft = await loadDraft<PhotoDraft>(id)
      if (!draft || draft.id !== id || !draft.photos?.length) {
        toast('这份草稿已不存在')
        await refreshDirectory()
        return
      }
      if (!inEditor.current && !lockedRef.current) open({ date: draft.date, draft })
    } catch {
      toast('草稿读取失败，请重试')
    }
  }, [open, refreshDirectory])

  const consumeRoute = useCallback(() => {
    setEditor((route) => {
      if (!route || (!route.photos && !route.sticker && !route.draft)) return route
      return { date: route.date }
    })
  }, [])

  const openReader = useCallback(
    async (d?: string) => {
      try {
        if (inEditor.current) await refresh()
        else await requireData()
        const target = d ?? pagesRef.current[0]?.date ?? dateKey()
        if (!readerPushedHistoryRef.current) {
          history.pushState({ reader: true }, '')
          readerPushedHistoryRef.current = true
        }
        setReaderDate(target)
      } catch {
        reportReadError()
      }
    },
    [refresh, requireData, reportReadError],
  )

  const closeReader = useCallback(() => {
    setReaderDate(null)
    if (readerPushedHistoryRef.current) {
      readerPushedHistoryRef.current = false
      skipNextPopRef.current = true
      history.back()
    }
  }, [])

  const openCollection = useCallback((col: CollectionRecord) => {
    if (!collectionPushedHistoryRef.current) {
      history.pushState({ collection: true }, '')
      collectionPushedHistoryRef.current = true
    }
    setActiveCollection(col)
    requestPersist()
  }, [])

  const closeCollection = useCallback(() => {
    setActiveCollection(null)
    if (collectionPushedHistoryRef.current) {
      collectionPushedHistoryRef.current = false
      skipNextPopRef.current = true
      history.back()
    }
  }, [])

  const persistCollectionThumb = useCallback(async (col: CollectionRecord) => {
    try {
      const { renderCollectionThumb } = await import('./lib/collection-render')
      const spec = computeSpecForRecord(col)
      const blob = await renderCollectionThumb(spec, col.paper)
      await saveCollectionThumb(col.id, blob)
    } catch (e) {
      console.warn('[collection:thumb]', col.id, e)
    }
  }, [])

  const handleCreateCollection = useCallback(
    async (col: CollectionRecord) => {
      await requireData()
      await saveCollection(col)
      await persistCollectionThumb(col)
      const latest = await listCollections()
      setCollections(latest)
      openCollection(col)
    },
    [openCollection, persistCollectionThumb, requireData],
  )

  const handleUpdateCollection = useCallback(
    async (next: CollectionRecord) => {
      await saveCollection(next)
      await persistCollectionThumb(next)
      setActiveCollection((cur) => (cur && cur.id === next.id ? next : cur))
      setCollections((prev) => {
        const exists = prev.some((c) => c.id === next.id)
        const updated = exists ? prev.map((c) => (c.id === next.id ? next : c)) : [next, ...prev]
        return [...updated].sort((a, b) => b.updatedAt - a.updatedAt)
      })
    },
    [persistCollectionThumb],
  )

  const handleDeleteCollection = useCallback(
    async (id: string) => {
      await deleteCollection(id)
      setCollections((prev) => prev.filter((c) => c.id !== id))
      setActiveCollection((cur) => {
        if (!cur || cur.id !== id) return cur
        if (collectionPushedHistoryRef.current) {
          collectionPushedHistoryRef.current = false
          skipNextPopRef.current = true
          history.back()
        }
        return null
      })
      toast('已删除合集')
    },
    [],
  )

  const handleCollectionOpenPage = useCallback(
    (d: string) => {
      setActiveCollection(null)
      if (inEditor.current) {
        if (collectionPushedHistoryRef.current) {
          collectionPushedHistoryRef.current = false
          skipNextPopRef.current = true
          history.back()
        }
        setEditor({ date: d })
        requestPersist()
      } else if (collectionPushedHistoryRef.current) {
        collectionPushedHistoryRef.current = false
        history.replaceState({ editor: true }, '')
        setEditor({ date: d })
        requestPersist()
      } else {
        open({ date: d })
      }
    },
    [open],
  )

  const handleReaderEditPage = useCallback(
    (d: string) => {
      setReaderDate(null)
      if (inEditor.current) {
        if (readerPushedHistoryRef.current) {
          readerPushedHistoryRef.current = false
          skipNextPopRef.current = true
          history.back()
        }
        setEditor({ date: d })
        requestPersist()
      } else if (readerPushedHistoryRef.current) {
        readerPushedHistoryRef.current = false
        history.replaceState({ editor: true }, '')
        setEditor({ date: d })
        requestPersist()
      } else {
        open({ date: d })
      }
    },
    [open],
  )

  const handleReaderUpdateComment = useCallback(
    async (d: string, itemId: string, comment: string, source?: 'user' | 'auto') => {
      if (!(await saveStickerComment(d, itemId, comment, source))) throw new Error('找不到这张贴纸')
      await Promise.all([refreshDirectory(), refresh()])
      if (inEditor.current) {
        setEditorRev((r) => r + 1)
      }
    },
    [refresh, refreshDirectory],
  )

  const openEditorClean = useCallback(
    (route: EditorRoute) => {
      setReaderDate(null)
      setActiveCollection(null)
      if (inEditor.current) {
        if (readerPushedHistoryRef.current) {
          readerPushedHistoryRef.current = false
          skipNextPopRef.current = true
          history.back()
        } else if (collectionPushedHistoryRef.current) {
          collectionPushedHistoryRef.current = false
          skipNextPopRef.current = true
          history.back()
        }
        setEditor(route)
        requestPersist()
      } else if (readerPushedHistoryRef.current) {
        readerPushedHistoryRef.current = false
        history.replaceState({ editor: true }, '')
        setEditor(route)
        requestPersist()
      } else if (collectionPushedHistoryRef.current) {
        collectionPushedHistoryRef.current = false
        history.replaceState({ editor: true }, '')
        setEditor(route)
        requestPersist()
      } else {
        open(route)
      }
    },
    [open],
  )

  // Android 桌面小组件 / 每日提醒点击直达动作（锁屏期间暂存，解锁后自动执行；400ms 内防双击重入）
  const runWidgetAction = useCallback(
    async (link: WidgetDeepLink) => {
      const now = Date.now()
      const dedupeKey = `${link.action}:${link.date ?? ''}`
      const prev = lastWidgetDispatchRef.current
      if (prev && prev.key === dedupeKey && now - prev.at < WIDGET_DOUBLE_TAP_GUARD_MS) {
        return
      }
      lastWidgetDispatchRef.current = { key: dedupeKey, at: now }

      if (link.action === 'capture') {
        closeReader()
        closeCollection()
        if (inEditor.current) setEditor(null)
        setPicker(true)
        return
      }

      if (link.action === 'stickers') {
        setPicker(false)
        closeReader()
        closeCollection()
        if (inEditor.current) setEditor(null)
        setTab('stickers')
        return
      }

      if (link.action === 'today') {
        setPicker(false)
        openEditorClean({ date: dateKey() })
        return
      }

      const targetDate = link.date
      if (!targetDate) return
      setPicker(false)

      if (targetDate === dateKey()) {
        openEditorClean({ date: targetDate })
        return
      }

      await whenSaved()
      const latestPage = await loadPage(targetDate)
      if (lockedRef.current) {
        pendingWidgetActionRef.current = link
        return
      }
      const exists = latestPage.items.length > 0
      if (exists) {
        openEditorClean({ date: targetDate })
      } else {
        closeReader()
        closeCollection()
        if (inEditor.current) setEditor(null)
        setTab('journal')
        toast('这一天的手账已经不在啦')
      }
    },
    [closeCollection, closeReader, openEditorClean],
  )

  const runSharedImages = useCallback(
    (photos: Blob[]) => {
      if (photos.length === 0) return
      setPicker(false)
      openEditorClean({ date: dateKey(), photos })
    },
    [openEditorClean],
  )

  useEffect(() => {
    return listenWidgetAction((link) => {
      if (lockedRef.current) {
        pendingWidgetActionRef.current = link
        return
      }
      void runWidgetAction(link)
    })
  }, [runWidgetAction])

  // Android 系统分享导入（ACTION_SEND / ACTION_SEND_MULTIPLE）：锁屏期间暂存，解锁后进入今天的手账
  useEffect(() => {
    return listenSharedImages((photos) => {
      if (photos.length === 0) return
      if (lockedRef.current) {
        pendingSharedPhotosRef.current = [...(pendingSharedPhotosRef.current ?? []), ...photos]
        return
      }
      runSharedImages(photos)
    }, toast)
  }, [runSharedImages])

  useEffect(() => {
    if (locked) return
    if (pendingSharedPhotosRef.current && pendingSharedPhotosRef.current.length > 0) {
      const photos = pendingSharedPhotosRef.current
      pendingSharedPhotosRef.current = null
      pendingWidgetActionRef.current = null
      runSharedImages(photos)
      return
    }
    if (pendingWidgetActionRef.current) {
      const link = pendingWidgetActionRef.current
      pendingWidgetActionRef.current = null
      void runWidgetAction(link)
    }
  }, [locked, runSharedImages, runWidgetAction])

  const capture = async (source: 'camera' | 'album') => {
    setPicker(false)
    try {
      // 在选图器打开期间并行加载编辑器代码，保留浏览器要求的同步手势。
      const picking = pickPhotos(source, toast)
      void loadEditor().catch(() => undefined)
      const photos = await picking
      if (photos.length > 0) open({ date: dateKey(), photos })
    } catch (error) {
      toast(error instanceof Error ? error.message : '照片读取失败，请重试')
    }
  }

  const hiddenStyle = locked
    ? ({
        visibility: 'hidden',
        opacity: 0,
        filter: 'blur(24px)',
        pointerEvents: 'none',
        userSelect: 'none',
      } as const)
    : undefined

  return (
    <>
      <div
        style={
          hiddenStyle
            ? { ...hiddenStyle, height: '100%' }
            : { height: '100%' }
        }
        aria-hidden={locked || undefined}
      >
        {editor ? (
          <Suspense fallback={<Loading />}>
            <Editor
              key={editorKey}
              canLeaveRef={editorCanLeave}
              date={editor.date}
              summaries={summaries}
              initialPhotos={editor.photos}
              initialSticker={editor.sticker}
              initialDraft={editor.draft}
              onConsumed={consumeRoute}
              onSwitchDate={(date) => setEditor({ date })}
              onOpenReader={(d) => void openReader(d)}
              onBack={closeEditor}
            />
          </Suspense>
        ) : (
          <div className="app">
            <Suspense fallback={<Loading />}>
              <main className="scroll" key={tab}>
                {(tab === 'journal' ? !directoryReady : !dataReady) ? (
                  loadError ? (
                    <div className="home-empty-filter">
                      <p>本机手账读取失败</p>
                      <button className="btn" onClick={refreshAll}>重新读取</button>
                    </div>
                  ) : <Loading />
                ) : tab === 'journal' ? (
                  <Home
                    summaries={summaries}
                    draftIds={draftIds}
                    onResumeDraft={(id) => void resumeDraft(id)}
                    onRequireData={requireData}
                    weekly={
                      <WeeklyStory
                        summaries={summaries}
                        onRead={(d) => void openReader(d)}
                        onCreate={handleCreateCollection}
                      />
                    }
                    pages={pages}
                    library={library}
                    collections={collections}
                    onOpen={(date) => open({ date })}
                    onCapture={(source) => source ? void capture(source) : setPicker(true)}
                    onOpenReader={(d) => void openReader(d)}
                    onOpenCollection={openCollection}
                    onCreateCollection={handleCreateCollection}
                    onDeleteCollection={handleDeleteCollection}
                  />
                ) : tab === 'stickers' ? (
                  <Stickers
                    library={library}
                    pages={pages}
                    onChange={refreshAll}
                    onUse={(sticker) => open({ date: dateKey(), sticker })}
                    onOpenPage={(date) => void openReader(date)}
                    onUpdateSticker={async (imgId, patch) => { await updateStickerMeta(imgId, patch) }}
                    onCapture={() => setPicker(true)}
                  />
                ) : (
                  <Me pages={pages} library={library} onChange={refreshAll} />
                )}
              </main>
            </Suspense>

            <nav className="tabbar">
              <button className={tab === 'journal' ? 'on' : ''} onClick={() => setTab('journal')}>
                <span>
                  <Icon name="journal" size={22} active={tab === 'journal'} />
                </span>
                手账
              </button>
              <button className={tab === 'stickers' ? 'on' : ''} onClick={() => startTransition(() => setTab('stickers'))}>
                <span>
                  <Icon name="stickers" size={22} active={tab === 'stickers'} />
                </span>
                贴纸
              </button>
              <button className="fab" onClick={() => setPicker(true)} aria-label="拍照记一笔">
                <Icon name="camera" size={26} />
              </button>
              <button className={tab === 'me' ? 'on' : ''} onClick={() => startTransition(() => setTab('me'))}>
                <span>
                  <Icon name="me" size={22} active={tab === 'me'} />
                </span>
                我的
              </button>
            </nav>

            {picker && (
              <Sheet title="记一笔今天" onClose={() => setPicker(false)}>
                <div className="pick-row">
                  <button onClick={() => capture('camera')}>
                    <span>
                      <Icon name="camera" size={30} />
                    </span>
                    拍照
                  </button>
                  <button onClick={() => capture('album')}>
                    <span>
                      <Icon name="album" size={30} />
                    </span>
                    从相册选
                  </button>
                </div>
                <p className="hint center">拍下来的东西会自动抠成贴纸，并配上一句评语</p>
              </Sheet>
            )}
          </div>
        )}

        <Suspense fallback={<Loading />}>
          {readerDate !== null && (
            <FlipbookReader
              pages={pages}
              library={library}
              initialDate={readerDate}
              onEditPage={handleReaderEditPage}
              onUpdateComment={handleReaderUpdateComment}
              onClose={closeReader}
            />
          )}

          {activeCollection !== null && (
            <CollectionShowcase
              collection={activeCollection}
              pages={pages}
              library={library}
              onUpdate={handleUpdateCollection}
              onDelete={handleDeleteCollection}
              onOpenPage={handleCollectionOpenPage}
              onClose={closeCollection}
            />
          )}
        </Suspense>
      </div>

      {locked && (
        <LockScreen
          onUnlock={() => {
            lastActiveAtRef.current = Date.now()
            setLocked(false)
          }}
        />
      )}
      {ota.supported && !locked && !editing && (ota.phase === 'ready' || ota.phase === 'applying') && !ota.bannerDismissed && (
        <div className="ota-banner" role="status" aria-live="polite">
          <div className="ota-banner-copy">
            <div className="ota-banner-title">
              <span className="ota-banner-dot" aria-hidden="true" />
              <span>发现新版本 {ota.remoteVersion ? `v${ota.remoteVersion}` : ''}</span>
            </div>
            <div className="ota-banner-sub">新资源已在后台就绪，重启不丢手账数据</div>
          </div>
          <div className="ota-banner-actions">
            <button
              type="button"
              className="btn primary small ota-banner-btn"
              disabled={ota.phase === 'applying'}
              onClick={() => void applyOtaNow()}
            >
              {ota.phase === 'applying' ? '重启中…' : '立即重启生效'}
            </button>
            {ota.phase !== 'applying' && (
              <button
                type="button"
                className="ota-banner-close"
                aria-label="稍后更新"
                onClick={dismissOtaBanner}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
        </div>
      )}
      <ToastHost />
    </>
  )
}
