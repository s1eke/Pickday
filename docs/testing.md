# 测试与素材来源

[返回首页](../README.md) · [开发与打包](development.md) · [版本发布](releasing.md)

**运行仓库的自动化测试无需提供照片、连接个人相册或登录网盘。** 抠图回归用例在内存中生成图形和蒙版。Android 组件的渲染测试使用随应用分发的贴纸和虚构记录。CI 不读取开发者电脑中的 `work/` 目录。

## 测试用的是什么

| 测试 | 输入来源 | 重点验证 |
| --- | --- | --- |
| [直边修正](../tests/straight-edges.test.ts) | 用公式绘制倾斜边沿、接触阴影、按钮、缺口、孔洞和椭圆 | 去掉边沿阴影、补浅凹口，保留真实突起和半透明曲线 |
| [蒙版精修](../tests/mask-refine.test.ts) 和 [抠图专项脚本](../scripts/test-mask-refine.mjs) | 生成 RGBA 像素、透明度数组和已知的目标轮廓 | 分割后处理、毛刺与细线、描边、局部擦除与补回。专项脚本还输出误差与耗时 |
| [白边预览](../tests/mask-outline.test.ts) | 用数组模拟偏心、触边、极小和空蒙版 | 预览与成品使用一致的坐标和描边尺寸 |
| [EXIF](../tests/exif.test.ts)、[相册导入](../tests/platform-photos.test.ts) 和 [草稿](../tests/photo-draft.test.ts) | 手工构造 TIFF/JPEG 字节、占位 Blob，模拟相册接口 | 拍摄日期、批量选图、草稿状态和保存 |
| [识别](../tests/recognize.test.ts) 和 [记忆](../tests/memory.test.ts) | 模拟画布、分类输出和特征向量 | 识别结果的选择、命名和相似度判断 |
| [存储迁移](../tests/store-v02.test.ts)、[ZIP](../tests/zip.test.ts) 和 [WebDAV](../tests/webdav.test.ts) | 用 `fake-indexeddb` 创建临时数据库，用字节数组代替图片，模拟网盘响应 | 数据迁移、备份读写、上传和下载，不读取日常手账 |
| [组件同步](../tests/widget-sync.test.ts) 和 [添加请求](../tests/widget-pin.test.ts) | 虚构页面、贴纸 ID、占位字节和模拟的原生桥 | 卡片选择、缓存、锁定时隐藏内容、系统不支持时的回退 |
| [Android 组件渲染](../android/app/src/androidTest/java/app/pickday/journal/WidgetViewsTest.kt) | 内置 [雏菊](../src/assets/stickers/pressed-daisy.webp)、[票根](../src/assets/stickers/retro-ticket.webp) 和虚构日期、标题 | 不同尺寸、双倍字号、锁定后旧图和点击操作是否清除 |

合成图有明确的目标轮廓，适合判断一次改动有没有破坏已知边界。脚本输出的 IoU、误差和耗时只描述这些场景，无法代表真实相册的抠图准确率或手机上的端到端延迟。

[历史评审截图](review/results.md) 使用内置插画和模拟手账。截图仅用于记录当时的界面和测量结果，自动化测试无需读取这些文件。

## 本地运行

使用 Node.js 24，在仓库根目录执行。首次安装依赖需要联网。

```bash
npm ci
npm test
npm run typecheck
node scripts/test-mask-refine.mjs
```

[Vitest 配置](../vitest.config.ts) 只收集 `tests/**/*.test.ts`。可按改动范围单独运行一组。

```bash
npm test -- tests/straight-edges.test.ts tests/mask-refine.test.ts tests/mask-outline.test.ts
npm test -- tests/widget-sync.test.ts tests/widget-pin.test.ts
npm test -- tests/release-update.test.ts tests/release-notes.test.ts tests/ota-manifest.test.ts
```

### Android 单测和设备测试

先按[开发说明](development.md) 配置 JDK 21、Android SDK 和 Node.js。下列命令先构建 Web 资源并同步，再在本机 JVM 上运行 Android Release 单测，无需连接手机或配置发布密钥。

```bash
npm run cap:sync
(cd android && ./gradlew :app:testReleaseUnitTest)
```

Android [组件单测目录](../android/app/src/test/java/app/pickday/journal/widget/) 覆盖日期切换、独立翻页、隐私锁、文案和位图大小。验证实际布局还需 Android 13 或以上的模拟器或专用测试设备。仅运行拾光的两组设备测试可用以下命令。

```bash
(cd android && ./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.package=app.pickday.journal)
```

[内置资源测试](../android/app/src/androidTest/java/app/pickday/journal/BundledAssetsTest.kt) 会启动应用并模拟旧版配置。组件测试会写入随机命名的测试贴纸，用完后删除。只有给测试运行器传入 `screenshots=true` 才会在测试应用的私有目录写入示例预览图。调试包与正式包共用包名，建议使用空白模拟器。

