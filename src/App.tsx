import { useCallback, useEffect, useRef, useState } from 'react'
import { warmup } from './ai/client'
import { generatePageSummary } from './ai/comment'
import { backStackSize, handleBack } from './lib/backstack'
import { computeSpecForRecord } from './lib/collection-layout'
import { renderCollectionThumb } from './lib/collection-render'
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
  listPages,
  loadLibrary,
  loadPage,
  requestPersist,
  saveCollection,
  saveCollectionThumb,
  savePage,
  updateStickerMeta,
} from './lib/store'
import type { CollectionRecord, Page, StickerMeta } from './lib/types'
import { cancelScheduledWidgetSync, scheduleWidgetSync } from './lib/widget-sync'
import { CollectionShowcase } from './ui/CollectionShowcase'
import { Editor } from './ui/Editor'
import { FlipbookReader } from './ui/FlipbookReader'
import { Home } from './ui/Home'
import { LockScreen } from './ui/LockScreen'
import { Me } from './ui/Me'
import { Stickers } from './ui/Stickers'
import { Sheet, ToastHost, toast } from './ui/common'
import { Icon } from './ui/icons'

type Tab = 'journal' | 'stickers' | 'me'

interface EditorRoute {
  date: string
  photos?: Blob[]
  sticker?: StickerMeta | null
}

const WIDGET_DOUBLE_TAP_GUARD_MS = 400

