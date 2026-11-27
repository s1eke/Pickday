// 我的：统计、抠图引擎、安装指引、备份
import { useEffect, useRef, useState } from 'react'
import { getSegSpec, setSegModelMode, type SegModelMode } from '../ai/client'
import {
  HD_MODEL_EXPECTED_BYTES,
  deleteHdModel,
  downloadHdModel,
  formatModelBytes,
  getHdModelState,
  type HdDownloadProgress,
  type HdModelState,
} from '../ai/hd-model'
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
  const abortRef = useRef<AbortController | null>(null)

  const [hdState, setHdState] = useState<HdModelState>({
    available: false,
    source: 'none',
    bytes: 0,
    preferredMode: 'standard',
  })
  const [activeMode, setActiveMode] = useState<SegModelMode>('standard')
  const [downloading, setDownloading] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [progress, setProgress] = useState<HdDownloadProgress | null>(null)
  const [hdError, setHdError] = useState<string | null>(null)

  useEffect(() => onInstallChange(() => force((n) => n + 1)), [])

  useEffect(() => {
    let alive = true
    Promise.all([getHdModelState(), getSegSpec().catch(() => null)]).then(([st, spec]) => {
      if (!alive) return
      setHdState(st)
      if (spec) setActiveMode(spec.mode)
      else setActiveMode(st.available ? st.preferredMode : 'standard')
    })
    return () => {
      alive = false
      abortRef.current?.abort()
    }
  }, [])

  const userStickers = library.filter((s) => !s.builtin && !isBuiltinId(s.imgId))
  const comments = pages.reduce((n, p) => n + p.items.filter((i) => i.kind === 'sticker' && i.comment).length, 0)

  const doDownloadHd = async () => {
    if (downloading || switching) return
    setHdError(null)
    setDownloading(true)
    setProgress({ loaded: 0, total: HD_MODEL_EXPECTED_BYTES, percent: 0, sourceLabel: '连接模型源' })
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const res = await downloadHdModel((p) => setProgress(p), ac.signal)
      const spec = await setSegModelMode('hd')
      const nextState = await getHdModelState()
      setHdState({ ...nextState, available: true, bytes: res.bytes || nextState.bytes })
      setActiveMode(spec.mode)
      toast(spec.mode === 'hd' ? '高清抠图模型已就绪并启用' : '模型已缓存，可在下方切换')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        toast('已取消下载')
      } else {
        const msg = err instanceof Error ? err.message : '高清模型下载失败，请稍后重试'
        setHdError(msg)
        toast(msg)
      }
    } finally {
      abortRef.current = null
      setDownloading(false)
      setProgress(null)
    }
  }

  const doCancelDownload = () => {
    abortRef.current?.abort()
  }

  const doSwitchMode = async (mode: SegModelMode) => {
    if (switching || downloading || mode === activeMode) return
    if (mode === 'hd' && !hdState.available) return
    setHdError(null)
    setSwitching(true)
    try {
      const spec = await setSegModelMode(mode)
      setActiveMode(spec.mode)
      if (mode === 'hd' && spec.mode !== 'hd') {
        const nextState = await getHdModelState()
        setHdState(nextState)
        setHdError('高清模型加载失败，已自动切回标准模型')
        toast('高清模型加载失败，已回退标准模式')
      } else {
        setHdState((prev) => ({ ...prev, preferredMode: spec.mode }))
        toast(spec.mode === 'hd' ? '已切换为高清精细抠图 (IS-Net)' : '已切换为标准极速抠图 (TRACER)')
      }
    } catch {
      toast('切换引擎失败，已保持当前模式')
    } finally {
      setSwitching(false)
    }
  }

  const doDeleteHd = async () => {
    if (downloading || switching) return
    setHdError(null)
    setSwitching(true)
    try {
      await deleteHdModel()
      const spec = await setSegModelMode('standard')
      const nextState = await getHdModelState()
      setHdState(nextState)
      setActiveMode(spec.mode)
      toast('已删除高清模型缓存')
    } catch {
      toast('清理缓存失败')
    } finally {
      setSwitching(false)
    }
  }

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

      <section className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>
            <Icon name="scissors" size={16} />
            抠图引擎
          </h3>
          <span className="ver-pill">
            {switching ? '切换中…' : activeMode === 'hd' ? '高清精细 · IS-Net' : '标准极速 · TRACER'}
          </span>
        </div>

        <p className="p">
          {hdState.available
            ? '两套端侧模型均在本机离线运行。拍复杂背景、毛发或杯柄镂空时，推荐开启高清精细模式。'
            : '内置标准极速模型（14 MB）。可按需下载高清精细模型（IS-Net，约 42 MB），一次缓存、永久离线，显著减少发丝与细边毛刺。'}
        </p>

        {isNative && (
          <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
            Android 端会优先尝试系统原生主体分割；离线或无 Google 服务设备自动使用下方本机模型。
          </p>
        )}

        {downloading && progress ? (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: '#fbf3e8',
              border: '1px solid var(--line)',
              marginBottom: 10,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 13,
                marginBottom: 6,
                color: 'var(--ink)',
              }}
            >
              <span>正在下载高清模型（{progress.sourceLabel}）</span>
              <strong style={{ fontVariantNumeric: 'tabular-nums', color: '#b86441' }}>{progress.percent}%</strong>
            </div>
            <div
              style={{
                height: 8,
                borderRadius: 999,
                background: '#eadfce',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${Math.max(3, progress.percent)}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: 'var(--accent)',
                  transition: 'width 0.16s ease-out',
                }}
              />
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: 8,
                fontSize: 12,
                color: 'var(--sub)',
              }}
            >
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatModelBytes(progress.loaded)} / {formatModelBytes(progress.total)}
              </span>
              <button className="btn small" style={{ marginLeft: 0 }} onClick={doCancelDownload}>
                取消下载
              </button>
            </div>
          </div>
        ) : hdState.available ? (
          <>
            <div
              role="radiogroup"
              aria-label="选择抠图引擎"
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                marginBottom: 10,
              }}
            >
              <button
                type="button"
                role="radio"
                aria-checked={activeMode === 'standard'}
                disabled={switching}
                onClick={() => doSwitchMode('standard')}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: activeMode === 'standard' ? '1.5px solid var(--accent)' : '1.5px solid var(--line)',
                  background: activeMode === 'standard' ? 'rgba(229, 143, 107, 0.10)' : '#fff',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 600, fontSize: 14 }}>
                  <span>标准极速</span>
                  {activeMode === 'standard' && <Icon name="check-circle" size={15} />}
                </div>
                <div style={{ fontSize: 12, color: 'var(--sub)', marginTop: 2 }}>TRACER-TE3 · 更快省电</div>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={activeMode === 'hd'}
                disabled={switching}
                onClick={() => doSwitchMode('hd')}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: activeMode === 'hd' ? '1.5px solid var(--accent)' : '1.5px solid var(--line)',
                  background: activeMode === 'hd' ? 'rgba(229, 143, 107, 0.10)' : '#fff',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 600, fontSize: 14 }}>
                  <span>高清精细</span>
                  {activeMode === 'hd' && <Icon name="check-circle" size={15} />}
                </div>
                <div style={{ fontSize: 12, color: 'var(--sub)', marginTop: 2 }}>
                  IS-Net · {formatModelBytes(hdState.bytes || HD_MODEL_EXPECTED_BYTES)}
                </div>
              </button>
            </div>

            {hdState.source !== 'bundled' && (
              <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="hint" style={{ margin: 0 }}>
                  已离线缓存（{formatModelBytes(hdState.bytes || HD_MODEL_EXPECTED_BYTES)}）
                </span>
                <button className="btn small danger" style={{ marginLeft: 0 }} disabled={switching} onClick={doDeleteHd}>
                  <Icon name="trash" size={14} />
                  清理高清缓存
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="row">
            <button className="btn primary" disabled={downloading || switching} onClick={doDownloadHd}>
              <Icon name="download" size={16} />
              下载高清模型（约 {formatModelBytes(HD_MODEL_EXPECTED_BYTES)}）
            </button>
          </div>
        )}

        {hdError && (
          <p className="hint" style={{ color: '#c45343', marginTop: 8 }}>
            {hdError}
          </p>
        )}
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
