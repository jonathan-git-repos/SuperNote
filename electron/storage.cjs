"use strict";
/**
 * SuperNote workspace storage.
 *
 *   workspace/
 *     workspace.json            index: board order, recents, summaries
 *     assets/                   images & attachments (flat, shared by every board)
 *     trash/                    deleted boards / removed folders & notes / legacy backups
 *     <画板名>/                  one real directory per top-level board
 *       board.json              this board (cards, columns, connectors, view…)
 *       <笔记名>.md              one real Markdown file per long-form note (doc card)
 *       <文件夹名>/              one real sub-directory per folder-board card
 *         board.json            the child board
 *         <笔记名>.md            real Markdown notes in this child board
 *         <更深文件夹名>/
 *           board.json
 *       …
 *
 * Every folder board is a real nested folder and every long-form note (doc card) is a real `.md`
 * file on disk (with standard relative links to `assets/` so external editors like Obsidian, Typora
 * or VS Code can open and edit them directly). Renaming a folder/board/note renames it on disk;
 * deleting moves it to `trash/` so nothing disappears silently.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FORBIDDEN_DIR = new Set(["assets", "trash", "boards", "workspace.json", "board.json", "node_modules", ".mila"]);
const FORBIDDEN_TOP = new Set([...FORBIDDEN_DIR, "workspace"]);
const FORBIDDEN_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const DEFAULT_BOARD_TITLE = "未命名画板";
const DEFAULT_FOLDER_TITLE = "新建文件夹";
const DEFAULT_DOC_TITLE = "未命名笔记";

function randomId(prefix, bytes = 5) {
  return `${prefix}_${crypto.randomBytes(bytes).toString("hex")}`;
}

function createStorage(workspaceDir, tr = (en) => en) {
  const workspaceName = () => tr("My workspace", "我的工作空间");
  const root = path.resolve(workspaceDir);
  const assetsDir = path.join(root, "assets");
  const trashDir = path.join(root, "trash");
  const indexFile = path.join(root, "workspace.json");

  /* ---------------------------------------------------------------- */
  /* Small fs helpers                                                  */
  /* ---------------------------------------------------------------- */

  function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
  }

  function ensure() {
    ensureDir(root);
    ensureDir(assetsDir);
    ensureDir(trashDir);
  }

  function pathExists(p) {
    try {
      fs.accessSync(p);
      return true;
    } catch {
      return false;
    }
  }

  function isDir(p) {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  }

  function atomicWrite(file, text) {
    ensureDir(path.dirname(file));
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmp, text, "utf8");
    try {
      fs.renameSync(tmp, file);
    } catch {
      try {
        fs.copyFileSync(tmp, file);
      } finally {
        try {
          fs.unlinkSync(tmp);
        } catch {
          /* ignore */
        }
      }
    }
  }

  function readJson(file, fallback = null) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return fallback;
    }
  }

  function writeJson(file, value) {
    atomicWrite(file, JSON.stringify(value, null, 2));
  }

  function stamp() {
    return new Date().toISOString().replace(/[:.]/g, "-");
  }

  function uniquePath(base) {
    let candidate = base;
    let n = 2;
    while (pathExists(candidate)) {
      candidate = `${base} ${n}`;
      n += 1;
    }
    return candidate;
  }

  /** Move a directory (or file); falls back to copy + delete when rename is not possible. */
  function movePath(src, dest) {
    ensureDir(path.dirname(dest));
    try {
      fs.renameSync(src, dest);
    } catch {
      fs.cpSync(src, dest, { recursive: true, force: false, errorOnExist: false });
      fs.rmSync(src, { recursive: true, force: true });
    }
  }

  function safeId(id) {
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{3,80}$/.test(id)) throw new Error("Invalid board id");
    return id;
  }

  /** Turn any title into a safe file/folder name. */
  function sanitizeTitle(input, fallback = DEFAULT_BOARD_TITLE, maxLength = 48) {
    let name = String(input ?? "")
      .replace(/[\\/:*?"<>|#^\[\]\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+/, "")
      .replace(/[. ]+$/g, "");
    if (!name || name === "." || name === "..") name = fallback;
    if (FORBIDDEN_WIN.test(name)) name = `${name}_画板`;
    name = name.slice(0, maxLength).trim();
    return name || fallback;
  }

  function safeBoardBase(title, topLevel) {
    let name = sanitizeTitle(title || DEFAULT_BOARD_TITLE);
    const lower = name.toLowerCase();
    if (FORBIDDEN_DIR.has(lower) || (topLevel && FORBIDDEN_TOP.has(lower))) name = `${name} 画板`;
    return name;
  }

  function safeChildDirName(name) {
    if (typeof name !== "string" || !name || name === "." || name === "..") return null;
    if (/[\\/:*?"<>|]/.test(name)) return null;
    return path.basename(name) === name ? name : null;
  }

  function safeChildMdFile(name) {
    const safe = safeChildDirName(name);
    if (!safe || !safe.toLowerCase().endsWith(".md") || safe.length <= 3) return null;
    return safe;
  }

  function existingMdFiles(parentDir) {
    try {
      return fs
        .readdirSync(parentDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  function uniqueMdFileName(parentDir, baseTitle, takenLower, ignoreLower = null) {
    const used = new Set(existingMdFiles(parentDir).map((name) => name.toLowerCase()));
    for (const name of takenLower) used.add(name);
    if (ignoreLower) used.delete(ignoreLower.toLowerCase());
    let candidate = `${baseTitle}.md`;
    let n = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${baseTitle} ${n}.md`;
      n += 1;
    }
    return candidate;
  }

  function resolveRenamedMdFile(parentDir, title, oldFile, takenLower) {
    const base = sanitizeTitle(title || DEFAULT_DOC_TITLE, DEFAULT_DOC_TITLE, 48);
    if (oldFile) {
      const oldStem = oldFile.replace(/\.md$/i, "");
      const oldBase = oldStem.replace(/ \d+$/, "");
      if (oldBase.toLowerCase() === base.toLowerCase() && !takenLower.has(oldFile.toLowerCase())) {
        return oldFile;
      }
      return uniqueMdFileName(parentDir, base, takenLower, oldFile);
    }
    return uniqueMdFileName(parentDir, base, takenLower, null);
  }

  /**
   * Rewrite `asset:img_xxx.ext` to a standard relative path (`../assets/img_xxx.ext`) when saving
   * `.md` files so external Markdown editors (Obsidian / Typora / VS Code) render images natively.
   */
  function markdownToDisk(markdown, dirPath) {
    const rel = path.relative(dirPath, assetsDir).replace(/\\/g, "/");
    const prefix = rel ? `${rel.replace(/\/+$/, "")}/` : "assets/";
    return String(markdown ?? "").replace(
      /(?:\basset:\/\/|\basset:)(img_[A-Za-z0-9_-]+\.[A-Za-z0-9]+)/gi,
      (_m, asset) => `${prefix}${asset}`,
    );
  }

  /** Normalize relative `../assets/img_xxx.ext` links back into portable `asset:img_xxx.ext` on load. */
  function markdownFromDisk(markdown) {
    return String(markdown ?? "").replace(
      /(?:(?:\.\.\/)+|\.\/)?assets\/(img_[A-Za-z0-9_-]+\.[A-Za-z0-9]+)/gi,
      (_m, asset) => `asset:${asset}`,
    );
  }

  function trashFile(prefix, ext = ".md") {
    ensureDir(trashDir);
    let candidate = path.join(trashDir, `${prefix}-${stamp()}${ext}`);
    let n = 2;
    while (pathExists(candidate)) {
      candidate = path.join(trashDir, `${prefix}-${stamp()}-${n}${ext}`);
      n += 1;
    }
    return candidate;
  }

  function existingSubDirs(parentDir) {
    try {
      return fs
        .readdirSync(parentDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  /** Pick a directory name that is free among siblings, optionally ignoring the folder being renamed. */
  function uniqueDirName(parentDir, base, ignoreLower = null) {
    const lower = new Set(existingSubDirs(parentDir).map((name) => name.toLowerCase()));
    if (ignoreLower) lower.delete(ignoreLower.toLowerCase());
    let candidate = base;
    let n = 2;
    while (lower.has(candidate.toLowerCase())) {
      candidate = `${base} ${n}`;
      n += 1;
    }
    return candidate;
  }

  /**
   * Keep the current directory name as long as the title still matches its base name (even when the
   * directory carries a " 2" collision suffix). Only an actual rename produces a new directory name.
   */
  function resolveRenamedDir(parentDir, title, oldDir, topLevel) {
    const base = safeBoardBase(title, topLevel);
    if (oldDir) {
      const oldBase = oldDir.replace(/ \d+$/, "");
      if (oldBase.toLowerCase() === base.toLowerCase()) return oldDir;
      return uniqueDirName(parentDir, base, oldDir);
    }
    return uniqueDirName(parentDir, base, null);
  }

  function trashFolder(prefix) {
    ensureDir(trashDir);
    return uniquePath(path.join(trashDir, `${prefix}-${stamp()}`));
  }

  /* ---------------------------------------------------------------- */
  /* Index                                                             */
  /* ---------------------------------------------------------------- */

  function defaultIndex() {
    const now = Date.now();
    return { version: 1, name: workspaceName(), boardOrder: [], recent: [], summaries: {}, createdAt: now, updatedAt: now };
  }

  function readIndexFile() {
    const data = readJson(indexFile, null);
    if (!data || typeof data !== "object") return defaultIndex();
    return {
      ...defaultIndex(),
      ...data,
      boardOrder: Array.isArray(data.boardOrder) ? data.boardOrder : [],
      recent: Array.isArray(data.recent) ? data.recent : [],
      summaries: data.summaries && typeof data.summaries === "object" ? data.summaries : {},
    };
  }

  function writeIndex(index) {
    index.updatedAt = Date.now();
    writeJson(indexFile, index);
  }

  function summarizeDoc(doc, id, file) {
    const docRoot = doc && doc.root ? doc.root : {};
    const columns = Array.isArray(docRoot.columns) ? docRoot.columns : [];
    const freeCards = Array.isArray(docRoot.freeCards) ? docRoot.freeCards : [];
    const directCards = columns.reduce((n, c) => n + (Array.isArray(c.cards) ? c.cards.length : 0), 0) + freeCards.length;
    return {
      id: (doc && doc.id) || id,
      title: docRoot.title || (doc && doc.title) || DEFAULT_BOARD_TITLE,
      color: (doc && doc.color) || docRoot.color || "sky",
      file,
      createdAt: (doc && doc.createdAt) || Date.now(),
      updatedAt: (doc && doc.updatedAt) || Date.now(),
      columns: columns.length,
      cards: directCards,
    };
  }

  function isBoardDirName(name) {
    if (!name || name.startsWith(".")) return false;
    return !FORBIDDEN_DIR.has(name.toLowerCase());
  }

  /** Read the top-level board directories and rebuild the index from what is really on disk. */
  function scan(index) {
    ensure();
    const summaries = {};
    const found = [];
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      entries = [];
    }
    const dirs = entries
      .filter((entry) => entry.isDirectory() && isBoardDirName(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const dirName of dirs) {
      const doc = readJson(path.join(root, dirName, "board.json"), null);
      if (!doc || !doc.root || typeof doc.id !== "string" || !doc.id) continue;
      summaries[doc.id] = summarizeDoc(doc, doc.id, `${dirName}/board.json`);
      found.push(doc.id);
    }
    const ordered = [];
    for (const id of index.boardOrder) {
      if (summaries[id] && !ordered.includes(id)) ordered.push(id);
    }
    for (const id of found) {
      if (!ordered.includes(id)) ordered.push(id);
    }
    let recent = index.recent.filter((id) => Boolean(summaries[id]));
    if (recent.length === 0) recent = ordered.slice(0, 12);
    index.summaries = summaries;
    index.boardOrder = ordered;
    index.recent = recent;
    return index;
  }

  function findTopBoardDir(id) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !isBoardDirName(entry.name)) continue;
      const doc = readJson(path.join(root, entry.name, "board.json"), null);
      if (doc && doc.root && doc.id === id) return entry.name;
    }
    return null;
  }

  /** Locate a board directory: trust the index first, then fall back to scanning for files copied in by hand. */
  function findBoard(id) {
    const index = readIndexFile();
    const summary = index.summaries[id] || null;
    if (summary && typeof summary.file === "string") {
      const parts = summary.file.split("/");
      const dirName = parts.length === 2 && parts[1] === "board.json" ? safeChildDirName(parts[0]) : null;
      if (dirName && pathExists(path.join(root, dirName, "board.json"))) {
        return { dir: path.join(root, dirName), dirName, file: `${dirName}/board.json`, summary, index };
      }
    }
    const dirName = findTopBoardDir(id);
    if (dirName) {
      const doc = readJson(path.join(root, dirName, "board.json"), null);
      return {
        dir: path.join(root, dirName),
        dirName,
        file: `${dirName}/board.json`,
        summary: summarizeDoc(doc, id, `${dirName}/board.json`),
        index,
      };
    }
    return { dir: null, dirName: null, file: null, summary, index };
  }

  /* ---------------------------------------------------------------- */
  /* Board tree ⇄ nested folders                                       */
  /* ---------------------------------------------------------------- */

  function collectFolderCards(boardRoot) {
    const cards = [];
    for (const column of boardRoot.columns || []) {
      for (const card of column.cards || []) if (card && card.type === "folder") cards.push(card);
    }
    for (const free of boardRoot.freeCards || []) if (free && free.card && free.card.type === "folder") cards.push(free.card);
    return cards;
  }

  function collectDocCards(boardRoot) {
    const cards = [];
    for (const column of boardRoot.columns || []) {
      for (const card of column.cards || []) if (card && card.type === "doc") cards.push(card);
    }
    for (const free of boardRoot.freeCards || []) if (free && free.card && free.card.type === "doc") cards.push(free.card);
    return cards;
  }

  function previousFolderDir(previousRoot, cardId) {
    if (!previousRoot) return null;
    for (const card of collectFolderCards(previousRoot)) {
      if (card.id === cardId) return safeChildDirName(card.dir);
    }
    return null;
  }

  function previousDocFile(previousRoot, cardId) {
    if (!previousRoot) return null;
    for (const card of collectDocCards(previousRoot)) {
      if (card.id === cardId) return safeChildMdFile(card.file);
    }
    return null;
  }

  function previousTrackedDocFiles(previousRoot) {
    const files = new Set();
    if (!previousRoot) return files;
    for (const card of collectDocCards(previousRoot)) {
      const f = safeChildMdFile(card.file);
      if (f) files.add(f);
    }
    return files;
  }

  /** Recursively hydrate folder cards (`<dir>/board.json`) and doc cards (`<file>.md`). Returns true if any inline doc card should be materialized to `.md`. */
  function hydrateBoard(boardRoot, baseDir, depth = 0) {
    let needsDocMigration = false;
    const out = boardRoot;
    out.columns = Array.isArray(out.columns) ? out.columns : [];
    out.freeCards = Array.isArray(out.freeCards) ? out.freeCards : [];
    out.connectors = Array.isArray(out.connectors) ? out.connectors : [];
    const cards = [];
    for (const column of out.columns) {
      column.cards = Array.isArray(column.cards) ? column.cards : [];
      column.width = column.width || 308;
      for (const card of column.cards) cards.push(card);
    }
    for (const free of out.freeCards) {
      free.width = free.width || (free.card && (free.card.type === "folder" || free.card.type === "pdf") ? 152 : 288);
      if (free.card) cards.push(free.card);
    }
    for (const card of cards) {
      if (!card) continue;
      if (card.type === "doc") {
        const declared = safeChildMdFile(card.file);
        delete card.file;
        if (declared) {
          const full = path.join(baseDir, declared);
          try {
            if (fs.statSync(full).isFile()) {
              card.markdown = markdownFromDisk(fs.readFileSync(full, "utf8"));
              continue;
            }
          } catch {
            /* fall back to any inline markdown or empty string */
          }
        }
        needsDocMigration = true;
        if (typeof card.markdown !== "string") card.markdown = "";
        else card.markdown = markdownFromDisk(card.markdown);
        continue;
      }
      if (card.type !== "folder") continue;
      const declared = safeChildDirName(card.dir);
      let dirName = declared || sanitizeTitle(card.title || DEFAULT_FOLDER_TITLE);
      let childDoc = readJson(path.join(baseDir, dirName, "board.json"), null);
      delete card.dir;
      let childRoot = childDoc && childDoc.root ? childDoc.root : null;
      if (childRoot && depth < 60) {
        childRoot.title = childRoot.title || card.title || DEFAULT_FOLDER_TITLE;
        if (hydrateBoard(childRoot, path.join(baseDir, dirName), depth + 1)) needsDocMigration = true;
        card.board = childRoot;
      } else {
        // Missing folder directory: keep the card usable with an empty board instead of crashing.
        card.board = {
          id: randomId("root"),
          title: card.title || DEFAULT_FOLDER_TITLE,
          color: card.color || "sky",
          columns: [],
          freeCards: [],
          connectors: [],
        };
      }
    }
    return needsDocMigration;
  }

  /**
   * Write one board level + all real `.md` doc files + all nested folder boards. `previousDoc` is
   * the board.json currently on disk (if any), used to rename / clean up child directories & `.md` files.
   */
  function writeBoardTree(dirPath, boardRoot, { topMeta = null, previousDoc = null } = {}) {
    ensureDir(dirPath);
    const previousRoot = previousDoc && previousDoc.root ? previousDoc.root : null;
    const out = structuredClone(boardRoot);
    out.columns = Array.isArray(out.columns) ? out.columns : [];
    out.freeCards = Array.isArray(out.freeCards) ? out.freeCards : [];
    out.connectors = Array.isArray(out.connectors) ? out.connectors : [];

    // 1) Persist every long-form note (doc card) as a real `.md` file right inside this board folder.
    const keepMdFiles = new Set();
    for (const card of collectDocCards(out)) {
      const mdContent = typeof card.markdown === "string" ? card.markdown : "";
      delete card.markdown; // the real `.md` file on disk is the source of truth
      const oldFile = previousDocFile(previousRoot, card.id);
      const oldPath = oldFile ? path.join(dirPath, oldFile) : null;
      const oldExists = Boolean(oldPath && pathExists(oldPath) && !isDir(oldPath));
      const fileName = resolveRenamedMdFile(dirPath, card.title || DEFAULT_DOC_TITLE, oldExists ? oldFile : null, keepMdFiles);
      const destPath = path.join(dirPath, fileName);
      if (oldExists && oldFile !== fileName && oldPath) {
        movePath(oldPath, destPath);
      }
      atomicWrite(destPath, markdownToDisk(mdContent, dirPath));
      card.file = fileName;
      keepMdFiles.add(fileName.toLowerCase());
    }

    // Move deleted / detached Mila doc `.md` files (previously tracked in board.json) to trash/.
    for (const oldTracked of previousTrackedDocFiles(previousRoot)) {
      if (keepMdFiles.has(oldTracked.toLowerCase())) continue;
      const oldPath = path.join(dirPath, oldTracked);
      if (!pathExists(oldPath) || isDir(oldPath)) continue;
      try {
        const stem = sanitizeTitle(oldTracked.replace(/\.md$/i, ""), "note", 28);
        movePath(oldPath, trashFile(`removed-note-${stem}`, ".md"));
      } catch (error) {
        console.error("[Mila storage] 无法移走过期的笔记文件", oldTracked, error);
      }
    }

    // 2) Persist nested folder boards as real subdirectories.
    const keepDirs = new Set();
    const children = [];
    for (const card of collectFolderCards(out)) {
      const childRoot = card.board || {
        id: randomId("root"),
        title: card.title || DEFAULT_FOLDER_TITLE,
        color: card.color || "sky",
        columns: [],
        freeCards: [],
      };
      delete card.board; // the child board lives in its own directory + board.json
      const oldDir = previousFolderDir(previousRoot, card.id);
      const oldExists = Boolean(oldDir && isDir(path.join(dirPath, oldDir)));
      const title = card.title || childRoot.title || DEFAULT_FOLDER_TITLE;
      const dirName = resolveRenamedDir(dirPath, title, oldExists ? oldDir : null, false);
      if (oldExists && oldDir !== dirName) {
        movePath(path.join(dirPath, oldDir), path.join(dirPath, dirName));
      }
      // Create the directory right away so a later sibling with the same title sees it as taken.
      ensureDir(path.join(dirPath, dirName));
      card.dir = dirName;
      keepDirs.add(dirName.toLowerCase());
      children.push({ dirPath: path.join(dirPath, dirName), childRoot, title });
    }

    if (topMeta) {
      writeJson(path.join(dirPath, "board.json"), { ...topMeta, root: out });
    } else {
      writeJson(path.join(dirPath, "board.json"), {
        version: 1,
        id: out.id,
        title: out.title || DEFAULT_FOLDER_TITLE,
        color: out.color || "sky",
        root: out,
      });
    }

    for (const child of children) {
      const previousChild = readJson(path.join(child.dirPath, "board.json"), null);
      writeBoardTree(child.dirPath, child.childRoot, { topMeta: null, previousDoc: previousChild });
    }

    // Sub-directories that no longer belong to any folder card (deleted folder, moved card…) go to trash.
    for (const name of existingSubDirs(dirPath)) {
      const lower = name.toLowerCase();
      if (keepDirs.has(lower) || FORBIDDEN_DIR.has(lower) || name.startsWith(".")) continue;
      try {
        movePath(path.join(dirPath, name), trashFolder(`removed-folder-${sanitizeTitle(name, "folder", 28)}`));
      } catch (error) {
        console.error("[Mila storage] 无法移走过期的子文件夹", name, error);
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Legacy workspace migration (flat boards/*.json → nested folders)  */
  /* ---------------------------------------------------------------- */

  function migrateLegacy() {
    const legacyDir = path.join(root, "boards");
    if (!isDir(legacyDir)) return;
    const files = fs
      .readdirSync(legacyDir)
      .filter((name) => name.toLowerCase().endsWith(".json"))
      .sort();
    const created = [];
    try {
      for (const file of files) {
        const doc = readJson(path.join(legacyDir, file), null);
        if (!doc || !doc.root || typeof doc.root !== "object") throw new Error(tr("Could not read legacy board: ", "旧画板文件无法读取：") + `boards/${file}`);
        const title = doc.root.title || doc.title || file.replace(/\.json$/i, "");
        const dirName = uniqueDirName(root, safeBoardBase(title, true), null);
        const dirPath = path.join(root, dirName);
        ensureDir(dirPath);
        created.push(dirPath);
        const now = Date.now();
        const topMeta = {
          version: 1,
          id: typeof doc.id === "string" && doc.id ? doc.id : randomId("b", 6),
          title: doc.root.title || doc.title || title,
          color: doc.color || doc.root.color || "sky",
          views: doc.views || {},
          ...(doc.view !== undefined ? { view: doc.view } : {}),
          createdAt: doc.createdAt || now,
          updatedAt: doc.updatedAt || now,
        };
        writeBoardTree(dirPath, doc.root, { topMeta, previousDoc: null });
      }
    } catch (error) {
      // Roll back whatever was created so the legacy folder stays the single source of truth.
      for (const dir of created) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      throw error;
    }
    // Everything migrated: keep the old flat files as a backup inside trash/.
    ensureDir(trashDir);
    movePath(legacyDir, uniquePath(path.join(trashDir, `legacy-boards-${stamp()}`)));
  }

  /* ---------------------------------------------------------------- */
  /* Public board API (same shapes the renderer’s IPC bridge expects)  */
  /* ---------------------------------------------------------------- */

  function loadWorkspace() {
    ensure();
    migrateLegacy();
    const index = scan(readIndexFile());
    writeIndex(index);
    return { dir: root, index };
  }

  function renameWorkspace(name) {
    ensure();
    const index = readIndexFile();
    index.name = String(name || "").trim().slice(0, 60) || workspaceName();
    writeIndex(index);
    return { index };
  }

  function createBoard(payload = {}) {
    ensure();
    migrateLegacy();
    const id = `b_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    const rootBoard = payload.root ? structuredClone(payload.root) : null;
    if (!rootBoard || typeof rootBoard !== "object") {
      throw new Error(tr("Invalid board data", "无效的画板数据"));
    }
    if (!rootBoard.id) rootBoard.id = `root_${id}`;
    rootBoard.title = payload.title || rootBoard.title || DEFAULT_BOARD_TITLE;
    rootBoard.columns = Array.isArray(rootBoard.columns) ? rootBoard.columns : [];
    rootBoard.freeCards = Array.isArray(rootBoard.freeCards) ? rootBoard.freeCards : [];
    rootBoard.connectors = Array.isArray(rootBoard.connectors) ? rootBoard.connectors : [];
    const dirName = resolveRenamedDir(root, rootBoard.title, null, true);
    const dirPath = path.join(root, dirName);
    ensureDir(dirPath);
    const topMeta = {
      version: 1,
      id,
      title: rootBoard.title,
      color: payload.color || rootBoard.color || "sky",
      views: {},
      createdAt: now,
      updatedAt: now,
    };
    const doc = { ...topMeta, root: rootBoard };
    writeBoardTree(dirPath, rootBoard, { topMeta, previousDoc: null });
    const index = scan(readIndexFile());
    index.boardOrder = [id, ...index.boardOrder.filter((x) => x !== id)];
    index.recent = [id, ...index.recent.filter((x) => x !== id)].slice(0, 12);
    index.summaries[id] = summarizeDoc(doc, id, `${dirName}/board.json`);
    writeIndex(index);
    return { index, doc };
  }

  function loadBoard(id) {
    const safe = safeId(id);
    const found = findBoard(safe);
    if (!found.dir) throw new Error(tr("Board file not found", "画板文件不存在"));
    const doc = readJson(path.join(found.dir, "board.json"), null);
    if (!doc || !doc.root) throw new Error(tr("Damaged board file", "画板文件损坏"));
    const previousDoc = structuredClone(doc);
    doc.id = safe;
    doc.views = doc.views || {};
    doc.color = doc.color || "sky";
    const needsDocMigration = hydrateBoard(doc.root, found.dir);
    if (needsDocMigration) {
      const topMeta = {
        version: 1,
        id: safe,
        title: doc.root.title || doc.title || DEFAULT_BOARD_TITLE,
        color: doc.color || doc.root.color || "sky",
        views: doc.views || {},
        ...(doc.view !== undefined ? { view: doc.view } : {}),
        createdAt: doc.createdAt || Date.now(),
        updatedAt: doc.updatedAt || Date.now(),
      };
      try {
        writeBoardTree(found.dir, doc.root, { topMeta, previousDoc });
      } catch (error) {
        console.error("[Mila storage] 自动迁移笔记为 .md 文件失败", error);
      }
    }
    return doc;
  }

  function saveBoard(payload) {
    ensure();
    migrateLegacy();
    const id = safeId(payload.id);
    const doc = payload.doc;
    if (!doc || !doc.root) throw new Error(tr("Invalid board data", "无效的画板数据"));
    const now = Date.now();
    const index0 = scan(readIndexFile());
    const previous = index0.summaries[id] || null;
    const prevDirName =
      previous && typeof previous.file === "string" && previous.file.endsWith("/board.json")
        ? safeChildDirName(previous.file.slice(0, -"/board.json".length))
        : null;
    const prevExists = Boolean(prevDirName && pathExists(path.join(root, prevDirName, "board.json")));
    const title = doc.root.title || doc.title || DEFAULT_BOARD_TITLE;
    const dirName = resolveRenamedDir(root, title, prevExists ? prevDirName : null, true);
    if (prevExists && prevDirName !== dirName) {
      movePath(path.join(root, prevDirName), path.join(root, dirName));
    }
    const dirPath = path.join(root, dirName);
    ensureDir(dirPath);
    const previousDoc = readJson(path.join(dirPath, "board.json"), null);
    const updatedAt = payload.preserveUpdatedAt && typeof doc.updatedAt === "number" && doc.updatedAt > 0 ? doc.updatedAt : now;
    const topMeta = {
      version: 1,
      id,
      title,
      color: doc.color || doc.root.color || "sky",
      views: doc.views || {},
      ...(doc.view !== undefined ? { view: doc.view } : {}),
      createdAt: (previousDoc && previousDoc.createdAt) || doc.createdAt || (previous && previous.createdAt) || now,
      updatedAt,
    };
    writeBoardTree(dirPath, doc.root, { topMeta, previousDoc });
    const index = scan(readIndexFile());
    index.summaries[id] = summarizeDoc({ ...topMeta, root: doc.root }, id, `${dirName}/board.json`);
    if (!index.boardOrder.includes(id)) index.boardOrder.unshift(id);
    if (!payload.preserveUpdatedAt) {
      index.recent = [id, ...index.recent.filter((x) => x !== id)].slice(0, 12);
    }
    writeIndex(index);
    return { index, updatedAt };
  }

  function deleteBoard(id) {
    ensure();
    migrateLegacy();
    const safe = safeId(id);
    const found = findBoard(safe);
    if (found.dir && found.dirName) {
      const base = sanitizeTitle((found.summary && found.summary.title) || found.dirName);
      movePath(found.dir, trashFolder(base));
    }
    const index = scan(readIndexFile());
    index.boardOrder = index.boardOrder.filter((x) => x !== safe);
    index.recent = index.recent.filter((x) => x !== safe);
    delete index.summaries[safe];
    writeIndex(index);
    return { index };
  }

  function setBoardOrder(order) {
    ensure();
    const index = scan(readIndexFile());
    if (Array.isArray(order)) {
      const existing = new Set(index.boardOrder);
      const next = [];
      for (const id of order) {
        if (typeof id === "string" && existing.has(id) && !next.includes(id)) next.push(id);
      }
      for (const id of index.boardOrder) {
        if (!next.includes(id)) next.push(id);
      }
      index.boardOrder = next;
      writeIndex(index);
    }
    return { index };
  }

  return {
    workspaceDir: root,
    assetsDir,
    trashDir,
    ensure,
    loadWorkspace,
    renameWorkspace,
    setBoardOrder,
    createBoard,
    loadBoard,
    saveBoard,
    deleteBoard,
  };
}

module.exports = { createStorage };
