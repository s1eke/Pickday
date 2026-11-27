# 拾光

一个纯前端的日常手账应用：**拍照 → 自动抠出主体做成贴纸 → 自动配一句评语 → 贴到当天的手账页**。
没有后端，照片不上传，所有数据都在本机。

- **移动优先布局**：适配刘海屏安全区、软键盘、触摸手势
- **端侧精细抠图与手动修边**：Android 原生壳优先调用 ML Kit 主体分割硬件加速，Web / PWA（及兜底）在 Web Worker 中运行升级后的 **TRACER-Efficient-3**（`seg-model.onnx`，14.2MB），配合等比例 Letterbox、小物体双阶段局部精修、中心先验多区块筛选、O(N) 彩色引导滤波与前景边缘去杂色；内置交互式 **修补边缘 / 手动抠图** 面板（支持连通区块一键点选、双指缩放平移与悬浮放大镜画笔擦除/恢复）
- **开放词表中文识别与个人记忆**：基于 **TinyCLIP ViT-40M/32**（`vision-encoder.onnx`，24.0MB）与预计算的 **773 个中文日常概念 + 10 种画面氛围**（`zh-vocab.bin` / `zh-vocab.json`），直接认识奶茶果茶、螺蛳粉/火锅/卤味等中式美食、花草多肉、手账文具、吧唧立牌盲盒等日常小物；还能通过 512 维紧凑向量记住你命名的专属常客（如自家猫咪名字、常喝单品）
- **语境感知评语**：解析照片 EXIF 拍摄时间并与手账页日期对齐，结合物品特征、天气、心情、画面冷暖氛围与本月出镜次数自动写一句贴切不重样的评语；点一下贴纸就能看大图和评语
- **一天一页**：贴纸和文字可以拖动、双指缩放旋转、改字改样式，支持撤销、换纸张、记天气心情
- **导出分享**：整页导出成 1080×1800 的图片，走系统分享或直接保存
- **交互动效**：贴纸「啪」地贴上并迸出星星、抠图时的扫描与剪刀、贴纸预览的镭射反光（手指划过会跟着倾斜）、弹层 / 页面的弹性转场；纯 CSS + 少量 hook，不依赖动画库，系统开启「减少动态效果」时自动关闭
- **Android**：Capacitor 打包 APK（内置原生 `SubjectCutoutPlugin` + 完整离线模型）
- **iOS**：PWA，Safari「添加到主屏幕」安装，离线可用

## 开发

```bash
npm install
npm run dev        # 本地开发，手机和电脑在同一局域网时可以直接用手机访问
npm run build      # 类型检查 + 打包到 dist/
npm run preview    # 预览打包结果（Service Worker 只在打包后生效）
```

模型与中文词表文件已经放在 `public/models/` 里。可通过 `npm run models` 校验资产完整性（若缺失视觉词表会自动调用 `scripts/build-vocab.py` 重建）。

> 手机浏览器里调用摄像头、安装 PWA 都要求 HTTPS（`localhost` 除外）。
> 局域网调试时可以用 `adb reverse tcp:5173 tcp:5173` 把手机的 localhost 转到电脑上。

### 版本号管理（SSOT）

应用版本号采用统一单一数据源（Single Source of Truth），格式为 `0.0.1.<short_commit_id>`：

- **声明源**：`package.json` 中的 `"version"`（如 `"0.0.1"`）是 `major.minor.patch` 基础版本号的唯一声明处。
- **统一解析器**：`scripts/version.mjs` 读取 `package.json` 并拼接 `git rev-parse --short=7 HEAD` 短提交号，输出完整版本号 `0.0.1.<short_commit_id>` 与整数 `versionCode`（可执行 `node scripts/version.mjs` 或 `node scripts/version.mjs --json` 查看）。
- **多端注入**：构建前端时由 `vite.config.ts` 注入到 `src/lib/version.ts`（`APP_VERSION` / `APP_BASE_VERSION` / `APP_COMMIT_ID`）；构建 Android 时由 `android/app/build.gradle` 与 `scripts/build-apk.mjs` 动态解析同一版本号（无 Node 环境时 Gradle 自动回退读取 `package.json` + Git）。

## 打包 Android APK（Capacitor）

工程根目录通过 `.java-version`（`21`）固定 Java 主版本，并需要 Android SDK（platform 36、build-tools 36）。
构建前可运行环境自检，自动探测本机工具链：

```bash
npm run doctor        # 检查 JDK 21 与 Android SDK 路径及来源（支持 --json）
npm run keystore:init # 首次构建前生成本地 Release 签名密钥（android/pickday-release.jks + android/keystore.properties）
npm run apk           # 打包网页 -> cap sync -> gradle assembleRelease -> 签名校验并复制到 release/pickday-release.apk
npm run apk:debug     # 构建调试包 -> 复制到 release/pickday-debug.apk
```

