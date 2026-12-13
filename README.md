# 拾光

拾光是一款一天一页的照片手账。选几张照片，先看整页拼贴，再决定要不要改某一张。抠图、识别和评语生成都在设备上运行，无需注册账号。支持浏览器、PWA 和 Android APK。

## 记一页手账

1. 在首页点 **拍一张** 或 **从相册选**。也可以从月历打开某一天再添加照片。Android 还支持从系统相册分享到拾光，系统分享一次最多接收 24 张，超出时会提示。每份草稿最多处理 6 张照片，超过 6 张会拆成多份草稿。
2. 在 **手账草稿** 里预览排版。从首页或系统分享导入时，默认按 EXIF 拍摄日分开。在编辑器里选图，默认合到当前页。可在预览时切换分组方式。缺少时间或拍摄日在未来的照片归入当前页。切换日期分组前，请先清空已写的题记并关闭拍立得上的日期印记。
3. 点 **换个排法** 试试拍立得散落、杂志拼贴、对称网格和时间轴。点某张照片可以设为主角、保留整张照片或进入 **修边与评语**。新页底部可以写一句题记。
4. 点 **收好这一页**。跨日草稿的按钮会标明页数。还在整理时可以提前点，整批处理完成后自动保存。若某张照片失败，点提示重试或移除。点 **稍后** 可以回到首页继续这份草稿。

编辑器支持拖动、双指缩放旋转、磁吸对齐、锁定、翻转、撤销和重做。可以换纸、写字、用画笔涂鸦或擦除整笔。天气和心情默认留空，可自行补记。点 **更多 → 今日小结** 可生成便签。**排版** 可以反复试选，点 **完成** 才会应用，取消或撤销预览不会移走先前贴好的内容。

## 回看与分享

- **首页** 显示今天的手账。还没记录时会展示示例，示例不会存入手账。点往日记录进入翻页本，可横滑或用方向键翻页，点贴纸查看和修改评语。可以按日期、贴纸名、文字、评语、天气和心情查找手账。
- **一周回忆** 在最近 7 天至少有 2 天记录时出现。每天最多挑选一张主角贴纸，优先展示你亲自写过评语的照片，跳过重复图片和视觉上高度相似的照片。点某天可回看原页。有主角贴纸时，可以直接存为时光合集。
- **贴纸库** 可搜索、改名、修改分类、标记装饰贴纸和重复使用。点开贴纸保存名称后，「常客图鉴」才会用这个名字汇总足迹。相同名字的常客可按日期回看，自动猜测的名字不会直接合并。
- **时光合集** 可独立选择日期范围，切换贴纸拼贴、标本图鉴、时光轨迹和封面画报。可以换一批贴纸或仅调整排法，点贴纸回看原页。另支持导出 1080×1800 手账页、3∶4 贴纸评语卡片和月度海报。

## 原照片、编辑素材和隐私

**未完成的草稿会在本机暂存导入的照片，可能包含完整背景和原有 EXIF 信息。** 成功收好手账或选择 **选项 → 舍弃草稿** 后，应用会移除这份草稿。不会删除系统相册中的照片。Android 系统分享导入还会在应用缓存里暂存副本，下次分享导入时清理超过 24 小时的旧文件。

默认只保存成品贴纸、手账内容和相关元数据，例如拍摄时间、贴纸名和本地识别特征。拍立得样式会显示整张画面。想以后继续修边，可在收好前打开 **选项 → 在本机保留编辑素材**。这会额外保存重新编码的 JPEG、蒙版和贴纸样式，JPEG 包含照片背景。打开手账，**选中贴纸 → 更多 → 重新制作 → 另存新版并替换本张**，其他页使用的旧版贴纸保持原样。未保留素材的贴纸无法从成品还原背景。

在 **我的 → 隐私锁** 可以设定 4 位或 6 位数字密码和自动锁定时间。隐私锁控制应用界面的访问，导出的 ZIP 文件没有加密。请将备份存放在可信的位置。

