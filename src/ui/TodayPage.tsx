import { cnDate, weekday } from '../lib/dates'
import type { PageSummary } from '../lib/store'
import { StickerImg } from './common'
import { Icon, MoodIcon, WeatherIcon } from './icons'

// 示例只使用内置静态图，不创建手账页、贴纸记录或草稿。
function SamplePage({ today }: { today: string }) {
  return (
    <span className="today-sample" aria-hidden="true">
      <span className="sample-flag">示例</span>
      <StickerImg imgId="builtin:pressed-daisy" className="sample-daisy" />
      <StickerImg imgId="builtin:sunny-seal" className="sample-sun" />
      <StickerImg imgId="builtin:retro-ticket" className="sample-ticket" />
      <StickerImg imgId="builtin:plaid-tape" className="sample-tape" />
      <span className="sample-note">
        <small>{cnDate(today)} · {weekday(today)}</small>
        路边的小花，<br />也来坐旋转木马。
      </span>
      <StickerImg imgId="builtin:sparkle-stars" className="sample-stars" />
    </span>
  )
}

interface Props {
  today: string
  page?: PageSummary
  thumbnail: string | null
  onOpen: () => void
  onCapture: (source: 'camera' | 'album') => void
}

export function TodayPage({ today, page, thumbnail, onOpen, onCapture }: Props) {
  return (
    <section className="journal-today" aria-label="今天的手账">
      <div className="journal-today-title">
        <h2>今天的手账</h2>
        <button type="button" onClick={onOpen}>
          <Icon name="edit" size={15} />{page ? '继续写' : '打开空白页'}
        </button>
      </div>
      <button
        type="button"
        className="journal-open-page"
        onClick={onOpen}
        aria-label={page ? '继续编辑今天的手账' : '手账示例，点此打开今天的空白页'}
      >
        {page ? (
          <>
            <span className="journal-preview">
              <span className="journal-preview-paper">
                {thumbnail ? <img src={thumbnail} alt="" /> : <Icon name="journal" size={32} />}
              </span>
            </span>
            <span className="journal-preview-caption">
              {page.weather !== 'unknown' && <WeatherIcon value={page.weather} size={16} />}
              {page.mood !== 'unknown' && <MoodIcon value={page.mood} size={16} />}
              {cnDate(today)} · {page.stickerCount ? `${page.stickerCount} 张贴纸` : '手写记录'}
              {page.commentCount > 0 && ` · ${page.commentCount} 句评语`}
            </span>
          </>
        ) : <SamplePage today={today} />}
      </button>
      <div className="journal-capture">
        <button type="button" className="journal-camera" onClick={() => onCapture('camera')}>
          <Icon name="camera" size={22} />拍一张
        </button>
        <button type="button" onClick={() => onCapture('album')}>
          <Icon name="album" size={21} />从相册选
        </button>
      </div>
      {!page && <p className="journal-capture-hint">选几张照片，自动排成一页手账</p>}
    </section>
  )
}
