// 编辑页贴纸库选择弹窗：支持实时关键词搜索 + 来源/分类/装饰分组筛选
import { useState } from 'react'
import { CATEGORY_NAME } from '../../ai/taxonomy'
import type { Category } from '../../ai/taxonomy'
import type { StickerMeta } from '../../lib/types'
import { Sheet, StickerImg } from '../common'
import { cssVars } from '../fx'
import { Icon, ThingIcon } from '../icons'
import { DECO_GROUP_LABELS, DECO_GROUP_ORDER, DecoGroupIcon, isDecoMeta } from '../Stickers'
import type { DecoGroup, DecoMeta } from '../Stickers'

export interface LibraryPickerSheetProps {
  library: StickerMeta[]
  filter: string
  onFilter: (next: string) => void
  onPick: (s: StickerMeta) => void
  onClose: () => void
}

export function LibraryPickerSheet({ library, filter, onFilter, onPick, onClose }: LibraryPickerSheetProps) {
  const [query, setQuery] = useState('')

  const userCount = library.filter((s) => !isDecoMeta(s)).length
  const decoCount = library.filter(isDecoMeta).length

  const userCats = [
    ...new Set(
      library
        .filter((s) => !isDecoMeta(s))
        .map((s) => s.category)
        .filter(Boolean),
    ),
  ] as Category[]

  const decoGroups = DECO_GROUP_ORDER.filter((g) =>
    library.some((s) => isDecoMeta(s) && (s as DecoMeta).decoGroup === g),
  )

  const activeFilter =
    filter === 'all' ||
    (filter === 'src:mine' && userCount > 0) ||
    (filter === 'src:deco' && decoCount > 0) ||
    (filter.startsWith('deco:') && decoGroups.includes(filter.slice(5) as DecoGroup)) ||
    (filter.startsWith('cat:') && userCats.includes(filter.slice(4) as Category))
      ? filter
      : 'all'

  const byFilter =
    activeFilter === 'all'
      ? library
      : activeFilter === 'src:mine'
        ? library.filter((s) => !isDecoMeta(s))
        : activeFilter === 'src:deco'
          ? library.filter(isDecoMeta)
          : activeFilter.startsWith('deco:')
            ? library.filter((s) => isDecoMeta(s) && (s as DecoMeta).decoGroup === activeFilter.slice(5))
            : library.filter((s) => !isDecoMeta(s) && s.category === activeFilter.slice(4))

  const normalizedQuery = query.trim().toLowerCase()
  const shown = normalizedQuery
    ? byFilter.filter((s) => {
        const meta = s as DecoMeta
        const label = (s.label ?? '').toLowerCase()
        const catName = s.category ? (CATEGORY_NAME[s.category as Category] ?? '').toLowerCase() : ''
        const decoGroupLabel = meta.decoGroup ? DECO_GROUP_LABELS[meta.decoGroup].toLowerCase() : ''
        const decoHint = (meta.decoHint ?? '').toLowerCase()
        return (
          label.includes(normalizedQuery) ||
          catName.includes(normalizedQuery) ||
          decoGroupLabel.includes(normalizedQuery) ||
          decoHint.includes(normalizedQuery)
        )
      })
    : byFilter

  return (
    <Sheet title="选择贴纸" onClose={onClose}>
      {library.length === 0 ? (
        <div className="empty-note">还没有贴纸，拍一张照片就有啦</div>
      ) : (
        <>
          <div className="lib-picker-search" role="search">
            <span className="lib-picker-search-ic" aria-hidden="true">
              <Icon name="search" size={16} />
            </span>
            <input
              type="search"
              className="lib-picker-search-input"
              placeholder="搜贴纸名称、分类…"
              aria-label="搜索贴纸"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="lib-picker-search-clear"
                onClick={() => setQuery('')}
                aria-label="清空搜索"
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>

          <div className="chips stk-editor-chips">
            <button className={activeFilter === 'all' ? 'on' : ''} onClick={() => onFilter('all')}>
              全部
            </button>
            {userCount > 0 && (
              <button className={activeFilter === 'src:mine' ? 'on' : ''} onClick={() => onFilter('src:mine')}>
                我拍的
              </button>
            )}
            {decoCount > 0 && (
              <button className={activeFilter === 'src:deco' ? 'on' : ''} onClick={() => onFilter('src:deco')}>
                装饰贴纸
              </button>
            )}
            {(userCats.length > 0 || decoGroups.length > 0) && <i className="stk-chip-sep" aria-hidden="true" />}
            {userCats.map((c) => (
              <button
                key={'cat:' + c}
                className={activeFilter === 'cat:' + c ? 'on' : ''}
                onClick={() => onFilter('cat:' + c)}
              >
                <ThingIcon thing={{ name: '', category: c }} size={13} />
                {CATEGORY_NAME[c] ?? c}
              </button>
            ))}
            {decoGroups.map((g) => (
              <button
                key={'deco:' + g}
                className={activeFilter === 'deco:' + g ? 'on' : ''}
                onClick={() => onFilter('deco:' + g)}
              >
                <DecoGroupIcon group={g} size={13} />
                {DECO_GROUP_LABELS[g]}
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <div className="lib-picker-empty" role="status">
              <div className="lib-picker-empty-ic" aria-hidden="true">
                <Icon name="search" size={22} />
              </div>
              <b>{normalizedQuery ? `没有找到「${query.trim()}」` : '这个分类下还没有贴纸'}</b>
              <span>{normalizedQuery ? '换个关键词试试，或清空搜索看看全部贴纸' : '切换其他分类看看吧'}</span>
              <div className="lib-picker-empty-actions">
                {normalizedQuery && (
                  <button type="button" className="lib-picker-empty-btn" onClick={() => setQuery('')}>
                    清空搜索
                  </button>
                )}
                {activeFilter !== 'all' && (
                  <button
                    type="button"
                    className="lib-picker-empty-btn ghost"
                    onClick={() => {
                      onFilter('all')
                      setQuery('')
                    }}
                  >
                    查看全部
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="lib-grid stk-editor-grid" key={activeFilter + ':' + normalizedQuery}>
              {shown.map((s, i) => (
                <button
                  key={s.imgId}
                  className="lib-cell stk-editor-cell"
                  style={cssVars({ '--i': Math.min(i, 11) })}
                  onClick={() => onPick(s)}
                >
                  <StickerImg imgId={s.imgId} />
                  {s.label && <em>{s.label}</em>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  )
}