## 升级、备份和换机

1. 换机、清除站点数据、卸载或切换 APK 签名之前，先收好要保留的草稿。进入 **我的 → 备份与存储 → 导出备份 (.zip)**，将文件另存到安全位置。
2. 在新设备选择 **我的 → 备份与存储 → 从备份恢复**，查看冲突日期。可以保留较新内容、仅补缺或用备份覆盖冲突内容。恢复前可先导出本机快照。
3. 如果使用自己的 WebDAV 网盘，在 **我的 → 云端同步** 配置目录，手动上传备份或拉取合并。识别过程无需发送照片。主动上传备份时，网盘将收到与本地 ZIP 相同范围的数据。

ZIP v2 包含已保存的手账、贴纸、时光合集及所选的编辑素材，**不包含未完成草稿**。旧版 ZIP v2 仍可恢复。缺少编辑素材的旧备份可以查看和使用成品贴纸。删除贴纸后，仍被手账或合集引用的图片和编辑素材会保留。可在「备份与存储」扫描并清理已无人引用的图片和过期缩略图。

在同一浏览器和站点更新 Web 版，或用同签名 APK 覆盖升级后，首次读取时会自动为旧手账生成轻量目录，并将旧版贴纸库按图片 ID 拆分存储。迁移事务提交成功后才会删除旧贴纸数组。已有天气、心情和名称原样保留。升级前建议保留一份 ZIP，以便需要回退时恢复升级前的数据。

## 离线使用与本地识别

- **浏览器和 PWA** 首次选图时按需加载模型和词表，也可以联网时在 **我的 → 提前加载抠图与识别** 主动加载。模型、词表和 WASM 运行时合计约 53 MB。生产版通过 Service Worker 缓存资源，离线可用性取决于缓存是否完整、是否被系统清除。
- **Android APK** 已打包本地模型、词表和 WASM。优先使用 ML Kit 主体分割，原生能力不可用时回退到本地 ONNX 管线。APK 还支持每日提醒和两款桌面组件。应用启动和回到前台时不会联网检查版本或下载更新。
- **抠图** 遇到无明显主体的照片会保留整张画面。可在「修边与评语」里用区块选择、框选、擦除或恢复工具调整蒙版。贴纸样式有白边、奶油边、邮票、无边和拍立得。拍立得支持日期印记。
- **识别** 先分析主体视角，结果不明确时再补充其他视角。TinyCLIP 将图像与 773 个中文概念及 10 种氛围匹配，并结合本机已确认的名字。识别可能出错，可点候选名称或自己填写。未识别出物品时仍可保存贴纸。
- **评语** 由本地文案模板生成，参考拍摄时间、手账日期、天气、心情和画面氛围。可以换一句、改写或清空。在 **我的 → 评语语气** 可选温柔拾光、轻松吐槽、简短诗意和吃货日常。字体设置支持按需下载霞鹜文楷。

## 开发和验证

CI 使用 Node.js 24。向 `master`、`main` 推送、发起 PR 或推送新版本标签时，CI 会在安装依赖前通过 npm 官方源审计 `package-lock.json` 中的生产和开发依赖。发现低危及以上的已知漏洞，或审计服务报错，都会停止后续构建和发布。

审计通过后，CI 会运行 Web 单测、类型检查、生产构建和抠图验证，再用同一份 Web 产物运行 Android Release 单测和 APK 构建。分支和 PR 构建不会签名或发布。

```bash
npm audit --package-lock-only --include=dev --audit-level=low --offline=false --registry=https://registry.npmjs.org
npm ci
npm run dev        # 启动 Vite，支持局域网访问
npm run models     # 检查本地模型文件和中文词表
npm run typecheck  # TypeScript 类型检查
npm test           # Vitest 单元测试
node scripts/test-mask-refine.mjs
npm run build      # 类型检查并构建 dist/
npm run preview    # 预览生产版，验证 Service Worker 和离线缓存
```

