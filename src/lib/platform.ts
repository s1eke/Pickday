// 平台相关：拍照/选图、分享保存、PWA 安装
import { Capacitor } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()

export const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true

// ---------- 拍照 / 选图 ----------

function pickWithInput(source: 'camera' | 'album'): Promise<Blob | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    if (source === 'camera') input.setAttribute('capture', 'environment')
    input.style.display = 'none'
    document.body.appendChild(input)
    const done = (v: Blob | null) => {
      input.remove()
      resolve(v)
    }
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => done(null), { once: true })
    input.click()
  })
}

async function pickNative(source: 'camera' | 'album'): Promise<Blob | null> {
  const { Camera, MediaTypeSelection } = await import('@capacitor/camera')
  try {
    let webPath: string | undefined
    if (source === 'camera') {
      const r = await Camera.takePhoto({ quality: 90, targetWidth: 1600, targetHeight: 1600, correctOrientation: true })
      webPath = r.webPath
    } else {
      const r = await Camera.chooseFromGallery({
        mediaType: MediaTypeSelection.Photo,
        allowMultipleSelection: false,
        quality: 90,
        targetWidth: 1600,
        targetHeight: 1600,
      })
      webPath = r.results[0]?.webPath
    }
    if (!webPath) return null
    return await (await fetch(webPath)).blob()
  } catch (e) {
    // 用户取消也会走到这里
    console.warn('[camera]', e)
    return null
  }
}

/** 必须在用户点击的同步回调里调用（浏览器要求文件选择由手势触发） */
export function pickPhoto(source: 'camera' | 'album'): Promise<Blob | null> {
  return isNative ? pickNative(source) : pickWithInput(source)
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