## GitHub CI 会跑哪些检查

[CI 配置](../.github/workflows/ci.yml) 在向 `master` 或 `main` 推送、提交 PR 和推送 `v*` 标签时触发。

1. **Web** 先用 npm 官方源审计锁文件中的生产和开发依赖。发现低危及以上的已知漏洞或审计服务报错都会停止流程。随后安装依赖、运行 Vitest、类型检查、生产构建和抠图专项脚本，确认没有生成旧 OTA 清单。
2. **Android** 下载上一任务生成的 Web 包，同步到 Capacitor，执行 `:app:testReleaseUnitTest` 和 `:app:assembleRelease`。CI 在这一步生成未签名 APK。
3. **签名与发布** 仅在新建有效版本标签且前面任务通过后运行。分支推送和 PR 跳过此任务。CI 当前没有运行模拟器测试或真机拍摄。

可用以下命令在本机复现依赖审计。

```bash
npm audit --package-lock-only --include=dev --audit-level=low --offline=false --registry=https://registry.npmjs.org
```

## 其他回归入口

| 改动范围 | 实现 | 用例 |
| --- | --- | --- |
| 首页、跨月和闰日 | [首页周历](../src/ui/HomeCalendar.tsx)、[日期](../src/lib/dates.ts) | [home-preview](../tests/home-preview.test.ts)、[dates](../tests/dates.test.ts) |
| 抠图、草稿与评语 | [照片处理](../src/ui/capture/process-photo.ts)、[直边修正](../src/ai/straight-edges.ts)、[蒙版](../src/ai/mask-refine.ts)、[评语](../src/ai/comment.ts) | [photo-draft](../tests/photo-draft.test.ts)、[straight-edges](../tests/straight-edges.test.ts)、[mask-refine](../tests/mask-refine.test.ts)、[comment](../tests/comment.test.ts) |
| 轮廓采样、自动排版、避让锁定元素 | [排版](../src/ui/editor/auto-layout.ts)、[贴纸放置](../src/ui/editor/sticker-placement.ts) | [auto-layout](../tests/auto-layout.test.ts) |
| 本机存储、迁移、备份 | [数据库](../src/lib/journal-db.ts)、[存储](../src/lib/store.ts)、[ZIP](../src/lib/zip.ts) | [事务](../tests/journal-transactions.test.ts)、[迁移](../tests/store-v02.test.ts)、[ZIP](../tests/zip.test.ts)、[WebDAV](../tests/webdav.test.ts) |
| 贴纸库和图片缓存 | [贴纸网格](../src/ui/StickerGrid.tsx)、[图片缓存](../src/lib/images.ts) | [sticker-grid](../tests/sticker-grid.test.ts)、[images-lru](../tests/images-lru.test.ts) |
| 一周回忆与时光合集 | [回忆](../src/lib/weekly-story.ts)、[合集排版](../src/lib/collection-layout.ts) | [weekly-story](../tests/weekly-story.test.ts)、[collection-layout](../tests/collection-layout.test.ts)、[collection-store](../tests/collection-store.test.ts) |
| 隐私锁和桌面内容 | [隐私锁](../src/lib/privacy-lock.ts)、[组件同步](../src/lib/widget-sync.ts) | [privacy-lock](../tests/privacy-lock.test.ts)、[widget-sync](../tests/widget-sync.test.ts) |
| 版本发布与更新 | [发布说明](../scripts/release-notes.mjs)、[检查更新](../src/lib/release-update.ts) | [release-notes](../tests/release-notes.test.ts)、[release-update](../tests/release-update.test.ts)、[ota-manifest](../tests/ota-manifest.test.ts) |

## 手动复测与隐私

- **抠图与草稿** 可选用[内置插画](../src/assets/stickers/) 复测多选、稍后继续、收好、重新制作和 ZIP 恢复。检查白边时对比原图、暗底预览和保存后的贴纸。
- **桌面组件** 在测试设备上添加两种尺寸，准备多张卡片。检查一张换图时另一张保持不变、缩放后布局可读、开启隐私锁后旧内容和操作消失。
- **复现真实照片问题** 时仅在获得授权的本地环境使用样本。把照片放在项目之外，避免进入开发服务器、构建目录或 Git。回归用例可用代码重建关键形状。结束后清理裁切图、蒙版、像素缓存和对比截图。
- **提交前** 查看 `git diff --cached --name-status` 和 `git diff --cached --stat`。根目录 `work/` 已列入 Git 忽略规则，适合临时输出。忽略规则无法保护已跟踪文件，也不会阻止强制添加。