手机浏览器的摄像头和 PWA 安装需要安全上下文，可使用 HTTPS。Android 通过 USB 调试时，可执行 `adb reverse tcp:5173 tcp:5173` 后访问手机上的 `http://localhost:5173`。

日常开发使用仓库中的 `public/models/`。缺少视觉编码器或中文词表时，`npm run models` 会尝试调用 `python3 scripts/build-vocab.py` 重建，需要 Python 环境及 NumPy、ONNX、ONNX Runtime、PyTorch 和 Transformers。分割模型缺失时请从仓库恢复。

### 关键代码和回归测试

| 功能 | 实现 | 验证 |
| --- | --- | --- |
| 整页草稿、时间分组、续做、保存和重修 | `src/ui/capture/`、`src/ui/CaptureSheet.tsx`、`src/lib/exif.ts` | `tests/photo-draft.test.ts`、`tests/exif.test.ts`、`tests/platform-photos.test.ts` |
| 透明轮廓采样、避让已有内容和自动排版 | `src/ui/editor/sticker-placement.ts`、`src/ui/editor/auto-layout.ts` | `tests/auto-layout.test.ts` |
| 本地推理、蒙版精修、个人记忆和评语 | `src/ai/`、`src/lib/native-cutout.ts` | `tests/recognize.test.ts`、`tests/mask-refine.test.ts`、`tests/memory.test.ts`、`tests/comment.test.ts` |
| IndexedDB 事务、目录、版本和备份 | `src/lib/journal-db.ts`、`src/lib/store.ts`、`src/lib/zip.ts` | `tests/journal-transactions.test.ts`、`tests/store-v02.test.ts`、`tests/collection-store.test.ts` |
| 贴纸库、可见区域加载和图片缓存 | `src/ui/StickerGrid.tsx`、`src/lib/images.ts`、`src/lib/sticker-thumbnail.ts` | `tests/sticker-grid.test.ts`、`tests/images-lru.test.ts` |
| 每周回忆和时光合集 | `src/lib/weekly-story.ts`、`src/ui/WeeklyStory.tsx`、`src/lib/collection-layout.ts` | `tests/weekly-story.test.ts`、`tests/collection-layout.test.ts` |

存储测试用 `fake-indexeddb` 执行事务。修改存储或导入流程后，建议另用浏览器测试跨日选图、稍后继续、收好后重修和 ZIP 恢复。用独立的测试配置验证旧版迁移，避免影响日常手账。

### 版本与更新

`package.json` 的 `version` 声明基础版本。`scripts/version.mjs` 拼接 Git 七位短提交号，生成 `major.minor.patch.<commit>` 及 Android `versionCode`。没有 Git 信息时使用 `dev` 后缀。运行 `node scripts/version.mjs --json` 可查看实际值。Vite、Gradle 和 APK 构建脚本共用这份版本信息。

#### Android 手动更新

- **源码构建** 默认使用 `package.json` 中的 `updates.provider = "offline"`。更新模块不会访问任何服务器。该设置只控制版本检查，WebDAV、字体下载等功能仍可按需使用。
- **GitHub Release APK** 在打版本标签时由 CI 指定当前仓库，Fork 打包时也会使用自己的仓库。进入 **我的 → 关于拾光 → 检查更新** 才会访问 GitHub 的公开发布接口。可以查看更新说明，点 **下载 APK** 后在系统浏览器下载，再手动安装。只有更高版本且有对应 APK 的正式版会显示下载按钮。检查更新不会发送照片或手账内容。
- **旧版升级** 请先保存草稿并导出备份，再用相同包名和签名的新版 APK 覆盖安装。首次启动会清除旧热更新路径和缓存，保留手账数据库。未升级的旧 APK 仍按旧规则检查更新。

本地要启用手动检查，可在构建时同时指定以下两个变量。请将示例仓库替换为自己的公开仓库。

