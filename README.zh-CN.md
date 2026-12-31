# SuperNote

[English](README.md) · **简体中文**

SuperNote 是一款支持 **macOS（Apple Silicon）**、**Windows (x64)** 与 **iPhone / iPad（PWA）** 的本地优先可视化笔记应用。你可以在无限画布上自由摆放便签、Markdown 长文、PDF / EPUB 电子书、图片、链接、待办与日历；所有数据以明文文件夹（JSON + `.md` + `assets/`）保存在本地，并支持通过你自己的 **Cloudflare** 账号开启免费多设备同步。

![SuperNote 可视化画板界面](docs/images/field-journal-zh.png)

## 核心功能

- **无限画布与嵌套画板**：支持便签、分组、图片、链接、待办、日历与连线；双击文件夹进入子画板，拖动对象到文件夹图标即可移入。
- **Markdown 长文笔记**：支持标题、表格、代码块、图片与 KaTeX 数学公式（`Ctrl+/` / `⌘/` 切换源码视图）。
- **PDF / EPUB 分栏阅读与引用**：支持划词高亮、PDF 框选批注，可与同级 Markdown 笔记分栏对照，一键插入可点击回跳的引用。
- **本地优先存储**：每块画板对应真实本地文件夹（`board.json` + `.md` + `assets/`），不依赖账号也能完整离线使用。
- **多设备云同步与 iPhone PWA**：自托管在个人 Cloudflare 免费账号下，Mac、Windows 与 iPhone 自动同步到同一份工作区。

## 安装指南

前置环境：**Git** 与 **Node.js 20+**（推荐 Node 22 LTS）。

### macOS（Apple Silicon：M1 / M2 / M3 / M4）

```bash
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run dist:mac
```

打开生成的 `release/SuperNote-0.4.0-arm64.dmg`，将 **SuperNote.app** 拖入 **Applications（应用程序）**；首次打开前在终端执行一次去隔离命令即可：

```bash
xattr -cr /Applications/SuperNote.app
```

*（也可直接源码运行 `npm run build && npm start`，或通过 GitHub Actions → **Build macOS (Apple Silicon)** 云端打包下载 `.dmg`。）*

### Windows (x64)

```powershell
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run dist:win
```

运行 `release/SuperNote-Setup-0.4.0.exe` 安装（或用 `npm run pack:win` 生成绿色便携版，或直接 `npm run build && npm start` 运行）。

> 界面默认英文，随时可在 **Settings → Language → 简体中文** 一键切换。

## Cloudflare 云端同步与 iPhone PWA

通过单个免费 **Cloudflare Worker** 同时托管 **同步 API** 与 **iPhone PWA 前端**，数据保存在你自己的 **Cloudflare D1** 数据库（免费 5 GB，免绑卡，画板与附件自动分片存储；后续也可按需切换至 10 GB 免费 R2）。

### 1. 部署同步服务与 PWA

```bash
cd cloudflare
npm install
npx wrangler login

# 创建 D1 数据库（记下输出的 database_id）
npx wrangler d1 create supernote-db --location=apac
cp wrangler.example.jsonc wrangler.jsonc
# 将 cloudflare/wrangler.jsonc 中的 REPLACE_WITH_D1_DATABASE_ID 替换为真实 database_id

# 初始化表结构、设置私有同步密钥并部署
npm run db:migrate:remote
openssl rand -hex 24
npx wrangler secret put SYNC_TOKEN
npm run cf-typegen && npm run deploy
```

部署完成后会得到你的专属 HTTPS 地址（如 `https://supernote-sync.<子域名>.workers.dev`）。如需启用 R2 存储大附件，见 [cloudflare/README.md](cloudflare/README.md)。

### 2. 连接各设备

- **Mac / Windows 桌面端**：打开 **设置 → 云端多设备同步（Cloudflare）** → 开启开关 → 填入 **Worker URL** 和 **SYNC_TOKEN** → 点击 **保存并立即同步**。
- **iPhone / iPad（PWA）**：在 **Safari** 打开上述 Worker 地址 → 点击 **分享 → 添加到主屏幕** → 从主屏幕打开 → **设置 → 云端多设备同步（Cloudflare）** → 开启开关并粘贴 **SYNC_TOKEN**（地址会自动填好）→ 点击 **保存并立即同步**。

开启后三端会自动收敛为同一块主画板，支持卡片/批注级冲突合并，画布缩放和平移视角各自保存在本机不互相干扰；启动、编辑后、切回前台及前台每 30 秒都会自动同步。

## 本地文件与常用快捷键

- **默认数据目录**：
  - macOS 安装版：`~/Library/Application Support/SuperNote/workspace`
  - Windows 便携版 / 源码运行：`./workspace`
  - 随时可在 **设置 → 本地存储路径** 切换目录（或通过环境变量 `SUPERNOTE_WORKSPACE` 指定）。
- **常用快捷键**：`空格` + 拖动（平移）、`Ctrl/⌘` + 滚轮或双指捏合（缩放）、`Ctrl/⌘ + Z`（撤销）、`Ctrl/⌘ + C / V / D`（复制 / 粘贴 / 快速复制）、`Ctrl/⌘ + + / - / 0`（界面缩放）。手机 PWA 端单击对象弹出快捷操作条（打开 / 更多 / 复制 / 删除），长按呼出完整菜单。

## 开发与打包命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 同时启动 Vite 与 Electron 开发调试 |
| `npm run build` | TypeScript 类型检查并构建前端（`dist/`） |
| `npm test` | 运行工作区、存储、PDF/EPUB、画板与布局测试 |
| `node --test tests/sync-merge.test.mjs` | 运行云端同步合并与主画板收敛测试 |
| `npm run pack:mac` / `npm run dist:mac` | 打包 macOS ARM64 应用包 / `.dmg` 安装镜像 |
| `npm run pack:win` / `npm run dist:win` | 打包 Windows x64 便携版 / `.exe` 安装包 |

请使用英文撰写 Git 提交信息，并保持中英文 README 同步更新。

[MIT 许可证](LICENSE)
