import { defineConfig, loadEnv, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
// @ts-ignore -- ESM version SSOT helper (.mjs)
import { resolveVersion } from './scripts/version.mjs'
import { resolveUpdateRepository } from './scripts/update-config.ts'
import pkg from './package.json' with { type: 'json' }

// base 用相对路径：同一份 dist 既能放进 Capacitor，也能部署到任意子路径当 PWA
export default defineConfig(({ mode }): UserConfig => {
  const ver: {
    baseVersion: string
    commitId: string
    fullVersion: string
    versionCode: number
  } = resolveVersion()
  const updateRepository = resolveUpdateRepository(pkg.updates, loadEnv(mode, '.', 'PICKDAY_UPDATE_'))

  return {
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(ver.fullVersion),
      __APP_BASE_VERSION__: JSON.stringify(ver.baseVersion),
      __APP_COMMIT_ID__: JSON.stringify(ver.commitId),
      __APP_VERSION_CODE__: JSON.stringify(ver.versionCode),
      __UPDATE_REPOSITORY__: JSON.stringify(updateRepository),
    },
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: null, // 在 main.tsx 里手动注册（原生壳内不注册 SW）
        includeAssets: ['icons/*.png'],
        manifest: {
          name: '拾光',
          short_name: '拾光',
          description: '拍照抠图做贴纸、自动配评语的日常手账',
          lang: 'zh-CN',
          start_url: '.',
          scope: '.',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#fbf3e8',
          theme_color: '#fbf3e8',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // 应用外壳预缓存；端侧模型、词表和 wasm 体积大，首次用到时再缓存（之后离线可用）
          globPatterns: ['**/*.{js,css,html,png,webp,svg,webmanifest}'],
          globIgnores: ['**/models/**'],
          navigateFallback: 'index.html',
          runtimeCaching: [
            {
              urlPattern: ({ sameOrigin, url }) => sameOrigin && /\/models\/|\.(?:wasm|onnx|bin)$/.test(url.pathname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'ai-assets-v2',
                expiration: { maxEntries: 16 },
                cacheableResponse: { statuses: [200] },
              },
            },
          ],
        },
      }),
    ],
    worker: { format: 'es' },
    // 开发模式下不要预打包 onnxruntime：它要按自身路径去找旁边的 .wasm 文件
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    build: { target: 'es2020', chunkSizeWarningLimit: 1500 },
  }
})
