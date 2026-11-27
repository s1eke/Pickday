import { useCallback, useEffect, useRef, useState } from 'react'
import { warmup } from './ai/client'
import { handleBack } from './lib/backstack'
import { dateKey } from './lib/dates'
import { isNative, listenSharedImages, pickPhotos } from './lib/platform'
import { whenSaved } from './lib/saver'
import { listPages, loadLibrary, requestPersist, updateStickerMeta } from './lib/store'
import type { Page, StickerMeta } from './lib/types'
import { Editor } from './ui/Editor'
import { Home } from './ui/Home'
import { Me } from './ui/Me'
import { Stickers } from './ui/Stickers'
import { Sheet, ToastHost } from './ui/common'
import { Icon } from './ui/icons'

type Tab = 'journal' | 'stickers' | 'me'

interface EditorRoute {
  date: string
  photo?: Blob | null
  photos?: Blob[]
  sticker?: StickerMeta | null
}

export function App() {
  const [tab, setTab] = useState<Tab>('journal')
  const [editor, setEditor] = useState<EditorRoute | null>(null)
  const [pages, setPages] = useState<Page[]>([])
  const [library, setLibrary] = useState<StickerMeta[]>([])
  const [picker, setPicker] = useState(false)

  const refresh = useCallback(async () => {
    await whenSaved()
    const [p, l] = await Promise.all([listPages(), loadLibrary()])
    setPages(p)
    setLibrary(l)
  }, [])

  // 回到首页时刷新列表
  useEffect(() => {
    if (!editor) refresh()
  }, [editor, refresh])

  const inEditor = useRef(false)
  inEditor.current = editor !== null

  // 浏览器后退（含 Android 上 PWA 的返回键）：有弹层先关弹层，否则从编辑页回到首页
  useEffect(() => {
    const onPop = () => {
      if (inEditor.current && handleBack()) {
        history.pushState({ editor: true }, '') // 这次后退只用来关弹层，把编辑页的历史记录补回去
        return
      }
      setEditor(null)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // APK 里的实体 / 手势返回键：关弹层 → 退出编辑页 → 回到桌面
  useEffect(() => {
    if (!isNative) return
    let remove: (() => void) | undefined
    let gone = false
    import('@capacitor/app').then(async ({ App: CapApp }) => {
      const h = await CapApp.addListener('backButton', () => {
        if (handleBack()) return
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

  // Android 系统分享导入（ACTION_SEND / ACTION_SEND_MULTIPLE）：直接进入今天的手账并打开 CaptureSheet 队列
  useEffect(() => {
    return listenSharedImages((photos) => {
      if (photos.length === 0) return
      const today = dateKey()
      setPicker(false)
      if (inEditor.current) {
        setEditor({ date: today, photos })
        requestPersist()
      } else {
        open({ date: today, photos })
      }
    })
  }, [open])

  const capture = async (source: 'camera' | 'album') => {
    setPicker(false)
    const photos = await pickPhotos(source)
    if (photos.length > 0) open({ date: dateKey(), photos })
  }

  if (editor) {
    return (
      <>
        <Editor
          key={editor.date}
          date={editor.date}
          pages={pages}
          initialPhoto={editor.photo}
          initialPhotos={editor.photos}
          initialSticker={editor.sticker}
          onSwitchDate={(date) => setEditor({ date })}
          onBack={() => history.back()}
        />
        <ToastHost />
      </>
    )
  }

  return (
    <div className="app">
      <main className="scroll">
        {tab === 'journal' && (
          <Home pages={pages} library={library} onOpen={(date) => open({ date })} onCapture={() => setPicker(true)} />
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
      <ToastHost />
    </div>
  )
}
