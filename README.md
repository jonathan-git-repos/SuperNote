<p align="center"><img src="build/icon.png" alt="SuperNote" width="96"></p>

# SuperNote

SuperNote 是一款面向 Windows 的本地可视化笔记应用。可以在同一块画板上整理便签、待办、链接、图片和 Markdown 长笔记，用连线表示关系，或把一组相关内容放进子画板。无需注册账号。

## 从源码运行

使用 Windows x64、Git 和 Node.js（已在 Node.js 26 上测试）。在 PowerShell 中运行

```powershell
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run build
npm start
```

首次运行需要下载 Electron。开发时可使用 `npm run dev`，它会同时启动 Vite 和 Electron。请先关闭已运行的 SuperNote 实例。

## 开始使用

1. 双击画布空白处新建纯文本便签，双击便签后输入正文，也可把左侧的工具拖到画布上。图片可以从资源管理器拖入，也可以复制后在画板按 Ctrl + V 粘贴。
2. 单击左侧工具栏的「连线」或把它拖到画板上，新建连线，拖动两端可吸附或移离对象，拖动中间的小点调整弧度，连线和淡色引导段属于同一条曲线，两端会沿对象边缘移动，接近直线时会自动吸附。框选可以选中连线，右键可更改颜色、粗细和线型。
3. 双击笔记卡片进入长文编辑器，可插入图片、表格、代码和数学公式，也可以编辑 Markdown 源码。
4. 双击文件夹进入子画板。点击左上角的应用标志返回工作台，可以查看、打开或切换工作区。

拖动画板上的分组、文件夹或卡片时，靠近其他对象的边缘或中心会自动吸附。按住 Alt 可暂时关闭吸附。多选后可用顶部工具栏对齐、等距分布或排成网格。

拖动便签或图片的右下角可调整大小，图片会保持原有比例。单击便签可选中并拖动，双击进入文字编辑和拖选，点击画布空白处退出编辑。其他对象采用固定尺寸，分组、链接和笔记的宽度一致。鼠标靠近边缘中点时显示连线点。分组内便签和图片的宽度不超过分组。调整时按 Esc 取消，双击右下角恢复自动高度，组内卡片也会恢复自动宽度。

在「设置」的「画板背景」中可选择纯色或暗点。默认使用暗点，选择会保存在本机。

### 每日工作安排

把「日历」从左侧工具栏拖到画布或分组，点击日期即可写当天的安排。直接在正文中排版、勾选待办。选中文字后可用工具栏或快捷键设置标题（Ctrl + 2）、加粗（Ctrl + B）、无序列表（Ctrl + Shift + 8）、编号列表（Ctrl + Shift + 7）和待办（Ctrl + Shift + 9）。

用编辑窗顶部的箭头或 Ctrl + PageUp / PageDown 切换前后两天，按 Esc 或 Ctrl + Enter 返回月历。记录会自动保存在该画板的 `board.json` 中，月历用圆点标出已有安排的日期。同一画板可放多张日历，各自的记录互相独立。

### 常用操作

| 操作 | 快捷键或手势 |
| --- | --- |
| 平移画布 | 空格键加拖动，或按住鼠标中键拖动 |
| 缩放画布 | Ctrl + 滚轮 |
| 缩放整个界面 | Ctrl + 加号或减号，Ctrl + 0 复原 |
| 多选 | 按住 Ctrl 或 Shift 点击 |
| 复制选中项 | Ctrl + D |
| 撤销、重做 | Ctrl + Z、Ctrl + Shift + Z |

## 工作区与备份

默认路径为 `./workspace`。相对路径根据程序位置解析，不受启动命令所在目录影响。

| 运行方式 | 默认位置 |
| --- | --- |
| 从源码运行，或运行项目中的 `release/win-unpacked/SuperNote.exe` | 项目根目录下的 `workspace/` |
| 独立存放的便携版或安装版 | `SuperNote.exe` 同级的 `workspace/` |

可在工作台选择其他目录。优先级从高到低为环境变量 `SUPERNOTE_WORKSPACE`、旧变量 `MILA_WORKSPACE`、手动选择的目录、默认目录。选择默认目录后会恢复相对定位。主题、缩放和自选路径保存在系统用户配置目录。默认位置不可写时，应用会提示选择其他目录。

```text
workspace/
├── workspace.json        工作区索引和最近打开记录
├── assets/               图片等资源
├── trash/                回收站
└── 示例画板/
    ├── board.json        卡片、连线与视图
    ├── 会议记录.md       长笔记
    └── 参考资料/
        └── board.json    子画板
```

- 从旧版迁移时，先退出应用。将原工作区完整复制到空的 `workspace/`，或在工作台直接选择原目录。
- 备份时复制整个工作区，包括图片和子画板。卸载、覆盖安装、清理项目或移动便携版前，请将备份保存在程序目录之外。
- 请勿在画板打开期间从外部编辑其中的 Markdown 文件，自动保存可能覆盖外部更改。请将无关的文件夹放在画板目录之外，避免它们被移入回收站。
- 默认工作区由 Git 忽略，构建也不会包含个人笔记。自定义路径建议放在仓库之外。

## 测试与打包

| 命令 | 用途 |
| --- | --- |
| `npm test` | 检查路径解析、数据存储、画板操作与布局等行为 |
| `npm run build` | TypeScript 类型检查和 Vite 构建 |
| `npm run pack:win` | 生成 `release/win-unpacked/`，分发便携版时需复制整个目录 |
| `npm run dist:win` | 额外生成 `release/SuperNote-Setup-<版本>.exe` 安装包 |

应用使用 Electron、React、TypeScript 和 Zustand。界面组件位于 `src/components/`，画板状态和自动保存位于 `src/store/useWorkspace.ts`，工作区路径与文件读写分别由 `electron/workspace-path.cjs` 和 `electron/storage.cjs` 处理。

## 许可证

[MIT](LICENSE)
