// 平台相关：拍照/选图、分享保存、PWA 安装
import { Capacitor } from '@capacitor/core'
import { warmup } from '../ai/client'

export const isNative = Capacitor.isNativePlatform()

export const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true

// ---------- 拍照 / 选图 ----------

export const MAX_PICK_PHOTOS = 6
type PhotoNotice = (message: string) => void

function pickWithInput(source: 'camera' | 'album'): Promise<Blob[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    if (source === 'camera') input.setAttribute('capture', 'environment')
    else input.multiple = true
    input.style.display = 'none'
    document.body.appendChild(input)
    let settled = false
    const done = (v: Blob[]) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(v)
    }
    // Web 选图器不能限制多选数量，全部交给草稿队列分批处理。
    input.addEventListener('change', () => done(Array.from(input.files ?? [])), { once: true })
    input.addEventListener('cancel', () => done([]), { once: true })
    input.click()
  })
}

async function pickNative(source: 'camera' | 'album', notice?: PhotoNotice): Promise<Blob[]> {
  const { Camera, MediaTypeSelection } = await import('@capacitor/camera')
  try {
    const webPaths: string[] = []
    let selected = 1
    if (source === 'camera') {
      const r = await Camera.takePhoto({ quality: 90, targetWidth: 1600, targetHeight: 1600, correctOrientation: true })
      if (r.webPath) webPaths.push(r.webPath)
    } else {
      const r = await Camera.chooseFromGallery({
        mediaType: MediaTypeSelection.Photo,
        allowMultipleSelection: true,
        limit: MAX_PICK_PHOTOS,
        quality: 90,
        targetWidth: 1600,
        targetHeight: 1600,
      })
      // 部分相册不遵守系统选择上限。交由编辑器拆成多批，避免静默丢失。
      selected = r.results.length
      for (const item of r.results) {
        if (item.webPath) webPaths.push(item.webPath)
      }
    }
    const blobs: Blob[] = []
    for (const webPath of webPaths) {
      try {
        const res = await fetch(webPath)
        if (!res.ok) continue
        const blob = await res.blob()
        if (blob.size > 0) blobs.push(blob)
      } catch (err) {
        console.warn('[camera] fetch photo failed', err)
      }
    }
    if (blobs.length < selected) notice?.(`有 ${selected - blobs.length} 张照片无法读取，请重新选择`)
    return blobs
  } catch (e) {
    // 用户取消也会走到这里
    console.warn('[camera]', e)
    return []
  }
}

/** 必须在用户点击的同步回调里调用（浏览器要求文件选择由手势触发）；原生选择器每批 6 张 */
export async function pickPhotos(source: 'camera' | 'album', notice?: PhotoNotice): Promise<Blob[]> {
  const picking = isNative ? pickNative(source, notice) : pickWithInput(source)
  void warmup(isNative).catch(() => undefined)
  return picking
}

// ---------- Android 系统分享导入（ACTION_SEND / ACTION_SEND_MULTIPLE） ----------

interface SharedImagesWindow extends Window {
  __PICKDAY_SHARED_PATHS__?: string[]
}

const consumedSharedPaths = new Set<string>()

function rememberConsumedPaths(paths: string[]) {
  for (const p of paths) consumedSharedPaths.add(p)
  if (consumedSharedPaths.size > 64) {
    const excess = consumedSharedPaths.size - 64
    let i = 0
    for (const p of consumedSharedPaths) {
      consumedSharedPaths.delete(p)
      if (++i >= excess) break
    }
  }
}

