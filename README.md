# SuperNote

**English** · [简体中文](README.zh-CN.md)

SuperNote is a local-first visual notebook for **Windows (x64)** and **macOS (Apple Silicon M1 / M2 / M3 / M4)**. Arrange notes, Markdown documents, PDFs, EPUB eBooks, images, links and checklists on an infinite canvas. Connect ideas with arrows, nest boards inside other boards, annotate books side-by-side with clickable citations, and plan each day on a calendar. Your work lives in a plain folder on your computer. No account is required.

![A travel journal board with an original Mount Fuji cover, an editorial column, a production calendar and a print checklist](docs/images/field-journal.png)

*Postcards from Japan* brings a cover design, a draft and a shot list onto one board. Double-click the draft to open the full Markdown editor, then return to the board to see what still needs a photo.

## Installation

### macOS (Apple Silicon — M1 / M2 / M3 / M4)

#### Option 1: Build and install the native `.dmg` on your Mac

1. **Install prerequisites** — Make sure you have **Git** and **Node.js 20+** (22 LTS recommended):
   - Using [Homebrew](https://brew.sh/):
     ```bash
     brew install node git
     ```
   - Or download the **macOS ARM64** installer from [nodejs.org](https://nodejs.org/).
2. **Clone and build the Apple Silicon installer** in Terminal:
   ```bash
   git clone https://github.com/jonathan-git-repos/SuperNote.git
   cd SuperNote
   npm ci
   npm run dist:mac
   ```
3. **Install SuperNote**:
   - Open `release/SuperNote-0.4.0-arm64.dmg` in Finder and drag **SuperNote.app** into **Applications**.
4. **First launch (unsigned local build)**:
   - Because local builds are not notarized with a paid Apple Developer ID, macOS Gatekeeper may warn on first open. Either **Control-click (right-click) `SuperNote.app` → Open**, or run once in Terminal:
     ```bash
     xattr -cr /Applications/SuperNote.app
     ```

#### Option 2: Download an Apple Silicon `.dmg` built via GitHub Actions

If you do not want to install Node.js locally, open this repository on GitHub → **Actions** → **Build macOS (Apple Silicon)** → **Run workflow**, then download the `SuperNote-macOS-arm64` artifact containing `SuperNote-0.4.0-arm64.dmg`. After dragging `SuperNote.app` into **Applications**, run `xattr -cr /Applications/SuperNote.app` once before opening.

#### Option 3: Run from source on macOS

```bash
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run build
npm start
```

### Windows (x64)

1. Install **Git** and **Node.js 20+** from [nodejs.org](https://nodejs.org/).
2. Close any running instance of SuperNote, then run in PowerShell:

```powershell
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run build
npm start
```

To build a portable folder or installer on Windows:
- Portable folder: `npm run pack:win` → `release/win-unpacked/SuperNote.exe`
- Windows installer: `npm run dist:win` → `release/SuperNote-Setup-0.4.0.exe`

For live development on either OS, `npm run dev` starts Vite and Electron together.

**Language** defaults to English. Open **Settings → Language → 简体中文** from the left toolbar to switch immediately. SuperNote remembers the choice on this computer. Existing titles and notes keep their original text.

## Build a board

- **Notes** — Double-click empty space to create one. Drag to move it, or double-click the text to edit and select it. A note needs no title.
- **Files (PDF & EPUB) & Split Notes** — Drag `.pdf` or `.epub` files from Explorer / Finder directly onto the canvas or into a column, or drag the **File** tool from the left rail. Double-click a file icon to read, highlight passages (or drag area boxes in PDFs), add notes, and click **Split Document** to open any sibling document side-by-side. Click **Cite to Doc** to insert clickable color-coded citations that jump straight back to the highlighted page or chapter.
- **Images and links** — Paste a screenshot with `Ctrl+V` / `⌘V` or drag files from your file manager. Drag the lower-right corner of an image to scale it proportionally. Notes can be resized freely. Give link cards a cover and a description.
- **Documents and checklists** — Open a document to write with headings, tables, images, code and math. `Ctrl+/` / `⌘/` switches between visual editing and Markdown source. Long to-do items wrap automatically. Enter adds the next item.
- **Columns and nested boards** — Drag cards into a column to keep them together. Double-click a board icon to open its own canvas. Drag any sibling cards, columns, or multi-selected items directly onto a board icon to move them inside while staying on your current level. Click the **SuperNote** logo in the title bar to return directly to the outermost canvas. Right-click a board icon to choose a built-in symbol or a custom image.
- **Layout** — Objects snap to nearby edges and centers. Hold `Alt` / `Option` to move freely. Drag over empty space to select several objects and use the selection toolbar to align, distribute or arrange them in a grid. Settings offers light and dark themes and solid or dotted backgrounds.

### Map a podcast episode

![A dark board connecting field recordings, interviews and reading to a podcast episode and its three outputs](docs/images/podcast-studio.png)

Each icon in *Field Notes* opens a separate board. The arrows show how recordings, interviews and reading feed into episode 08, then branch into editing, artwork and show notes.

Click or drag **Line** on the left toolbar. Drag either end onto an object, then pull the middle point to bend the line. It snaps straight near the center. Right-click to change the color, weight, style or direction.

### Plan a shoot

![The daily editor for December 18 with a timed plan and a three-item shot checklist](docs/images/day-plan.png)

Drag **Calendar** onto the board or into a column. Click a date to write and check off tasks in place. A dot marks each day with an entry. Each calendar keeps its own plans, so the shoot schedule and the publishing schedule can share a board.

Use **Ctrl+2 / ⌘2** for a heading, **Ctrl+B / ⌘B** for bold, and **Ctrl+Shift+7 / ⌘⇧7**, **8** or **9** for numbered lists, bullets or tasks. **Ctrl/⌘ + PageUp / PageDown** changes the day. **Esc** or **Ctrl+Enter / ⌘Enter** returns to the month.

## Shortcuts

| Action | Windows | macOS |
| --- | --- | --- |
| Pan / zoom canvas | `Space` + drag or middle-drag / `Ctrl` + scroll | `Space` + drag or two-finger scroll / pinch or `⌘` + scroll |
| Zoom PDF / EPUB reader | `Ctrl` + scroll | Pinch or `⌘` + scroll |
| Select multiple objects | Drag a box, or `Ctrl` / `Shift` + click | Drag a box, or `⌘` / `Shift` + click |
| Copy and paste a selection | `Ctrl+C` / `Ctrl+V` | `⌘C` / `⌘V` |
| Duplicate in place with an offset | `Ctrl+D` | `⌘D` |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` | `⌘Z` / `⌘⇧Z` |
| Change interface zoom / reset | `Ctrl` + `+` / `-` / `0` | `⌘` + `+` / `-` / `0` |

Copying a selection keeps its layout and internal connections. While editing text, copy and paste work on the text.

## Local files and backups

- **From source or in-tree builds** (`release/win-unpacked/` or `release/mac-arm64/`): default workspace is `./workspace` in the repository root.
- **Installed macOS app** (`/Applications/SuperNote.app`): default workspace is `~/Library/Application Support/SuperNote/workspace` (never stored inside the read-only `.app` bundle).
- **Standalone Windows copy**: default workspace is `./workspace` beside `SuperNote.exe`.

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

Board JSON stores cards, lines, PDF/EPUB annotations, calendar entries and the view. Documents are real Markdown files. Choose any writable folder in **Settings → Workspace folder**. Location precedence is `SUPERNOTE_WORKSPACE`, legacy `MILA_WORKSPACE`, your chosen folder, then the default. Preferences are stored in the system user profile.

**Back up the entire workspace** outside the application folder before reinstalling, moving or cleaning the project. Close SuperNote before copying or editing files externally. Autosave can overwrite outside changes. Keep unrelated folders out of board directories because cleanup may move them to the trash. The default workspace is excluded from Git and packaged builds. Keep custom workspaces outside the repository.

## Cloud sync & iPhone PWA (Cloudflare)

SuperNote supports optional self-hosted multi-device sync across **macOS**, **Windows**, and **iPhone / iPad PWA** using your own Cloudflare account:

- **Single Worker deployment** (`cloudflare/`): serves the offline-ready iPhone PWA (`dist/`) and the `/api/sync/*` sync API from the same HTTPS origin.
- **Private storage**: board documents and metadata live in your own **Cloudflare D1** database, with streaming 512 KB chunked asset storage in D1 by default (5 GB free, no credit card required) or optional **Cloudflare R2** (10 GB free).
- **Entity-level conflict merge**: local camera positions stay device-private; concurrent edits to different cards, columns, PDF/EPUB annotations or calendar dates merge automatically by ID.
- **iPhone PWA experience**: IndexedDB offline cache, lazy attachment loading, built-in browser EPUB parser, single-finger canvas panning, two-finger pinch zoom, and a bottom mobile toolbar.

See [cloudflare/README.md](cloudflare/README.md) for deployment instructions, then configure your Worker URL and `SYNC_TOKEN` under **Settings → Cloud Sync (Cloudflare)**.

## Development

SuperNote uses Electron, React, TypeScript and Zustand. Start with [components](src/components/), [workspace state](src/store/useWorkspace.ts), [path resolution](electron/workspace-path.cjs) and [storage](electron/storage.cjs).

| Command | Result |
| --- | --- |
| `npm test` | Run workspace, storage, PDF/EPUB, board and layout tests |
| `npm run build` | Type-check and build the renderer |
| `npm run pack:win` | Build portable Windows app in `release/win-unpacked/` |
| `npm run dist:win` | Build Windows installer `release/SuperNote-Setup-<version>.exe` |
| `npm run pack:mac` | Build unpacked Apple Silicon app in `release/mac-arm64/SuperNote.app` (run on macOS) |
| `npm run dist:mac` | Build Apple Silicon `release/SuperNote-<version>-arm64.dmg` & `.zip` (run on macOS) |

Write commit subjects and bodies in English. Keep both README versions in sync.

[MIT license](LICENSE)
