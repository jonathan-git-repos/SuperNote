# SuperNote

**English** · [简体中文](README.zh-CN.md)

SuperNote is a local-first visual notebook for Windows. Arrange notes, images, links and checklists on a canvas. Connect ideas with arrows, open folders as sub-boards and plan each day on a calendar. Your work lives in a folder on your computer. No account is required.

![A travel journal board with an original Mount Fuji cover, an editorial group, a production calendar and a print checklist](docs/images/field-journal.png)

*Postcards from Japan* brings a cover design, a draft and a shot list onto one board. Double-click the draft to open the full Markdown editor, then return to the board to see what still needs a photo.

## Run from source

Use Windows x64, Git and Node.js. The project has been tested with Node.js 26. Close any running instance of SuperNote, then run these commands in PowerShell.

```powershell
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run build
npm start
```

The first install downloads Electron. For development, `npm run dev` starts Vite and Electron together.

**Language** defaults to English. Choose **Settings → Language → 简体中文** on the workspace or board to switch immediately. SuperNote remembers the choice on this computer. Existing titles and notes keep their original text.

## Build a board

- **Sticky notes** — Double-click empty space to create one. Drag to move it, or double-click the text to edit and select it. A sticky note needs no title.
- **Images and links** — Paste a screenshot with Ctrl+V or drag files from Explorer. Drag the lower-right corner of an image to scale it proportionally. Sticky notes can be resized freely. Give link cards a cover and a description.
- **Notes and checklists** — Open a note to write with headings, tables, images, code and math. Ctrl+/ switches between visual editing and Markdown source. Long to-do items wrap automatically. Enter adds the next item.
- **Groups and folders** — Drag cards into a group to keep them together. Double-click a folder to open its own canvas. Right-click its icon to choose a built-in symbol or an image.
- **Layout** — Objects snap to nearby edges and centers. Hold Alt to move freely. Drag over empty space to select several objects and use the selection toolbar to align, distribute or arrange them in a grid. Settings offers light and dark themes and solid or dotted backgrounds.

### Map a podcast episode

![A dark board connecting field recordings, interviews and reading to a podcast episode and its three outputs](docs/images/podcast-studio.png)

Each folder in *Field Notes* opens a separate board. The arrows show how recordings, interviews and reading feed into episode 08, then branch into editing, artwork and show notes.

Click or drag **Connect** on the left toolbar. Drag either end onto an object, then pull the middle point to bend the line. It snaps straight near the center. Right-click to change the color, weight, style or direction.

### Plan a shoot

![The daily editor for December 18 with a timed plan and a three-item shot checklist](docs/images/day-plan.png)

Drag **Calendar** onto the board or into a group. Click a date to write and check off tasks in place. A dot marks each day with an entry. Each calendar keeps its own plans, so the shoot schedule and the publishing schedule can share a board.

Use **Ctrl+2** for a heading, **Ctrl+B** for bold, and **Ctrl+Shift+7**, **8** or **9** for numbered lists, bullets or tasks. **Ctrl+PageUp / PageDown** changes the day. **Esc** or **Ctrl+Enter** returns to the month.

## Canvas shortcuts

| Action | Shortcut |
| --- | --- |
| Pan / zoom | Space + drag or middle-drag / Ctrl + scroll |
| Select multiple objects | Drag a box, or Ctrl / Shift + click |
| Copy and paste a selection | Ctrl+C / Ctrl+V |
| Duplicate in place with an offset | Ctrl+D |
| Undo / redo | Ctrl+Z / Ctrl+Shift+Z |
| Change interface zoom / reset | Ctrl + plus or minus / Ctrl+0 |

Copying a selection keeps its layout and internal connections. Paste repeatedly or switch boards within the same workspace and app session. While editing text, Ctrl+C and Ctrl+V work on the text.

## Local files and backups

The default path is `./workspace`, resolved from the application location. Source builds and the repository’s `release/win-unpacked/SuperNote.exe` use the repository root. A standalone portable or installed copy uses the folder beside `SuperNote.exe`.

```text
workspace/
├── workspace.json
├── assets/
├── trash/
└── Field journal/
    ├── board.json
    ├── Before the first ferry.md
    └── References/
        └── board.json
```

Board JSON stores cards, connectors, calendar entries and the view. Long notes are Markdown files. Choose a writable folder in Settings. Location precedence is `SUPERNOTE_WORKSPACE`, legacy `MILA_WORKSPACE`, your chosen folder, then the default. Preferences are stored in the system user profile.

**Back up the entire workspace** outside the application folder before reinstalling, moving or cleaning the project. Close SuperNote before copying or editing files externally. Autosave can overwrite outside changes. Keep unrelated folders out of board directories because cleanup may move them to the trash. The default workspace is excluded from Git and packaged builds. Keep custom workspaces outside the repository.

## Development

SuperNote uses Electron, React, TypeScript and Zustand. Start with [components](src/components/), [workspace state](src/store/useWorkspace.ts), [path resolution](electron/workspace-path.cjs) and [storage](electron/storage.cjs).

| Command | Result |
| --- | --- |
| `npm test` | Run workspace, storage, board and layout tests |
| `npm run build` | Type-check and build the renderer |
| `npm run pack:win` | Build the portable app in `release/win-unpacked/`. Distribute the entire folder. |
| `npm run dist:win` | Also build `release/SuperNote-Setup-<version>.exe` |

Write commit subjects and bodies in English. Keep both README versions in sync.

[MIT license](LICENSE)
