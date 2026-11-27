// 我的：统计、安装指引、备份
import { useEffect, useRef, useState } from 'react'
import { isBuiltinId } from '../lib/builtins'
import { dateKey } from '../lib/dates'
import { canPromptInstall, isIOS, isNative, isStandalone, onInstallChange, promptInstall, shareFile } from '../lib/platform'
import { exportBackup, importBackup } from '../lib/store'
import type { Page, StickerMeta } from '../lib/types'
import { APP_VERSION } from '../lib/version'
import { AppLogo } from './Logo'
import { toast } from './common'
import { CountUp } from './fx'
import { Icon } from './icons'

export function Me({ pages, library, onChange }: { pages: Page[]; library: StickerMeta[]; onChange: () => void }) {
  const [, force] = useState(0)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => onInstallChange(() => force((n) => n + 1)), [])

  const userStickers = library.filter((s) => !s.builtin && !isBuiltinId(s.imgId))
  const comments = pages.reduce((n, p) => n + p.items.filter((i) => i.kind === 'sticker' && i.comment).length, 0)

  const doExport = async () => {
    setBusy(true)
    try {
      const blob = await exportBackup()
      const r = await shareFile(blob, `拾光备份-${dateKey()}.json`, '拾光备份')
      if (r === 'saved') toast('备份文件已保存')
    } catch (e) {
      toast(e instanceof Error ? e.message : '导出失败')
    } finally {
      setBusy(false)
    }
  }

  const doImport = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const r = await importBackup(file)
      toast(`已恢复 ${r.pages} 页手账`)
      onChange()
    } catch (e) {
      toast(e instanceof Error ? e.message : '这个文件读不了')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1>我的</h1>
          <p>慢慢记，拾起的时光会攒成厚厚一本</p>
        </div>
      </header>

      <section className="card stats">
        <div>
          <b>
            <CountUp value={pages.length} />
          </b>
          <span>页手账</span>
        </div>
        <div>
          <b>
            <CountUp value={userStickers.length} />
          </b>
          <span>张自制贴纸</span>
        </div>
        <div>
          <b>
            <CountUp value={comments} />
          </b>
          <span>句评语</span>
        </div>
      </section>

      {!isNative && (
        <section className="card">
          <h3>
            <Icon name="smartphone" size={16} />
            安装到手机
          </h3>
          {isStandalone() ? (
            <p className="p inline-status">
              <Icon name="check-circle" size={16} />
              <span>已经安装好啦，现在就是以 App 的方式在运行</span>
            </p>
          ) : isIOS ? (
            <ol className="steps">
              <li>
                用 <b>Safari</b> 打开本页面
              </li>
              <li>
                点底部工具栏的 <b>分享</b> 按钮（方框加向上箭头）
              </li>
              <li>
                选择 <b>添加到主屏幕</b>
              </li>
              <li>从主屏幕图标打开，全屏使用、离线可用</li>
            </ol>
          ) : canPromptInstall() ? (
            <>
              <p className="p">安装后可以从桌面直接打开，离线也能用。</p>
              <button className="btn primary" onClick={() => promptInstall()}>
                安装到桌面
              </button>
            </>
          ) : (
            <p className="p">
              在浏览器菜单里选择 <b>安装应用</b> 或 <b>添加到主屏幕</b>。iPhone / iPad 请用 Safari 打开后，点分享 →
              添加到主屏幕。
            </p>
          )}
        </section>
      )}

      <section className="card">
        <h3>
          <Icon name="archive" size={16} />
          备份与恢复
        </h3>
        <p className="p">手账只保存在这台设备上。换手机或清理浏览器数据前，记得导出一份备份。</p>
        <div className="row">
          <button className="btn" disabled={busy} onClick={doExport}>
            <Icon name="download" size={16} />
            导出备份
          </button>
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={16} />
            从备份恢复
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => doImport(e.target.files?.[0])} />
        </div>
      </section>

      <section className="card">
        <h3>
          <Icon name="shield" size={16} />
          关于隐私
        </h3>
        <p className="p">
          抠图和识别用的是装在本机的小模型，照片不会上传到任何服务器；所有手账、贴纸都只存在你的设备里。
        </p>
      </section>

      <section className="card brand-card">
        <AppLogo size={48} variant="badge" className="brand-card-logo" />
        <div className="brand-card-body">
          <div className="brand-card-top">
            <strong>拾光</strong>
            <span className="ver-pill">v{APP_VERSION}</span>
          </div>
          <p>拍照抠图做贴纸 · 自动配评语的日常手账</p>
        </div>
      </section>
    </div>
  )
}
