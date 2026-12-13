# 版本与发布

[返回首页](../README.md) · [本地构建](development.md) · [测试与 CI](testing.md) · [已发布版本](https://github.com/s1eke/Pickday/releases)

推送到 `master` 或 `main` 会运行 CI。**新建并推送与项目版本一致的 `vX.Y.Z` 标签**，才会在检查通过后生成签名 APK、Web 包和 GitHub Release。

## 版本号

[package.json](../package.json) 的 `version` 是基础版本。[版本脚本](../scripts/version.mjs) 向 Vite、Gradle 和 APK 打包脚本提供同一份版本信息。

```bash
node scripts/version.mjs --json
```

| 字段 | 生成规则 |
| --- | --- |
| `baseVersion` | 三段数字版本号，如 `0.2.0` |
| `fullVersion` | 基础版本加 Git 短提交号。无 Git 信息时后缀为 `dev` |
| `versionCode` | `max(1, major × 1000000 + minor × 1000 + patch)`，用于 Android 比较版本 |

只改提交号不会提高 `versionCode`。准备新版本时递增基础版本，并检查新值高于上次发布的值。

## 首次配置签名

在仓库 **Settings → Secrets and variables → Actions** 中设置以下加密 Secrets。已有发布版本时沿用原证书，避免用户无法覆盖安装。请妥善备份密钥，并限制发布标签的推送权限。

| Actions Secret | 对应内容 |
| --- | --- |
| `PICKDAY_KEYSTORE_BASE64` | 发布 keystore 的 Base64 内容，如本地 `android/pickday-release.jks` 编码后的值 |
| `PICKDAY_STORE_PASSWORD` | `android/keystore.properties` 的 `storePassword` |
| `PICKDAY_KEY_ALIAS` | 同文件的 `keyAlias` |
| `PICKDAY_KEY_PASSWORD` | 同文件的 `keyPassword` |

Base64 编码的签名材料同样需要保密。不要把值写进仓库、构建日志或发布说明。

## 发布一个版本

以下命令在仓库根目录运行，使用 Bash 或 Zsh。以递增补丁版本为例。

### 1. 更新基础版本并准备说明

```bash
npm version patch --no-git-tag-version
tag="v$(node -p 'require("./package.json").version')"
echo "docs/releases/$tag.md"
```

在输出的路径写 Markdown 更新要点，可参考 [v0.2.0 更新说明](releases/v0.2.0.md)。优先说明用户可见的变化、数据迁移和兼容性。无需重复下载步骤，脚本会自动添加。

### 2. 提交并预览

检查版本文件、说明和待发布的代码是否齐全。将它们提交并推送到目标分支，确认[分支 CI](https://github.com/s1eke/Pickday/actions) 通过。切换终端后，可从当前提交重新计算标签。

```bash
tag="v$(node -p 'require("./package.json").version')"
node scripts/release-notes.mjs "$tag"
git status --short
git log -1 --oneline
```

[发布说明脚本](../scripts/release-notes.mjs) 检查标签是否匹配基础版本。说明文件缺失或为空时，脚本列出上一个可达正式版本标签以来最近 30 条非合并提交。没有前一标签时从当前历史取最近 30 条。CI 在有上一版本时还会生成版本比较链接。

### 3. 在已验证的提交上打标签

确认当前提交是要发布的版本，且标签尚未使用。在同一个终端执行下列命令，第二条会触发正式发布。

```bash
git tag -a "$tag" -m "拾光 $tag"
git push origin "refs/tags/$tag"
```

[工作流](../.github/workflows/ci.yml) 会重新执行依赖审计、Web 和 Android 检查。独立的发布任务下载构建产物，使用 Secrets 签名并验证 APK，再创建 Release。签名材料不全、验签失败或版本不匹配都会阻止发布。

### 4. 检查附件

检查 Release 页面上的更新说明，以及三个附件。文件名中的 `vX.Y.Z` 代表实际标签。

- `pickday-vX.Y.Z.apk` 供 Android 13 及以上安装。
- `pickday-web-vX.Y.Z.zip` 供部署 Web 和 PWA，解压后上传 `dist/` 里的文件。
- `SHA256SUMS` 记录上述两个文件的 SHA-256。将三个附件下载到同一目录，执行 `sha256sum -c SHA256SUMS` 核对。

## 应用内检查更新

- **本地源码构建** 默认使用 `updates.provider = "offline"`，版本检查模块不联网。该配置不影响用户主动使用 WebDAV 或下载字体。
- **GitHub 发布构建** 在构建时指定当前 GitHub 仓库，Fork 使用自己的仓库。进入 **我的 → 关于拾光 → 检查更新** 才会请求 GitHub 的公开发布接口。只对更高版本且带有匹配 APK 的正式版提供下载。用户在系统浏览器下载后手动安装。
- **旧版 APK 升级** 先收好草稿并导出备份，再用相同包名和签名覆盖安装。首次启动会清除旧热更新路径和缓存，保留手账数据库。尚未升级的旧 APK 仍按原规则运行。

本地签名构建如需启用手动检查，将 `owner/repo` 替换为目标公开仓库。

```bash
PICKDAY_UPDATE_PROVIDER=github PICKDAY_UPDATE_REPOSITORY=owner/repo npm run apk:release
```

也可设置 `package.json` 中的 `updates.provider` 和 `updates.repository`。环境变量优先。[配置解析](../scripts/update-config.ts) 在 GitHub 模式下要求有效的仓库名。旧变量 `PICKDAY_OTA_ORIGIN` 已停用。

Android 只加载 APK 内置网页，普通构建不生成 `ota-manifest.json`。升级旧站点时一并移除旧清单。仓库保留的清单与差异计算代码供离线测试使用。浏览器和 PWA 通过站点的 Service Worker 更新。
