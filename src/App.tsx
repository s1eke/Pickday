import { useCallback, useEffect, useRef, useState } from 'react'
import { warmup } from './ai/client'
import {
  COMMENT_PERSONAS,
  generatePageSummary,
  getCommentPersona,
  setCommentPersona,
  type CommentPersona,
} from './ai/comment'
import { backStackSize, handleBack } from './lib/backstack'
import { dateKey } from './lib/dates'
import { listenWidgetAction, syncWidgetState, type WidgetAction } from './lib/native-extras'
import { isNative, listenSharedImages, pickPhotos } from './lib/platform'
import { isLockEnabled, shouldLockOnResume } from './lib/privacy-lock'
import { whenSaved } from './lib/saver'
import { listPages, loadLibrary, loadPage, requestPersist, savePage, updateStickerMeta } from './lib/store'
import type { Page, StickerMeta } from './lib/types'
import { Editor } from './ui/Editor'
import { FlipbookReader } from './ui/FlipbookReader'
import { Home } from './ui/Home'
import { LockScreen } from './ui/LockScreen'
import { Me } from './ui/Me'
import { ReminderCard } from './ui/ReminderCard'
import { Stickers } from './ui/Stickers'
import { Sheet, ToastHost, toast } from './ui/common'
import { Icon } from './ui/icons'

type Tab = 'journal' | 'stickers' | 'me'

interface EditorRoute {
  date: string
  photo?: Blob | null
  photos?: Blob[]
  sticker?: StickerMeta | null
}

/** 连续记录天数（今天还没记时从昨天算起） */
function computeStreak(pages: Page[]): number {
  const dates = new Set(pages.map((p) => p.date))
  const d = new Date()
  if (!dates.has(dateKey(d))) d.setDate(d.getDate() - 1)
  let n = 0
  while (dates.has(dateKey(d))) {
    n++
    d.setDate(d.getDate() - 1)
  }
  return n
}

function extractTodaySnippet(page: Page | undefined): string {
  if (!page) return ''
  for (const it of page.items) {
    if (it.kind === 'sticker' && it.comment?.trim()) return it.comment.trim()
  }
  for (const it of page.items) {
    if (it.kind === 'tip' && it.text.trim()) return it.text.trim()
  }
  const stickers = page.items.filter((it) => it.kind === 'sticker').length
  return stickers > 0 ? `今天贴了 ${stickers} 张贴纸` : ''
}