```bash
PICKDAY_UPDATE_PROVIDER=github PICKDAY_UPDATE_REPOSITORY=owner/repo npm run apk:release
```

也可以在 `package.json` 的 `updates` 中配置 `provider` 和 `repository`。环境变量优先。GitHub 模式缺少有效仓库名时会停止构建。旧的 `PICKDAY_OTA_ORIGIN` 不再生效。

Android 只加载 APK 内置的 Web 资源。普通构建不会生成 `ota-manifest.json`，部署静态网站时请同步移除旧清单。增量资源清单和差异计算保留为离线算法，可运行 `npm test -- tests/release-update.test.ts tests/ota-manifest.test.ts` 和 Android 单测验证。浏览器和 PWA 仍通过站点的 Service Worker 更新。

### 通过版本标签发布 GitHub Release

1. 确认 `package.json` 和 `package-lock.json` 中的版本已更新并提交。下一次发版可以用 `npm version patch --no-git-tag-version` 先递增补丁版本。标签必须与基础版本一致，例如 `0.2.0` 对应 `v0.2.0`。
2. 在 [docs/releases/v0.2.0.md](docs/releases/v0.2.0.md) 这样的同名文件里写本版更新内容，和代码一起提交。没有文件时，CI 会列出上一个可达版本标签以来最近 30 条非合并提交。可在根目录运行 `node scripts/release-notes.mjs v0.2.0` 预览。
3. 在要发布的提交上创建并推送标签。以首版为例。

```bash
git tag -a v0.2.0 -m "拾光 v0.2.0"
git push origin refs/tags/v0.2.0
```

