import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initCachedFont } from './lib/font-cache'
import { isNative } from './lib/platform'
import './styles.css'

initCachedFont().catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// 软键盘弹出时（尤其 iOS）布局视口不变、只有可视视口变小，这里把可视视口同步成 CSS 变量给弹层用
const vv = window.visualViewport
if (vv) {
  const sync = () => {
    document.documentElement.style.setProperty('--vvh', vv.height + 'px')
    document.documentElement.style.setProperty('--vvt', vv.offsetTop + 'px')
  }
  vv.addEventListener('resize', sync)
  vv.addEventListener('scroll', sync)
  sync()
}

// PWA：浏览器里注册 Service Worker（离线可用、可安装）；Capacitor 原生壳里资源本来就在本地，不需要
if (!isNative && import.meta.env.PROD) {
  import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
}
