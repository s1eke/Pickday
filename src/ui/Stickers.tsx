// 贴纸库：所有抠过的贴纸
import { useState } from 'react'
import { CATEGORY_NAME } from '../ai/taxonomy'
import type { Category } from '../ai/taxonomy'
import { shareFile } from '../lib/platform'
import { getImage, removeFromLibrary } from '../lib/store'
import type { StickerMeta } from '../lib/types'
import { Sheet, StickerImg, toast } from './common'
import { cssVars } from './fx'
import { Icon, ThingIcon } from './icons'

interface Props {
  library: StickerMeta[]
  onChange: () => void
  onUse: (s: StickerMeta) => void
  onCapture: () => void
}

export function Stickers({ library, onChange, onUse, onCapture }: Props) {
  const [cur, setCur] = useState<StickerMeta | null>(null)
  const [filter, setFilter] = useState<string>('all')
  const cats = [...new Set(library.map((s) => s.category).filter(Boolean))] as Category[]
  const shown = filter === 'all' ? library : library.filter((s) => s.category === filter)

  const save = async (s: StickerMeta) => {
    const blob = await getImage(s.imgId)
    if (!blob) return
    const ext = blob.type === 'image/webp' ? 'webp' : 'png'
    const r = await shareFile(blob, `贴纸-${s.label ?? s.imgId}.${ext}`, s.label ?? '贴纸')
    if (r === 'saved') toast('已保存图片')
    setCur(null)
  }

  const remove = async (s: StickerMeta) => {
    await removeFromLibrary(s.imgId)
    setCur(null)
    onChange()
    toast('已从贴纸库删除')
  }

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1>我的贴纸</h1>
          <p>拍过的东西都收在这里，共 {library.length} 张</p>
        </div>
      </header>

      {library.length === 0 ? (
        <div className="today-card">
          <div className="today-emoji">
            <Icon name="scissors-illust" size={40} />
          </div>
          <div className="today-text">
            <b>贴纸库还是空的</b>
            <span>拍照后会自动把主体抠出来，变成一张带白边的贴纸</span>
            <div className="today-actions">
              <button className="btn primary" onClick={onCapture}>
                拍一张试试
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {cats.length > 1 && (
            <div className="chips">
              <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                全部
              </button>
              {cats.map((c) => (
                <button key={c} className={filter === c ? 'on' : ''} onClick={() => setFilter(c)}>
                  <ThingIcon thing={{ name: '', category: c }} size={14} />
                  {CATEGORY_NAME[c] ?? c}
                </button>
              ))}
            </div>
          )}
          <div className="lib-grid page" key={filter}>
            {shown.map((s, i) => (
              <button key={s.imgId} className="lib-cell" style={cssVars({ '--i': Math.min(i, 14) })} onClick={() => setCur(s)}>
                <StickerImg imgId={s.imgId} />
                {s.label && <em>{s.label}</em>}
              </button>
            ))}
          </div>
        </>
      )}

      {cur && (
        <Sheet title={cur.label ?? '贴纸'} onClose={() => setCur(null)}>
          <div className="sticker-detail">
            <StickerImg imgId={cur.imgId} />
          </div>
          <div className="sheet-actions">
            <button className="btn primary" onClick={() => onUse(cur)}>
              贴到今天
            </button>
            <button className="btn" onClick={() => save(cur)}>
              保存 / 分享
            </button>
            <button className="btn danger" onClick={() => remove(cur)}>
              删除
            </button>
          </div>
        </Sheet>
      )}
    </div>
  )
}
