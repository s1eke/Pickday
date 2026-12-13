# 开发与打包

[返回首页](../README.md) · [测试与素材](testing.md) · [版本发布](releasing.md)

以下命令从仓库根目录运行。Web 开发使用 Node.js 24 和 npm。只有构建 Android 时需要 JDK 和 Android SDK。

## 启动 Web 版

```bash
npm ci
npm run dev
```

打开终端显示的地址。`npm run dev` 默认允许局域网访问。只需本机访问时用 `npm run dev -- --host 127.0.0.1`。请把私人照片放在项目根目录之外，Git 忽略规则无法限制开发服务器访问文件。

手机浏览器使用摄像头和安装 PWA 需要安全上下文。可部署到 HTTPS，或在已授权的 Android 调试设备上运行 `adb reverse tcp:5173 tcp:5173`，再访问手机上的 `http://localhost:5173`。端口应与 Vite 实际监听的端口一致。

| 目的 | 命令或入口 |
| --- | --- |
| 检查类型 | `npm run typecheck` |
| 运行 Web 单测 | `npm test` |
| 检查模型、词表文件和格式 | `npm run models` |
| 生成生产资源 | `npm run build` 先检查类型，再输出 `dist/` |
| 本地验证离线访问 | 构建后运行 `npm run preview`，在「我的」提前加载模型，断网后刷新并试用抠图 |
| 部署 Web / PWA | 将 `dist/` 内的文件上传到 HTTPS 静态站点，保留目录结构。相对路径支持部署到子目录 |

## 构建 Android

应用包名为 `app.pickday.journal`，最低支持 Android 13（API 33）。使用 [JDK 21](../.java-version)、Android SDK Platform 36 和 Build Tools 35.0.0，与 [CI](../.github/workflows/ci.yml) 保持一致。

首次运行先执行 `npm ci`，再检查环境和构建调试包。

```bash
npm run doctor
npm run apk:debug
```

调试包位于 `release/pickday-debug.apk`，无需创建发布证书。调试、自签和官方包共用包名。**签名不同不能直接覆盖安装**，优先在模拟器或专用测试设备上试用。切换签名前先收好草稿，导出 ZIP 备份。

### 找不到工具链

[工具链探测脚本](../scripts/toolchain.mjs) 支持 Linux、WSL、macOS 和 Windows。用 `npm run doctor -- --json` 查看选中的路径及来源。

- JDK 目录需包含 `bin/java` 与 `bin/javac`。脚本优先检查 `JDK21_HOME` 和 `JAVA_HOME`，还会查找 mise、SDKMAN、asdf、系统安装目录、Android Studio 的 JBR 和 PATH。其他 Java 主版本会跳过。
- Android SDK 优先读取 `ANDROID_HOME`、`ANDROID_SDK_ROOT`、`android/local.properties`，再查找系统常用安装目录。
- 直接调用 Gradle Wrapper 时，请先在当前终端设置好 `JAVA_HOME` 和 `ANDROID_HOME`。Windows 使用 `gradlew.bat`。

### 本地签名

**已有发布版本时复用原签名。** 只有为自己创建全新的签名身份时才运行 `npm run keystore:init`。它生成 `android/pickday-release.jks` 和 `android/keystore.properties`，请离线备份并保持在 Git 之外。

签名配置可参考 [keystore.properties.example](../android/keystore.properties.example)。也可通过 `PICKDAY_KEYSTORE_PATH`、`PICKDAY_STORE_PASSWORD`、`PICKDAY_KEY_ALIAS`、`PICKDAY_KEY_PASSWORD` 提供。

```bash
npm run apk:release
```

`npm run apk` 与上面的命令等价。[打包脚本](../scripts/build-apk.mjs) 会构建 Web 资源、同步到 Capacitor、调用 Gradle，再复制到 `release/pickday-release.apk`。找到 `apksigner` 时会自动验签。发布到 GitHub 时使用[独立的签名任务](releasing.md)。

### Android 工程和桌面组件

- `npm run cap:sync` 构建 Web 资源并同步到 Android。若已生成 `dist/`，可只执行 `npx --no-install cap sync android`。
- `npm run android` 同步后在 Android Studio 中打开工程。`npm run icons` 重新生成应用图标和启动图。
- [Capacitor](../capacitor.config.ts) 从 `dist/` 同步网页。[Gradle](../android/app/build.gradle) 另外从 [内置贴纸目录](../src/assets/stickers/) 取雏菊、票根和胶带，供系统组件选择器在 WebView 尚未启动时显示。
- [应用内预览](../src/ui/WidgetPanel.tsx) 使用内置示例。[同步逻辑](../src/lib/widget-sync.ts) 将手账摘要和缩略图传给[原生插件](../android/app/src/main/java/app/pickday/journal/WidgetSyncPlugin.kt)。[组件实现](../android/app/src/main/java/app/pickday/journal/widget/) 负责日期切换、独立翻页和隐私锁下的内容隐藏。

## 本地模型

仓库已包含 [public/models/](../public/models/) 下的运行资源。日常开发无需训练模型。缺少分割模型时请从仓库恢复。缺少视觉编码器或任一词表文件时，`npm run models` 会尝试调用 [build-vocab.py](../scripts/build-vocab.py)，需要 Python 3、NumPy、ONNX、ONNX Runtime、PyTorch 和 Transformers。

| 文件 | 用途 | 来源 | 许可 |
| --- | --- | --- | --- |
| `seg-model.onnx` | 主体分割，384×384，uint8 量化 | [TRACER-Efficient-3](https://github.com/Karel911/TRACER) | Apache-2.0 |
| `vision-encoder.onnx` | 开放词表图像特征编码，4-bit/FP16 混合量化 | [TinyCLIP ViT-40M/32](https://huggingface.co/wkcn/TinyCLIP-ViT-40M-32-Text-19M-LAION400M) | MIT |
| `zh-vocab.bin`、`zh-vocab.json` | 773 个中文概念和 10 种氛围的预计算向量及元数据 | 由构建脚本使用 TinyCLIP 文本塔生成 | MIT |