`scripts/toolchain.mjs` 采用跨平台、与项目无关的统一探测顺序（Linux / WSL / macOS / Windows / CI 通用）：

- **JDK 21 四级探测**（强制校验完整 JDK：同时具备 `bin/java` 与 `bin/javac` 且主版本为 `21`）：
  1. **显式环境变量**：`JDK21_HOME`、`JAVA_HOME`（若 `JAVA_HOME` 指向非 21 版本会提示并继续向后查找，避免阻塞构建）。
  2. **版本管理器与用户级共享目录**：`mise`（`~/.local/share/mise/installs/java/*` 等）、`sdkman`（`~/.sdkman/candidates/java/*`）、`asdf`（`~/.asdf/installs/java/*`）、IDE 共享目录（`~/.jdks/*`、`~/.gradle/jdks/*`）以及 `~/.local/jdk-21`、`~/.local/share/jdk/21`。
  3. **系统与 IDE 标准位置**：macOS（`/usr/libexec/java_home -v 21`、Homebrew `openjdk@21`、`/Library/Java/JavaVirtualMachines/*`、Android Studio `jbr`）、Linux/WSL（`/usr/lib/jvm/*`、`/opt/java/*`、`/opt/jdk/*`、Android Studio `jbr`）、Windows（`%ProgramFiles%\Eclipse Adoptium\*`、`Java\*`、`Microsoft\*`、Android Studio `jbr`）。
  4. **PATH 回退**：通过 `java -XshowSettings:properties -version` 解析 `java.home` 并校验版本与 `javac`。
- **Android SDK 探测**：优先读取 `ANDROID_HOME`、`ANDROID_SDK_ROOT`、`android/local.properties`，否则查找各系统标准路径（`~/Android/Sdk`、`~/.local/share/android-sdk`、`~/Library/Android/sdk`、`%LOCALAPPDATA%\Android\Sdk`、`/opt/android-sdk`）。

正式签名产物在 `release/pickday-release.apk`（原始文件在 `android/app/build/outputs/apk/release/app-release.apk`），调试包在 `release/pickday-debug.apk`，可以直接 `adb install` 或传到手机上安装。

> **签名密钥说明**：
> - `android/pickday-release.jks` 与 `android/keystore.properties` 均已被 `.gitignore` 忽略，**切勿提交到 Git**，并请离线妥善备份；也支持通过环境变量 `PICKDAY_KEYSTORE_PATH`、`PICKDAY_STORE_PASSWORD`、`PICKDAY_KEY_ALIAS`、`PICKDAY_KEY_PASSWORD` 注入（格式参考 `android/keystore.properties.example`）。
> - 如果手机上之前装过 `pickday-debug.apk`，首次切换安装正式签名的 `pickday-release.apk` 前，请先在应用内「我的 → 导出备份」，卸载旧调试版后再安装正式版并恢复备份；之后同一证书签名的版本均支持直接覆盖升级。

其他命令：

```bash
npm run cap:sync   # 只打包网页并同步进 android 工程
npm run android    # 同步后用 Android Studio 打开工程
npm run icons      # 重新生成 PWA / Android 的图标和启动图
```

APK 里模型、中文词表和 WASM 都打包在本地，装上之后完全不需要联网。

## iOS：以 PWA 方式安装

1. 把 `dist/` 部署到任意支持 HTTPS 的静态托管（GitHub Pages、Cloudflare Pages、Vercel、Nginx 都行）。
   打包用的是相对路径（`base: './'`），放在子目录下也能正常工作。
2. 在 iPhone / iPad 上用 **Safari** 打开网址。
3. 点底部的 **分享** 按钮 → **添加到主屏幕**。
4. 从主屏幕图标打开，就是全屏的独立应用了。

第一次打开时会在后台把端侧模型与词表（约 40MB，连同 WASM 运行时共约 50MB）缓存下来，之后离线也能抠图和识别。
应用内「我的」页面也有同样的安装指引；Android / 桌面 Chrome 上会显示一键安装按钮。

注意 iOS 上 PWA 的数据和 Safari 是分开存的，而且长期不用可能被系统清理，
重要的手账记得在「我的 → 导出备份」存一份。

## 项目结构

