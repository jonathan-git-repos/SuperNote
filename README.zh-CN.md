# SuperNote

[English](README.md) · **简体中文**

SuperNote 是一款支持 **Windows (x64)** 和 **macOS（Apple Silicon M1 / M2 / M3 / M4 芯片）** 的本地优先可视化笔记应用。你可以在无限画布上摆放便签、Markdown 长笔记、PDF 与 EPUB 电子书、图片、链接和待办清单，用箭头串起想法，用文件夹嵌套子画板，在分栏中边读 PDF/EPUB 边做带回跳引用的笔记，也可以点开日历安排每天的工作。所有内容都保存在本地文件夹中，无需注册账号。

![《日本手记》画板上的原创富士山封面、编辑工作台、出版日历和印前检查清单](docs/images/field-journal-zh.png)

*《日本手记》* 把封面设计、稿件和拍摄清单放在同一块画板上。双击稿件就能进入 Markdown 编辑器，写完回到画板，就能对照清单看看还缺哪张照片。

## 安装指南

### macOS（M 系列 Apple Silicon 芯片：M1 / M2 / M3 / M4）

#### 方式一：在 Mac 本地打包并安装 `.dmg`（推荐）

1. **安装运行环境** — 需要 **Git** 和 **Node.js 20+**（推荐 Node 22 LTS）：
   - 若已安装 [Homebrew](https://brew.sh/)，打开「终端（Terminal）」执行：
     ```bash
     brew install node git
     ```
   - 或直接前往 [nodejs.org](https://nodejs.org/) 下载 **macOS ARM64** 安装包安装。
2. **拉取代码并打包 Apple Silicon 安装包**：
   ```bash
   git clone https://github.com/jonathan-git-repos/SuperNote.git
   cd SuperNote
   npm ci
   npm run dist:mac
   ```
   打包完成后会在 `release/` 目录生成 `SuperNote-0.4.0-arm64.dmg` 和 `SuperNote-0.4.0-arm64.zip`。
3. **安装应用**：
   - 双击打开 `release/SuperNote-0.4.0-arm64.dmg`，把 **SuperNote.app** 拖入右侧的 **Applications（应用程序）** 文件夹即可。
4. **首次打开说明（本地自签包）**：
   - 由于本地打包未使用付费 Apple 开发者证书公证，首次双击打开时 macOS 可能提示“无法打开”或“已损坏”。只需任选以下一种方式放行一次即可正常使用：
     - 在终端执行一次去隔离属性命令（推荐）：
       ```bash
       xattr -cr /Applications/SuperNote.app
       ```
     - 或在访达（Finder）中按住 **Control** 键单击 `SuperNote.app` → 选择**打开**。

#### 方式二：通过 GitHub Actions 云端打包下载 `.dmg`

如果不想在 Mac 上安装 Node.js，可以直接打开本仓库的 GitHub 页面 → 点击 **Actions** → 选择 **Build macOS (Apple Silicon)** → 点击 **Run workflow**，等待构建完成后下载 Artifact `SuperNote-macOS-arm64` 中的 `.dmg` 安装即可（安装后同样执行一次 `xattr -cr /Applications/SuperNote.app`）。

#### 方式三：在 Mac 上直接从源码运行

```bash
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run build
npm start
```

### Windows (x64)

1. 安装 **Git** 和 **Node.js 20+**（前往 [nodejs.org](https://nodejs.org/) 下载）。
2. 请先关闭正在运行的 SuperNote，再在 PowerShell 中执行：

```powershell
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run build
npm start
```

打包 Windows 版本：
- 绿色便携版：`npm run pack:win` → 生成 `release/win-unpacked/SuperNote.exe`
- Windows 安装包：`npm run dist:win` → 生成 `release/SuperNote-Setup-0.4.0.exe`

在 Windows 或 macOS 上开发调试，均可运行 `npm run dev` 同时启动 Vite 与 Electron。

**界面默认使用英文。** 点击左侧工具栏底部的 **Settings → Language → 简体中文** 即可即时切换，应用会记住你的选择，已有的标题和笔记保留原文。

## 搭建画板

- **便签**　双击空白处新建无标题便签。按住拖动可以移动，双击文字可以编辑和选取。
- **文件（PDF / EPUB）与分栏批注引用**　直接从资源管理器 / 访达将 `.pdf` 或 `.epub` 文件拖入画布或分组，或从左侧拖出 **文件（File）** 工具选择导入。双击图标即可阅读，支持划词 5 色高亮、PDF 区域框选、批注管理，点击右上角 **分栏笔记** 可选择同级画布中的任意 Document 并排打开，并一键将批注以可点击回跳的引用标签插入笔记。
- **图片和链接**　用 `Ctrl+V` / `⌘V` 粘贴截图，或直接拖入图片。拖动右下角可等比例缩放图片，也可自由调整便签的长宽。链接卡片可添加封面和说明。
- **笔记和待办**　双击笔记卡片，使用标题、表格、图片、代码和数学公式写长文。`Ctrl+/` / `⌘/` 可切换可视化编辑和 Markdown 源码。待办事项自动换行，按回车新增下一项。
- **分组和嵌套文件夹（Board）**　把卡片拖入分组即可一起移动；把当前层级的任意卡片、分组或多选对象直接拖到 **Board 图标** 上松手，即可在保持当前层级不变的前提下将它们移入子画板。双击 Board 图标进入子画板，随时点击左上角 **SuperNote Logo** 直接回到最外层画布；右键 Board 可更换 160 个内置图标或自定义图片。
- **布局和外观**　移动对象时会自动吸附到附近的边缘或中心，按住 `Alt` / `Option` 可暂时关闭。拖动空白处框选多个对象后，可用工具栏对齐、等距分布或排成网格。设置中可选择亮色或暗色主题、纯色或点格背景。

### 规划一期播客

![暗色画板上，现场录音、人物访谈和参考书目汇入第八期，再分别连到节目简介、音频剪辑和封面插画](docs/images/podcast-studio-zh.png)

*《山野来信》* 里的每个文件夹都能打开一块子画板。左边放录音、访谈和参考资料，右边分别管理节目简介、剪辑和封面。顺着箭头就能看清每份素材的用途。

单击或拖出左侧的**连线**工具，把两端拖到对象上，再拖动中间的小点调整弧度。接近直线时会自动吸附。右键可修改颜色、粗细、线型或方向。

### 安排一天的拍摄

![12 月 18 日的日程编辑器，包含集合时间、拍摄清单和午间选片安排](docs/images/day-plan-zh.png)

把**日历**拖到画布或分组里，点击日期就能直接写安排、勾选待办。小圆点表示当天已有记录。每张日历单独保存计划，拍摄和出版可以在同一块画板上分别排期。

用 **Ctrl+2 / ⌘2** 设置标题，**Ctrl+B / ⌘B** 加粗，**Ctrl+Shift+7 / ⌘⇧7、8、9** 分别插入编号列表、无序列表和待办。按 **Ctrl/⌘ + PageUp / PageDown** 切换日期，按 **Esc** 或 **Ctrl+Enter / ⌘Enter** 返回月历。

## 快捷键与手势

| 操作 | Windows | macOS |
| --- | --- | --- |
| 平移 / 缩放画布 | `空格` + 拖动或中键拖动 / `Ctrl` + 滚轮 | `空格` + 拖动或触控板双指滚动 / 双指捏合或 `⌘` + 滚轮 |
| 缩放 PDF / EPUB 阅读器 | `Ctrl` + 滚轮 | 触控板双指捏合或 `⌘` + 滚轮 |
| 多选 | 拖动框选，或按住 `Ctrl` / `Shift` 单击 | 拖动框选，或按住 `⌘` / `Shift` 单击 |
| 复制、粘贴选区 | `Ctrl+C` / `Ctrl+V` | `⌘C` / `⌘V` |
| 快速复制并错开放置 | `Ctrl+D` | `⌘D` |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Shift+Z` | `⌘Z` / `⌘⇧Z` |
| 缩放界面 / 复原 | `Ctrl` + `+` / `-` / `0` | `⌘` + `+` / `-` / `0` |

复制时保留相对位置和内部连线。编辑文字时，复制粘贴仍作用于文本。

## 本地文件与备份

- **从源码运行或仓库内构建**（`release/win-unpacked/` 或 `release/mac-arm64/`）：默认工作区为仓库根目录的 `./workspace`。
- **macOS 已安装版本**（`/Applications/SuperNote.app`）：默认工作区为 `~/Library/Application Support/SuperNote/workspace`（避免写入只读的 `.app` 应用包内）。
- **Windows 独立便携版 / 安装版**：默认工作区为 `SuperNote.exe` 同级目录的 `./workspace`。

```text
workspace/
├── workspace.json
├── assets/
├── trash/
└── 日本手记/
    ├── board.json
    ├── 第一班渡船抵达前.md
    └── 参考资料/
        └── board.json
```

画板 JSON 保存卡片、连线、PDF/EPUB 批注、日历记录和视图，长笔记单独保存为 `.md` 文件。随时可在 **设置 → 本地存储路径** 中切换到任意可写文件夹（例如 iCloud Drive、坚果云或自定义目录）。路径优先级依次为 `SUPERNOTE_WORKSPACE`、旧变量 `MILA_WORKSPACE`、手动选择的目录和默认目录。个人偏好保存在系统用户配置目录。

重新安装、移动或清理工程前，请把**整个工作区**备份到程序目录之外。复制工作区或从外部修改文件前，请先关闭 SuperNote，避免自动保存覆盖外部修改。请把无关文件夹放在画板目录之外，以免清理时被移入回收站。默认工作区不会被 Git 跟踪或打包，自定义工作区建议放在仓库之外。

## 云端多设备同步与 iPhone PWA（Cloudflare）

SuperNote 支持通过你自己的 Cloudflare 账号实现 **macOS、Windows 与 iPhone / iPad PWA** 之间的自托管多设备同步：

- **单一 Worker 一体化部署**（`cloudflare/`）：同一 HTTPS 域名同时托管离线可用的 iPhone PWA 前端与 `/api/sync/*` 同步接口，免去跨域配置。
- **数据完全私有**：画板与笔记元数据存放在你个人账号的 **Cloudflare D1** 数据库中；图片、PDF、EPUB 附件默认采用免绑卡的 D1 512 KB 流式分片存储（免费 5 GB），也可随时按需切换至 **Cloudflare R2**（免费 10 GB）。
- **卡片级冲突合并**：画布缩放/平移视角仅保存在各设备本地，双端同时编辑同一画板的不同卡片、分组、PDF/EPUB 批注或日历日期时自动按 ID 合并。
- **iPhone PWA 体验**：基于 IndexedDB 离线缓存、附件按需懒加载、浏览器原生 EPUB 解析、单指拖动画布、双指捏合缩放以及移动端底部工具栏。

部署步骤见 [cloudflare/README.md](cloudflare/README.md)，部署后在桌面端与 iPhone 端的 **设置 → 云端多设备同步（Cloudflare）** 中填入 Worker 地址和 `SYNC_TOKEN` 即可开启双向同步。

## 开发与打包命令

项目使用 Electron、React、TypeScript 和 Zustand。可从[界面组件](src/components/)、[工作区状态](src/store/useWorkspace.ts)、[路径解析](electron/workspace-path.cjs)和[文件存储](electron/storage.cjs)开始阅读。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行工作区、存储、PDF/EPUB、画板与布局测试 |
| `npm run build` | 检查 TypeScript 类型并构建界面 |
| `npm run pack:win` | 生成 Windows 便携版（`release/win-unpacked/`） |
| `npm run dist:win` | 生成 Windows 安装包（`release/SuperNote-Setup-<版本>.exe`） |
| `npm run pack:mac` | 生成 Apple Silicon 应用包 `release/mac-arm64/SuperNote.app`（需在 macOS 运行） |
| `npm run dist:mac` | 生成 Apple Silicon 安装镜像 `release/SuperNote-<版本>-arm64.dmg` 与 `.zip`（需在 macOS 运行） |

请使用英文撰写 Git 提交标题和正文，并同步更新两份 README。

[MIT 许可证](LICENSE)