export function App() {
  const [tab, setTab] = useState<Tab>('journal')
  const [editor, setEditor] = useState<EditorRoute | null>(null)
  const [editorRev, setEditorRev] = useState(0)
  const [readerDate, setReaderDate] = useState<string | null>(null)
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

  const refresh = useCallback(async () => {
    await whenSaved()
    const [p, l, c] = await Promise.all([listPages(), loadLibrary(), listCollections()])
    pagesLoadedRef.current = true
    setPages(p)
    setLibrary(l)
    setCollections(c)
    return p
  }, [])

  // 回到首页时刷新列表
  useEffect(() => {
    if (!editor) void refresh()
  }, [editor, refresh])

  // 隐私锁与退后台同步：监听网页可见性与 Android 前后台切换，按超时上锁并在编辑页直接按 Home 退出时即时刷新小组件
  useEffect(() => {
    const syncEditorOnBackground = async () => {
      if (!inEditor.current || bgSyncInflightRef.current) return
      const now = Date.now()
      if (now - lastBgSyncAtRef.current < 500) return
      bgSyncInflightRef.current = true
      lastBgSyncAtRef.current = now
      try {
        await whenSaved()
        const [p, l] = await Promise.all([listPages(), loadLibrary()])
        pagesLoadedRef.current = true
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
      if (!cfg.enabled && !pagesLoadedRef.current) {
        void refresh()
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
  }, [refresh])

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
      if (inEditor.current && handleBack()) {
        history.pushState({ editor: true }, '') // 这次后退只用来关弹层，把编辑页的历史记录补回去
        return
      }
      setEditor(null)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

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
        if (inEditor.current) history.back()
        else CapApp.minimizeApp()
      })
      if (gone) h.remove()
      else remove = () => h.remove()
    })
    return () => {
      gone = true
      remove?.()
    }
  }, [])

  // 空闲时预加载模型，拍第一张照片时就不用等；Android 原生壳确认热更新就绪并静默检查 EdgeOne 增量更新
  useEffect(() => {
    if (isNative) {
      void notifyOtaReady()
    }
    const t = setTimeout(() => warmup(), 1500)
    const otaTimer = isNative ? setTimeout(() => void checkAndDownloadOta({ silent: true }), 2600) : null
    return () => {
      clearTimeout(t)
      if (otaTimer) clearTimeout(otaTimer)
    }
  }, [])

  const open = useCallback((route: EditorRoute) => {
    history.pushState({ editor: true }, '')
    setEditor(route)
    requestPersist()
  }, [])

  const openReader = useCallback(
    async (d?: string) => {
      const latest = await refresh()
      const target = d ?? latest[0]?.date ?? pagesRef.current[0]?.date ?? dateKey()
      if (!readerPushedHistoryRef.current) {
        history.pushState({ reader: true }, '')
        readerPushedHistoryRef.current = true
      }
      setReaderDate(target)
    },
    [refresh],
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
      const spec = computeSpecForRecord(col)
      const blob = await renderCollectionThumb(spec, col.paper)
      await saveCollectionThumb(col.id, blob)
    } catch (e) {
      console.warn('[collection:thumb]', col.id, e)
    }
  }, [])

  const handleCreateCollection = useCallback(
    async (col: CollectionRecord) => {
      await saveCollection(col)
      await persistCollectionThumb(col)
      const latest = await listCollections()
      setCollections(latest)
      openCollection(col)
    },
    [openCollection, persistCollectionThumb],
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
    async (d: string, itemId: string, comment: string) => {
      const p = await loadPage(d)
      let changed = false
      const items = p.items.map((it) => {
        if (it.id === itemId && it.kind === 'sticker') {
          changed = true
          return { ...it, comment }
        }
        return it
      })
      if (!changed) return
      await savePage({ ...p, items, updatedAt: Date.now() })
      await refresh()
      if (inEditor.current) {
        setEditorRev((r) => r + 1)
      }
    },
    [refresh],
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

      const latestPages = pagesLoadedRef.current && !inEditor.current ? pagesRef.current : await refresh()
      if (lockedRef.current) {
        pendingWidgetActionRef.current = link
        return
      }
      const exists = latestPages.some((p) => p.date === targetDate && p.items.length > 0)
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
    [closeCollection, closeReader, openEditorClean, refresh],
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
    })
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
    const photos = await pickPhotos(source)
    if (photos.length > 0) open({ date: dateKey(), photos })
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
          <Editor
            key={`${editor.date}:${editorRev}`}
            date={editor.date}
            pages={pages}
            initialPhotos={editor.photos}
            initialSticker={editor.sticker}
            onSwitchDate={(date) => setEditor({ date })}
            onOpenReader={(d) => void openReader(d)}
            onGenerateSummary={generatePageSummary}
            onBack={() => history.back()}
          />
        ) : (
          <div className="app">
            <main className="scroll">
              {tab === 'journal' && (
                <Home
                  pages={pages}
                  library={library}
                  collections={collections}
                  onOpen={(date) => open({ date })}
                  onCapture={() => setPicker(true)}
                  onOpenReader={(d) => void openReader(d)}
                  onOpenCollection={openCollection}
                  onCreateCollection={handleCreateCollection}
                  onDeleteCollection={handleDeleteCollection}
                />
              )}
              {tab === 'stickers' && (
                <Stickers
                  library={library}
                  pages={pages}
                  onChange={refresh}
                  onUse={(sticker) => open({ date: dateKey(), sticker })}
                  onOpenPage={(date) => open({ date })}
                  onUpdateSticker={async (imgId, patch) => {
                    await updateStickerMeta(imgId, patch)
                    await refresh()
                  }}
                  onCapture={() => setPicker(true)}
                />
              )}
              {tab === 'me' && <Me pages={pages} library={library} onChange={refresh} />}
            </main>

            <nav className="tabbar">
              <button className={tab === 'journal' ? 'on' : ''} onClick={() => setTab('journal')}>
                <span>
                  <Icon name="journal" size={22} active={tab === 'journal'} />
                </span>
                手账
              </button>
              <button className={tab === 'stickers' ? 'on' : ''} onClick={() => setTab('stickers')}>
                <span>
                  <Icon name="stickers" size={22} active={tab === 'stickers'} />
                </span>
                贴纸
              </button>
              <button className="fab" onClick={() => setPicker(true)} aria-label="拍照记一笔">
                <Icon name="camera" size={26} />
              </button>
              <button className={tab === 'me' ? 'on' : ''} onClick={() => setTab('me')}>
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
      </div>

      {locked && (
        <LockScreen
          onUnlock={() => {
            lastActiveAtRef.current = Date.now()
            setLocked(false)
          }}
        />
      )}
      {ota.supported && !locked && (ota.phase === 'ready' || ota.phase === 'applying') && !ota.bannerDismissed && (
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