function CommentPersonaCard() {
  const [persona, setPersona] = useState<CommentPersona>(() => getCommentPersona())
  const activeMeta = COMMENT_PERSONAS.find((p) => p.key === persona) ?? COMMENT_PERSONAS[0]

  const pick = (next: CommentPersona) => {
    setPersona(next)
    setCommentPersona(next)
    const meta = COMMENT_PERSONAS.find((p) => p.key === next)
    if (meta) toast(`评语语气已切换为「${meta.name}」`)
  }

  return (
    <section className="card">
      <div className="me-card-head">
        <h3>
          <Icon name="sparkles" size={16} />
          评语语气包
        </h3>
        <span className="ver-pill">{activeMeta.name}</span>
      </div>
      <p className="p">拍照自动写评语、换一句与「今日小结」默认使用的语气风格，也可在拍照确认页随时切换。</p>
      <div
        role="radiogroup"
        aria-label="选择评语语气包"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}
      >
        {COMMENT_PERSONAS.map((item) => {
          const active = item.key === persona
          return (
            <button
              key={item.key}
              type="button"
              role="radio"
              aria-checked={active}
              className={`bi-radio-card${active ? ' active' : ''}`}
              onClick={() => pick(item.key)}
            >
              <div className="bi-radio-top">
                <span>{item.name}</span>
                {active && <Icon name="check" size={14} />}
              </div>
              <div className="bi-radio-desc">{item.desc}</div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function App() {
  const [tab, setTab] = useState<Tab>('journal')
  const [editor, setEditor] = useState<EditorRoute | null>(null)
  const [editorRev, setEditorRev] = useState(0)
  const [readerDate, setReaderDate] = useState<string | null>(null)
  const [pages, setPages] = useState<Page[]>([])
  const [library, setLibrary] = useState<StickerMeta[]>([])
  const [picker, setPicker] = useState(false)
  const [locked, setLocked] = useState(() => isLockEnabled())

  const pagesLoadedRef = useRef(false)
  const pagesRef = useRef<Page[]>([])
  pagesRef.current = pages
  const inEditor = useRef(false)
  inEditor.current = editor !== null
  const inReader = useRef(false)
  inReader.current = readerDate !== null
  const lockedRef = useRef(locked)
  lockedRef.current = locked
  const lastActiveAtRef = useRef<number>(Date.now())
  const pendingWidgetActionRef = useRef<WidgetAction | null>(null)
  const pendingSharedPhotosRef = useRef<Blob[] | null>(null)
  const readerPushedHistoryRef = useRef(false)
  const skipNextPopRef = useRef(false)

  const refresh = useCallback(async () => {
    await whenSaved()
    const [p, l] = await Promise.all([listPages(), loadLibrary()])
    pagesLoadedRef.current = true
    setPages(p)
    setLibrary(l)
    return p
  }, [])

  // 回到首页时刷新列表
  useEffect(() => {
    if (!editor) void refresh()
  }, [editor, refresh])

  // 隐私锁：监听网页可见性与 Android 前后台切换，按自动锁定超时重新上锁
  useEffect(() => {
    const onBackground = () => {
      lastActiveAtRef.current = Date.now()
    }
    const onForeground = () => {
      if (!lockedRef.current && isLockEnabled() && shouldLockOnResume(lastActiveAtRef.current)) {
        setLocked(true)
      } else {
        lastActiveAtRef.current = Date.now()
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

  // 同步手账概览给 Android 桌面小组件
  useEffect(() => {
    if (!pagesLoadedRef.current) return
    const today = dateKey()
    const todayPage = pages.find((p) => p.date === today)
    const todayRecorded = Boolean(todayPage && todayPage.items.length > 0)
    void syncWidgetState({
      streak: computeStreak(pages),
      todayRecorded,
      todaySnippet: todayRecorded ? extractTodaySnippet(todayPage) : '',
      totalPages: pages.length,
    })
  }, [pages])

  // 浏览器后退（含 Android 上 PWA 的返回键）：有弹层/翻页阅读器先关，否则从编辑页回到首页
  useEffect(() => {
    const onPop = () => {
      if (skipNextPopRef.current) {
        skipNextPopRef.current = false
        return
      }
      if (lockedRef.current) return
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

  // 空闲时预加载模型，拍第一张照片时就不用等
  useEffect(() => {
    const t = setTimeout(() => warmup(), 1500)
    return () => clearTimeout(t)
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
      if (inEditor.current) {
        if (readerPushedHistoryRef.current) {
          readerPushedHistoryRef.current = false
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
      } else {
        open(route)
      }
    },
    [open],
  )

  // Android 桌面小组件 / 每日提醒点击直达动作（锁屏期间暂存，解锁后自动执行）
  const runWidgetAction = useCallback(
    (action: WidgetAction) => {
      if (action === 'capture') {
        closeReader()
        if (inEditor.current) setEditor(null)
        setPicker(true)
      } else {
        openEditorClean({ date: dateKey() })
      }
    },
    [closeReader, openEditorClean],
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
    return listenWidgetAction((action) => {
      if (lockedRef.current) {
        pendingWidgetActionRef.current = action
        return
      }
      runWidgetAction(action)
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
      const action = pendingWidgetActionRef.current
      pendingWidgetActionRef.current = null
      runWidgetAction(action)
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
            initialPhoto={editor.photo}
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
                  onOpen={(date) => open({ date })}
                  onCapture={() => setPicker(true)}
                  onOpenReader={(d) => void openReader(d)}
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
              {tab === 'me' && (
                <Me
                  pages={pages}
                  library={library}
                  onChange={refresh}
                  extraCards={
                    <>
                      <ReminderCard />
                      <CommentPersonaCard />
                    </>
                  }
                />
              )}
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
      </div>

      {locked && (
        <LockScreen
          onUnlock={() => {
            lastActiveAtRef.current = Date.now()
            setLocked(false)
          }}
        />
      )}
      <ToastHost />
    </>
  )
}