/** 监听 Android 系统「分享到拾光」传入的图片文件，转换为 Blob[] 后回调；Web 端为空实现 */
export function listenSharedImages(cb: (blobs: Blob[]) => void, notice?: PhotoNotice): () => void {
  if (!isNative) return () => {}

  const sharedWin = window as SharedImagesWindow
  let disposed = false

  const consume = async (incoming?: unknown) => {
    const queued = Array.isArray(sharedWin.__PICKDAY_SHARED_PATHS__) ? sharedWin.__PICKDAY_SHARED_PATHS__ : []
    const rawList = Array.isArray(incoming) && incoming.length > 0 ? incoming : queued
    const uniqueNew: string[] = []
    for (const item of rawList) {
      if (typeof item !== 'string') continue
      const p = item.trim()
      if (!p || consumedSharedPaths.has(p) || uniqueNew.includes(p)) continue
      uniqueNew.push(p)
    }

    // 清理已消费路径，保留尚未消费的队列项（如有）
    if (queued.length > 0) {
      const taken = new Set(uniqueNew)
      const remaining = queued.filter((p) => typeof p === 'string' && !taken.has(p.trim()) && !consumedSharedPaths.has(p.trim()))
      sharedWin.__PICKDAY_SHARED_PATHS__ = remaining.length > 0 ? remaining : undefined
    }

    if (uniqueNew.length === 0) return
    rememberConsumedPaths(uniqueNew)

    const blobs: Blob[] = []
    for (const path of uniqueNew) {
      try {
        const src = Capacitor.convertFileSrc(path)
        const res = await fetch(src)
        if (!res.ok) continue
        const blob = await res.blob()
        if (blob.size > 0) blobs.push(blob)
      } catch (err) {
        console.warn('[share-import] failed to load shared file', path, err)
      }
    }

    if (disposed) {
      // 若组件在异步读取完成前已卸载，把路径放回队列避免丢失
      for (const p of uniqueNew) consumedSharedPaths.delete(p)
      sharedWin.__PICKDAY_SHARED_PATHS__ = [...uniqueNew, ...(sharedWin.__PICKDAY_SHARED_PATHS__ ?? [])]
      // 新监听器可能已挂载并检查过空队列，重新触发一次消费通知。
      window.dispatchEvent(new CustomEvent('pickday:shared-images'))
      return
    }
    if (blobs.length < uniqueNew.length) {
      notice?.(`有 ${uniqueNew.length - blobs.length} 张照片无法读取，请重新分享`)
    }
    if (blobs.length > 0) cb(blobs)
  }

  const onSharedEvent = (ev: Event) => {
    const detail = (ev as CustomEvent<unknown>).detail
    void consume(detail)
  }

  window.addEventListener('pickday:shared-images', onSharedEvent)
  if (Array.isArray(sharedWin.__PICKDAY_SHARED_PATHS__) && sharedWin.__PICKDAY_SHARED_PATHS__.length > 0) {
    void consume(sharedWin.__PICKDAY_SHARED_PATHS__)
  }

  return () => {
    disposed = true
    window.removeEventListener('pickday:shared-images', onSharedEvent)
  }
}

// ---------- 分享 / 保存 ----------

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve((fr.result as string).split(',')[1])
    fr.onerror = () => reject(fr.error)
    fr.readAsDataURL(blob)
  })
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** 返回实际发生了什么，方便给提示 */
export async function shareFile(blob: Blob, filename: string, title: string): Promise<'shared' | 'saved' | 'cancelled'> {
  if (isNative) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    const { Share } = await import('@capacitor/share')
    const file = await Filesystem.writeFile({ path: filename, data: await blobToBase64(blob), directory: Directory.Cache })
    try {
      await Share.share({ title, files: [file.uri] })
      return 'shared'
    } catch {
      return 'cancelled'
    }
  }
  const file = new File([blob], filename, { type: blob.type })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
      return 'shared'
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled'
      // 其他错误（比如失去了用户手势）退回到下载
    }
  }
  download(blob, filename)
  return 'saved'
}

// ---------- PWA 安装（Android / 桌面 Chrome） ----------

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPromptEvent | null = null
const listeners = new Set<() => void>()

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  deferred = e as InstallPromptEvent
  listeners.forEach((fn) => fn())
})
window.addEventListener('appinstalled', () => {
  deferred = null
  listeners.forEach((fn) => fn())
})

export const canPromptInstall = () => deferred !== null

export function onInstallChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false
  await deferred.prompt()
  const { outcome } = await deferred.userChoice
  deferred = null
  listeners.forEach((fn) => fn())
  return outcome === 'accepted'
}
