# SuperNote

[English](README.md) · **简体中文**

SuperNote 是一款在 Windows 上运行的本地可视化笔记应用。你可以在画布上摆放便签、图片、链接和待办清单，用箭头串起想法，用文件夹打开子画板，也可以点开日历安排每天的工作。内容保存在电脑上的工作区文件夹里，无需注册账号。

![《日本手记》画板上的原创富士山封面、编辑工作台、出版日历和印前检查清单](docs/images/field-journal-zh.png)

*《日本手记》* 把封面设计、稿件和拍摄清单放在同一块画板上。双击稿件就能进入 Markdown 编辑器，写完回到画板，就能对照清单看看还缺哪张照片。

## 从源码运行

准备好 Windows x64、Git 和 Node.js。项目已在 Node.js 26 上测试。请先关闭正在运行的 SuperNote，再在 PowerShell 中执行以下命令。

```powershell
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run build
npm start
```

首次安装需要下载 Electron。开发时可用 `npm run dev` 同时启动 Vite 和 Electron。

**界面默认使用英文。** 在工作台或画板打开 **Settings → Language → 简体中文** 即可切换。应用会记住这台电脑上的选择，已有的标题和笔记保留原文。

## 搭建画板

- **便签**　双击空白处新建无标题便签。按住拖动可以移动，双击文字可以编辑和选取。
- **图片和链接**　用 Ctrl+V 粘贴截图，或直接从资源管理器拖入图片。拖动右下角可等比例缩放图片，也可自由调整便签的长宽。链接卡片可添加封面和说明。
- **笔记和待办**　双击笔记卡片，使用标题、表格、图片、代码和数学公式写长文。Ctrl+/ 可切换可视化编辑和 Markdown 源码。待办事项自动换行，按回车新增下一项。
- **分组和文件夹**　把卡片拖入分组，就能一起移动。双击文件夹打开独立的子画板，右键可更换内置图标或使用自己的图片。
- **布局和外观**　移动对象时会自动吸附到附近的边缘或中心，按住 Alt 可暂时关闭。拖动空白处框选多个对象后，可用工具栏对齐、等距分布或排成网格。设置中可选择亮色或暗色主题、纯色或点格背景。

### 规划一期播客

![暗色画板上，现场录音、人物访谈和参考书目汇入第八期，再分别连到节目简介、音频剪辑和封面插画](docs/images/podcast-studio-zh.png)

*《山野来信》* 里的每个文件夹都能打开一块子画板。左边放录音、访谈和参考资料，右边分别管理节目简介、剪辑和封面。顺着箭头就能看清每份素材的用途。

单击或拖出左侧的**连线**工具，把两端拖到对象上，再拖动中间的小点调整弧度。接近直线时会自动吸附。右键可修改颜色、粗细、线型或方向。

### 安排一天的拍摄

![12 月 18 日的日程编辑器，包含集合时间、拍摄清单和午间选片安排](docs/images/day-plan-zh.png)

把**日历**拖到画布或分组里，点击日期就能直接写安排、勾选待办。小圆点表示当天已有记录。每张日历单独保存计划，拍摄和出版可以在同一块画板上分别排期。

用 **Ctrl+2** 设置标题，**Ctrl+B** 加粗，**Ctrl+Shift+7、8、9** 分别插入编号列表、无序列表和待办。按 **Ctrl+PageUp / PageDown** 切换日期，按 **Esc** 或 **Ctrl+Enter** 返回月历。

## 画板快捷键

| 操作 | 快捷键或手势 |
| --- | --- |
| 平移 / 缩放画布 | 空格加拖动或中键拖动 / Ctrl + 滚轮 |
| 多选 | 拖动框选，或按住 Ctrl / Shift 单击 |
| 复制、粘贴选区 | Ctrl+C / Ctrl+V |
| 快速复制并错开放置 | Ctrl+D |
| 撤销 / 重做 | Ctrl+Z / Ctrl+Shift+Z |
| 缩放界面 / 复原 | Ctrl 加加号或减号 / Ctrl+0 |

复制时保留相对位置和内部连线。可连续粘贴，也可在本次运行期间切换到同一工作区的其他画板粘贴。编辑文字时，Ctrl+C 和 Ctrl+V 仍用于文本。

## 本地文件与备份

默认路径为 `./workspace`，根据应用所在位置解析。从源码运行或使用仓库中的 `release/win-unpacked/SuperNote.exe` 时，工作区在仓库根目录。独立便携版或安装版则放在 `SuperNote.exe` 同级目录。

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

画板 JSON 保存卡片、连线、日历记录和视图，长笔记单独保存为 Markdown 文件。可在设置中选择可写目录。路径优先级依次为 `SUPERNOTE_WORKSPACE`、旧变量 `MILA_WORKSPACE`、手动选择的目录和默认目录。个人偏好保存在系统用户配置目录。

重新安装、移动或清理工程前，请把**整个工作区**备份到程序目录之外。复制工作区或从外部修改文件前，请先关闭 SuperNote，避免自动保存覆盖外部修改。请把无关文件夹放在画板目录之外，以免清理时被移入回收站。默认工作区不会被 Git 跟踪或打包，自定义工作区建议放在仓库之外。

## 开发与打包

项目使用 Electron、React、TypeScript 和 Zustand。可从[界面组件](src/components/)、[工作区状态](src/store/useWorkspace.ts)、[路径解析](electron/workspace-path.cjs)和[文件存储](electron/storage.cjs)开始阅读。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 测试工作区、存储、画板和布局 |
| `npm run build` | 检查 TypeScript 类型并构建界面 |
| `npm run pack:win` | 生成便携版，分发时复制整个 `release/win-unpacked/` 目录 |
| `npm run dist:win` | 同时生成 `release/SuperNote-Setup-<版本>.exe` 安装包 |

请使用英文撰写 Git 提交标题和正文，并同步更新两份 README。

[MIT 许可证](LICENSE)
