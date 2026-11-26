# 拾光

一个纯前端的日常手账应用：**拍照 → 自动抠出主体做成贴纸 → 自动配一句评语 → 贴到当天的手账页**。
没有后端，照片不上传，所有数据都在本机。

- **移动优先布局**：适配刘海屏安全区、软键盘、触摸手势
- **端侧 AI 抠图**：u2netp 显著性分割模型（4.4MB），在 Web Worker 里用 WASM 推理
- **自动配评语**：MobileNetV2 识别拍到的东西（3.5MB），结合时间、星期、本月拍过几次，给每张贴纸写一句评语；点一下贴纸就能看原图和评语
- **一天一页**：贴纸和文字可以拖动、双指缩放旋转、改字改样式，支持撤销、换纸张、记天气心情
- **导出分享**：整页导出成 1080×1800 的图片，走系统分享或直接保存
- **交互动效**：贴纸「啪」地贴上并迸出星星、抠图时的扫描与剪刀、贴纸预览的镭射反光（手指划过会跟着倾斜）、弹层 / 页面的弹性转场；纯 CSS + 少量 hook，不依赖动画库，系统开启「减少动态效果」时自动关闭
- **Android**：Capacitor 打包 APK
- **iOS**：PWA，Safari「添加到主屏幕」安装，离线可用

## 开发

```bash
npm install
npm run dev        # 本地开发，手机和电脑在同一局域网时可以直接用手机访问
npm run build      # 类型检查 + 打包到 dist/
npm run preview    # 预览打包结果（Service Worker 只在打包后生效）
```