新建 `v*` 标签会触发完整 CI。通过后，独立任务签名并验证 APK，创建附有更新说明的 [GitHub Release](https://github.com/s1eke/Pickday/releases)。附件包括 `pickday-v0.2.0.apk`、`pickday-web-v0.2.0.zip` 和 `SHA256SUMS`。下载到同一目录后可用 `sha256sum -c SHA256SUMS` 核对。

签名需要在仓库 **Settings → Secrets and variables → Actions** 中配置以下 Secrets。请沿用已有发布证书，并仅允许受信任的维护者推送发布标签。缺少任意一项或验签失败时，流程会停止发布。

| Actions Secret | 对应本地签名材料 |
| --- | --- |
| `PICKDAY_KEYSTORE_BASE64` | `android/pickday-release.jks` 的 Base64 内容 |
| `PICKDAY_STORE_PASSWORD` | `android/keystore.properties` 中的 `storePassword` |
| `PICKDAY_KEY_ALIAS` | 同文件的 `keyAlias` |
| `PICKDAY_KEY_PASSWORD` | 同文件的 `keyPassword` |

## 打包 Android APK（Capacitor）

工程根目录通过 `.java-version`（`21`）固定 Java 主版本，最低支持 Android 13（`minSdk 33`），构建需要 Android SDK（CI 使用 platform 36、build-tools 35.0.0）与 Node 环境。
构建前可用 `npm run doctor` 检查本机工具链。

```bash
npm run doctor        # 检查 JDK 21 与 Android SDK 路径及来源（支持 --json）
npm run keystore:init # 首次构建前生成本地 Release 签名密钥（android/pickday-release.jks + android/keystore.properties）
npm run apk           # 打包网页 -> cap sync -> gradle assembleRelease -> 签名校验并复制到 release/pickday-release.apk
npm run apk:debug     # 构建调试包 -> 复制到 release/pickday-debug.apk
```

`scripts/toolchain.mjs` 支持 Linux、WSL、macOS、Windows 和 CI 环境。找不到工具链时可按以下顺序检查。

- **JDK 21** 需要同时具备 `bin/java` 和 `bin/javac`。脚本先检查 `JDK21_HOME` 和 `JAVA_HOME`，再查找 mise、SDKMAN、asdf、`~/.jdks` 等用户目录，以及系统 JDK 和 Android Studio 的 `jbr`。最后通过 PATH 上的 `java` 查找安装目录。其他主版本会被跳过。
- **Android SDK** 优先读取 `ANDROID_HOME`、`ANDROID_SDK_ROOT` 和 `android/local.properties`，再查找 `~/Android/Sdk`、`~/.local/share/android-sdk`、`~/Library/Android/sdk`、`%LOCALAPPDATA%\Android\Sdk` 和 `/opt/android-sdk` 等标准位置。

正式签名产物在 `release/pickday-release.apk`（原始文件在 `android/app/build/outputs/apk/release/app-release.apk`），调试包在 `release/pickday-debug.apk`，可以直接 `adb install` 或传到手机上安装。

> **签名密钥与升级**
> - `android/pickday-release.jks` 与 `android/keystore.properties` 均已被 `.gitignore` 忽略，**切勿提交到 Git**，并请离线妥善备份。也支持通过环境变量 `PICKDAY_KEYSTORE_PATH`、`PICKDAY_STORE_PASSWORD`、`PICKDAY_KEY_ALIAS`、`PICKDAY_KEY_PASSWORD` 注入（格式参考 `android/keystore.properties.example`）。
> - 如果手机上之前装过 `pickday-debug.apk`，首次切换安装正式签名的 `pickday-release.apk` 前，请先在应用内「我的 → 备份与存储」导出备份。卸载旧调试版后安装正式版并恢复备份，之后同一证书签名的新版可以直接覆盖升级。

### Android 辅助命令

```bash
npm run cap:sync   # 只打包网页并同步进 android 工程
npm run android    # 同步后用 Android Studio 打开工程
npm run icons      # 重新生成 PWA / Android 的图标和启动图
```

Android 原生相册选择器每次请求最多 6 张，系统分享入口一次最多接收 24 张，超出上限会提示。系统分享使用的临时文件和应用内草稿分开管理。

### Android 桌面组件

在 **我的 → 桌面组件** 预览并选择「今日手账」或「拾光相片」，点 **添加到桌面** 后在系统弹窗中确认。若桌面不支持应用内添加，可长按桌面空白处，在小组件列表里找到拾光。

- **今日手账（4×2）** 展示当天日期、最近七天的记录和手账摘要。最右边的圆点代表今天。
- **拾光相片（2×2）** 放大一张贴纸，保留相片的日期或来源。两款都能拖动调整大小。
- 点卡片打开对应内容，点相机拍照。有多张卡片时，右上角可切换，每个组件独立翻看。开启隐私锁后，桌面隐藏图片、文字摘要、记录状态和快捷操作。

## 安装 Web 和 iOS 版本

1. 将 `dist/` 部署到支持 HTTPS 的静态站点。项目使用相对路径 `base: './'`，可部署到子目录。
2. 在 iPhone 或 iPad 上用 Safari 打开网址，点 **分享 → 添加到主屏幕**，再从主屏幕打开。其他支持安装的浏览器可查看 **我的 → 安装到桌面**。
3. 在准备日常使用的入口保存手账。浏览器与主屏幕应用的存储可能相互独立，换入口前先备份。长期未使用时系统也可能清理本地数据。

## 模型来源

| 文件 | 用途 | 来源 | 许可 |
| --- | --- | --- | --- |
| `seg-model.onnx` | 显著性主体分割（384×384 uint8 量化） | [TRACER-Efficient-3](https://github.com/Karel911/TRACER)（AAAI 2022） | Apache-2.0 |
| `vision-encoder.onnx` | 开放词表图像特征编码（224×224 4-bit/FP16 混合量化） | [TinyCLIP ViT-40M/32](https://huggingface.co/wkcn/TinyCLIP-ViT-40M-32-Text-19M-LAION400M) | MIT |
| `zh-vocab.bin` / `zh-vocab.json` | 773 个日常中文概念 + 10 种画面氛围预计算向量 | 由 `scripts/build-vocab.py` 基于 TinyCLIP 文本塔离线生成 | MIT |
