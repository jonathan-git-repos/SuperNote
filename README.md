# SuperNote

**English** · [简体中文](README.zh-CN.md)

SuperNote is a local-first visual workspace for **macOS (Apple Silicon)**, **Windows (x64)**, and **iPhone / iPad (PWA)**. Arrange notes, Markdown documents, PDFs, EPUB eBooks, images, links, checklists, and calendars on an infinite canvas. Everything is stored locally in plain folders (JSON + `.md` + `assets/`) with optional self-hosted **Cloudflare** sync across all your devices.

![SuperNote visual workspace board](docs/images/field-journal.png)

## Key Features

- **Infinite Canvas & Nested Boards** — Place notes, columns, images, links, checklists, calendars, and arrows; nest boards inside folders and drag items directly into them.
- **Markdown Documents** — Full-page editor with headings, tables, code blocks, images, and KaTeX math (`Ctrl+/` / `⌘/` toggles source view).
- **PDF & EPUB Split Reader** — Read and highlight `.pdf` / `.epub` files side-by-side with a Markdown document and insert clickable back-jumping citations.
- **Local-First Storage** — Every board is a real folder (`board.json` + `.md` files + `assets/`). No account required.
- **Multi-Device Sync & iPhone PWA** — Self-host on your own Cloudflare account (free tier) to sync Mac, Windows, and iPhone/iPad PWA automatically.

## Installation

Requires **Git** and **Node.js 20+** (22 LTS recommended).

### macOS (Apple Silicon: M1 / M2 / M3 / M4)

```bash
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run dist:mac
```

Open `release/SuperNote-0.4.0-arm64.dmg`, drag **SuperNote.app** into **Applications**, then run once in Terminal to clear macOS Gatekeeper quarantine on unsigned local builds:

```bash
xattr -cr /Applications/SuperNote.app
```

*(Alternatively, run from source with `npm run build && npm start`, or build a `.dmg` via GitHub Actions → **Build macOS (Apple Silicon)**.)*

### Windows (x64)

```powershell
git clone https://github.com/jonathan-git-repos/SuperNote.git
cd SuperNote
npm ci
npm run dist:win
```

Run the installer at `release/SuperNote-Setup-0.4.0.exe` (or build a portable folder with `npm run pack:win`, or run from source with `npm run build && npm start`).

> UI defaults to English. Switch anytime in **Settings → Language → 简体中文**.

## Cloud Sync & iPhone PWA (Cloudflare)

Host both the **Sync API** and the **iPhone PWA** on a single free Cloudflare Worker using your own **Cloudflare D1** database (5 GB free, no credit card required; stores boards and chunked attachments, with optional 10 GB R2 support).

### 1. Deploy the Worker & PWA

```bash
cd cloudflare
npm install
npx wrangler login

# Create a D1 database (copy the returned database_id)
npx wrangler d1 create supernote-db --location=apac
cp wrangler.example.jsonc wrangler.jsonc
# Replace REPLACE_WITH_D1_DATABASE_ID in cloudflare/wrangler.jsonc

# Initialize tables, set your private sync token, and deploy
npm run db:migrate:remote
openssl rand -hex 24
npx wrangler secret put SYNC_TOKEN
npm run cf-typegen && npm run deploy
```

Wrangler outputs your HTTPS URL (e.g. `https://supernote-sync.<subdomain>.workers.dev`). See [cloudflare/README.md](cloudflare/README.md) for optional R2 setup.

### 2. Connect Your Devices

- **Mac / Windows**: Open **Settings → Cloud Sync (Cloudflare)** → turn **On** → paste your **Worker URL** and **SYNC_TOKEN** → click **Save & sync now**.
- **iPhone / iPad (PWA)**: Open the Worker URL in **Safari** → tap **Share → Add to Home Screen** → launch from Home Screen → **Settings → Cloud Sync (Cloudflare)** → turn **On** and paste **SYNC_TOKEN** (URL is filled automatically) → tap **Save & sync now**.

All devices automatically converge onto one unified workspace, merge concurrent edits by card/annotation ID, and keep pan/zoom camera views local to each screen.

## Local Files & Shortcuts

- **Default workspace path**:
  - Installed macOS app: `~/Library/Application Support/SuperNote/workspace`
  - Standalone Windows / source build: `./workspace`
  - Change anytime in **Settings → Workspace folder** (override via `SUPERNOTE_WORKSPACE`).
- **Common shortcuts**: `Space` + drag (pan), `Ctrl/⌘` + scroll or pinch (zoom), `Ctrl/⌘ + Z` (undo), `Ctrl/⌘ + C / V / D` (copy / paste / duplicate), `Ctrl/⌘ + + / - / 0` (UI zoom). On iPhone PWA, tap any object for the quick action bar (Open / Options / Copy / Delete) or long-press for the menu.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run Vite + Electron in development mode |
| `npm run build` | Type-check and build the frontend (`dist/`) |
| `npm test` | Run workspace, storage, PDF/EPUB, board, and layout tests |
| `node --test tests/sync-merge.test.mjs` | Run cloud sync merge & consolidation tests |
| `npm run pack:mac` / `npm run dist:mac` | Build macOS ARM64 `.app` / `.dmg` |
| `npm run pack:win` / `npm run dist:win` | Build Windows x64 portable / installer |

Write Git commit messages in English and keep `README.md` and `README.zh-CN.md` in sync.

[MIT License](LICENSE)