模型文件已经放在 `public/models/` 里。如果缺失，运行 `npm run models` 重新下载。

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
npm run doctor     # 检查 JDK 21 与 Android SDK 路径及来源（支持 --json）
npm run apk        # 打包网页 -> cap sync -> gradle assembleDebug -> 复制到 release/
```

`scripts/toolchain.mjs` 采用跨平台、与项目无关的统一探测顺序（Linux / WSL / macOS / Windows / CI 通用）：

- **JDK 21 四级探测**（强制校验完整 JDK：同时具备 `bin/java` 与 `bin/javac` 且主版本为 `21`）：
  1. **显式环境变量**：`JDK21_HOME`、`JAVA_HOME`（若 `JAVA_HOME` 指向非 21 版本会提示并继续向后查找，避免阻塞构建）。
  2. **版本管理器与用户级共享目录**：`mise`（`~/.local/share/mise/installs/java/*` 等）、`sdkman`（`~/.sdkman/candidates/java/*`）、`asdf`（`~/.asdf/installs/java/*`）、IDE 共享目录（`~/.jdks/*`、`~/.gradle/jdks/*`）以及 `~/.local/jdk-21`、`~/.local/share/jdk/21`。
  3. **系统与 IDE 标准位置**：macOS（`/usr/libexec/java_home -v 21`、Homebrew `openjdk@21`、`/Library/Java/JavaVirtualMachines/*`、Android Studio `jbr`）、Linux/WSL（`/usr/lib/jvm/*`、`/opt/java/*`、`/opt/jdk/*`、Android Studio `jbr`）、Windows（`%ProgramFiles%\Eclipse Adoptium\*`、`Java\*`、`Microsoft\*`、Android Studio `jbr`）。
  4. **PATH 回退**：通过 `java -XshowSettings:properties -version` 解析 `java.home` 并校验版本与 `javac`。
- **Android SDK 探测**：优先读取 `ANDROID_HOME`、`ANDROID_SDK_ROOT`、`android/local.properties`，否则查找各系统标准路径（`~/Android/Sdk`、`~/.local/share/android-sdk`、`~/Library/Android/sdk`、`%LOCALAPPDATA%\Android\Sdk`、`/opt/android-sdk`）。

产物在 `release/pickday-debug.apk`（原始文件在 `android/app/build/outputs/apk/debug/app-debug.apk`），可以直接 `adb install` 或传到手机上安装。

其他命令：

```bash
npm run cap:sync   # 只打包网页并同步进 android 工程
npm run android    # 同步后用 Android Studio 打开工程
npm run icons      # 重新生成 PWA / Android 的图标和启动图
```

要发布正式版，在 Android Studio 里用 Build → Generate Signed App Bundle / APK 生成签名包，
或自行在 `android/app/build.gradle` 里配置 `signingConfigs` 后运行 `./gradlew assembleRelease`。

APK 里模型和 WASM 都打包在本地，装上之后完全不需要联网。

## iOS：以 PWA 方式安装

1. 把 `dist/` 部署到任意支持 HTTPS 的静态托管（GitHub Pages、Cloudflare Pages、Vercel、Nginx 都行）。
   打包用的是相对路径（`base: './'`），放在子目录下也能正常工作。
2. 在 iPhone / iPad 上用 **Safari** 打开网址。
3. 点底部的 **分享** 按钮 → **添加到主屏幕**。
4. 从主屏幕图标打开，就是全屏的独立应用了。

第一次打开时会在后台把模型（约 23MB，含 WASM 运行时）缓存下来，之后离线也能抠图。
应用内「我的」页面也有同样的安装指引；Android / 桌面 Chrome 上会显示一键安装按钮。

注意 iOS 上 PWA 的数据和 Safari 是分开存的，而且长期不用可能被系统清理，
重要的手账记得在「我的 → 导出备份」存一份。

## 项目结构

```
src/
  ai/
    worker.ts     Web Worker：加载并运行两个 ONNX 模型
    client.ts     主线程侧的 Worker 封装
    cutout.ts     抠图管线：预处理 → 蒙版 → 去碎块 → 裁剪 → 白边贴纸 / 拍立得
    taxonomy.ts   识别类别 → 日常叫法 + 分类（美食 / 猫咪 / 文具 …）
    comment.ts    识别结果的取舍 + 评语生成
  lib/
    store.ts      IndexedDB 存取、备份恢复
    render.ts     把手账页画到 canvas（导出、缩略图）
    tipstyle.ts   文字标签和纸张的外观规格（DOM 与 canvas 共用）
    platform.ts   拍照选图、分享保存、PWA 安装（区分 Web / Capacitor）
    backstack.ts  返回键处理
    version.ts    应用版本号导出（由构建期 SSOT 注入）
  ui/
    Home.tsx          首页：今天、月历、最近的手账
    Editor.tsx        手账编辑页
    CaptureSheet.tsx  拍照后的「做贴纸」流程
    Viewer.tsx        点开贴纸：原图 + 底部评语
    Stickers.tsx      贴纸库
    Me.tsx            统计、安装指引、备份
public/models/    端侧模型
android/          Capacitor 生成的 Android 工程
scripts/          版本号解析（SSOT）、下载模型、生成图标、一键打 APK
```

## 评语是怎么来的

1. 抠图得到主体的位置后，同一张照片换四种取景各送进分类模型看一遍，再把概率取平均：
   主体周围的正方形、它的左右翻转、整张照片、正中间的正方形。只看一眼容易被角度和构图带偏。
2. 模型输出的 1000 个类别里，约 760 个被整理成了日常的叫法，归到 23 个分类里（见 `taxonomy.ts`）；
   同一个叫法、同一分类的概率会合并判断，拿不准时只说分类、甚至不说，避免乱认。
   （用 452 张样例照片实测：名字认对的比例从 77.9% 提到 81.6%，认错的从 7.3% 降到 4.6%。
   样例是模型熟悉的那类照片，手机实拍会比这低。）
3. 确认页会列出最可能的几个结果，认错了点一下就能换，也可以自己写名字。
4. 每张贴纸只配**一句评语**：可能带一句开场（`这个月第 3 次拍到咖啡了。`、`今天的午饭是披萨。`），
   再按分类接一句正文。可以换一句，也可以自己改。
5. 评语不摆在手账页上。点一下贴纸，会打开原图，评语显示在底部，在那里也能改、能换。

想加文案或者改叫法，直接改 `src/ai/comment.ts` 里的 `LINES` 和 `src/ai/taxonomy.ts` 里的 `TABLE`。

## 已知限制

- 抠图模型是通用的显著性分割小模型，主体和背景对比明显时效果最好；
  画面里没有明显主体时会自动退回成「拍立得」样式。
- 识别模型只认识 ImageNet 的 1000 类，很多中餐、奶茶之类认不出来，这时只会给出通用的评语，可以自己写名字、改评语。
- 手账只存在本机（IndexedDB），不同设备之间不会同步，换机请用备份文件迁移。

## 模型来源

| 文件 | 用途 | 来源 | 许可 |
| --- | --- | --- | --- |
| `u2netp.onnx` | 主体分割 | [U²-Net](https://github.com/xuebinqin/U-2-Net)，ONNX 版本来自 [rembg](https://github.com/danielgatis/rembg) | Apache-2.0 |
| `mobilenetv2-12-int8.onnx` | 图像分类 | [ONNX Model Zoo](https://github.com/onnx/models) | Apache-2.0 |