```
src/
  ai/
    worker.ts       Web Worker：调度主体分割与开放词表视觉推理
    client.ts       主线程侧的 Worker 封装
    seg-engine.ts   TRACER-TE3 分割推理会话（WebGPU -> WASM 自动降级）
    mask-refine.ts  Letterbox、双阶段裁剪、连通区块评分、O(N) 彩色引导滤波与前景去杂色
    cutout.ts       抠图管线与白边贴纸 / 无边抠图 / 拍立得生成及毫秒级蒙版重建
    cls-engine.ts   TinyCLIP 开放词表视觉编码与 PKVC Float16 词表/氛围余弦匹配
    recognize.ts    前景聚焦散景多视角取景 + 开放词表与个人贴纸记忆 k-NN 融合
    memory.ts       512 维 Int8 Base64 紧凑特征编解码与个人专属物品记忆检索
    zh-dict.ts      日常中文自填词 → 分类与细粒度语义槽位词典
    taxonomy.ts     24 个手账分类与语义槽位特征定义
    comment.ts      语义槽位防翻车、日期/天气/心情/氛围感知评语生成与去重
  lib/
    exif.ts         纯前端 JPEG / WebP EXIF 拍摄时间解析与补记日期对齐
    native-cutout.ts Android ML Kit Subject Segmentation 原生桥接封装
    store.ts        IndexedDB 存取、备份恢复
    render.ts       把手账页画到 canvas（导出、缩略图）
    tipstyle.ts     文字标签和纸张的外观规格（DOM 与 canvas 共用）
    platform.ts     拍照选图、分享保存、PWA 安装（区分 Web / Capacitor）
    backstack.ts    返回键处理
    version.ts      应用版本号导出（由构建期 SSOT 注入）
  ui/
    Home.tsx          首页：今天、月历、最近的手账
    Editor.tsx        手账编辑页
    CaptureSheet.tsx  拍照后的「做贴纸」确认与语境评语流程
    MaskEditor.tsx    交互式抠图修补面板（对比背景 / 预览白边、区块点选、放大镜画笔）
    Viewer.tsx        点开贴纸：贴纸大图 + 底部评语
    Stickers.tsx      贴纸库
    Me.tsx            统计、安装指引、备份
public/models/    端侧分割模型、开放词表视觉编码器与预计算中文词表
android/          Capacitor Android 工程（含 SubjectCutoutPlugin 原生分割插件）
scripts/          版本号解析（SSOT）、模型校验与词表生成、图标生成、一键打 APK
```

## 评语是怎么来的

1. **前景聚焦多视角取景**：抠图得到主体蒙版后，自动对主体特写框外的杂乱背景做柔和镜头散景虚化，连同镜像视角与宽幅环境视角一起送进 TinyCLIP 视觉编码器，既看清手里的主角，也感知桌面/阳光/夜色等 10 种画面氛围。
2. **中文开放词表 + 个人记忆融合**：视觉向量在 773 个预计算中文日常概念中做校准匹配，并检索贴纸库里的个人记忆特征（`StickerMeta.embed`）。拍过并命名过的专属好物或自家猫咪，下次再拍能直接认出你的叫法；手输自定义名字也会通过 `zh-dict.ts` 自动推断准确分类。
3. **确认与修边**：确认页可一键切换白边贴纸 / 无边抠图 / 拍立得，或点「修补边缘 / 手动抠图」微调主体轮廓并同步刷新识别结果。
4. **语境与语法保护评语**：解析照片 EXIF 拍摄时间并与当前手账页日期智能对齐（补记往日手账不会串出今天的星期或深夜文案），综合本月第几次拍到、早午晚餐/下午茶时段、天气、心情与画面氛围写一句评语；所有 `{n}` 名词嵌入均经过语义槽位校验，支持「换一句」去重重掷或自由改写。

想加文案或扩充自填词典，可分别编辑 `src/ai/comment.ts` 与 `src/ai/zh-dict.ts`；若要重算开放词表向量，运行 `python3 scripts/build-vocab.py`。

## 已知限制

- 画面里完全没有独立前景主体（如整面墙或大桌面）时会自动退回「拍立得」样式，此时仍可点「手动抠图」手涂提取想要的部分。
- 首次在浏览器中打开需下载缓存约 40MB 端侧模型，建议首次在 Wi-Fi 下使用（缓存后及 Android APK 内均可完全离线运行）。
- 手账只存在本机（IndexedDB），不同设备之间不会同步，换机请用备份文件迁移。

## 模型来源

| 文件 | 用途 | 来源 | 许可 |
| --- | --- | --- | --- |
| `seg-model.onnx` | 显著性主体分割（384×384 uint8 量化） | [TRACER-Efficient-3](https://github.com/Karel911/TRACER)（AAAI 2022） | Apache-2.0 |
| `vision-encoder.onnx` | 开放词表图像特征编码（224×224 4-bit/FP16 混合量化） | [TinyCLIP ViT-40M/32](https://huggingface.co/wkcn/TinyCLIP-ViT-40M-32-Text-19M-LAION400M) | MIT |
| `zh-vocab.bin` / `zh-vocab.json` | 773 个日常中文概念 + 10 种画面氛围预计算向量 | 由 `scripts/build-vocab.py` 基于 TinyCLIP 文本塔离线生成 | MIT |
