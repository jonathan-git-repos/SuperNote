/**
 * Headless tests for Mila's model + workspace store (no DOM needed).
 * Run with:  npm test   (tests/run-tests.mjs bundles this file with esbuild first)
 */
import type {
  AssetPickResult,
  BoardDoc,
  BoardNode,
  FolderCard,
  ImageCard,
  MilaBridge,
  DocCard,
  NoteCard,
  PdfCard,
  PdfPickResult,
  TodoCard,
  WorkspaceIndex,
} from "../src/types";
import {
  cloneCardWithNewIds,
  COLUMN_WIDTH,
  createBoardNode,
  createCalendar,
  createColumn,
  createDoc,
  createFolder,
  createFreeCard,
  createNote,
  createPdf,
  currentBoard,
  findCardInBoard,
  FOLDER_SIZE,
  formatSummary,
  NOTE_WIDTH,
  normalizeBoardDoc,
  noteText,
  normalizeUrl,
  resolveChain,
  urlDomain,
} from "../src/lib/model";
import {
  buildPdfCitationUrl,
  fileFormatLabel,
  fileFormatOf,
  findPdfInTree,
  formatAllPdfAnnotationsMarkdown,
  formatPdfCitationMarkdown,
  listSiblingDocs,
  listSiblingPdfs,
  parsePdfCitationUrl,
  pdfTitleFromName,
} from "../src/lib/pdf";
import { dayKey, monthGrid, shiftDay } from "../src/lib/calendar";
import { buildBlankBoard } from "../src/lib/templates";
import { snapColumnPosition } from "../src/lib/columnSnap";
import { arrangeLayoutBoxes, FOLDER_GAP_X, FOLDER_GAP_Y, selectionBounds, snapDrag, snapFreeCardPosition } from "../src/lib/cardLayout";
import { assetMarkdown, docExcerpt, estimateReadMinutes, extractDocAssets, extractDocHeadings, renderMarkdown } from "../src/lib/markdown";
import { createRequire } from "node:module";
import fsNode from "node:fs";
import osNode from "node:os";
import pathNode from "node:path";
import zlibNode from "node:zlib";

// The Electron main-process storage & EPUB modules are plain Node (no Electron imports) so they can be tested here.
const nodeRequire = createRequire(pathNode.join(process.cwd(), "noop.cjs"));
const { createStorage } = nodeRequire(pathNode.join(process.cwd(), "electron", "storage.cjs")) as {
  createStorage: (dir: string) => any;
};
const { parseEpubBuffer } = nodeRequire(pathNode.join(process.cwd(), "electron", "epub.cjs")) as {
  parseEpubBuffer: (buf: Buffer) => import("../src/types").ParsedEpub;
};

function tempWorkspace(tag: string): string {
  return fsNode.mkdtempSync(pathNode.join(osNode.tmpdir(), `mila-${tag}-`));
}

/** Sorted relative paths of everything inside a directory (posix separators). */
function listTree(rootDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of fsNode.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      out.push(entry.isDirectory() ? `${rel}/` : rel);
      if (entry.isDirectory()) walk(pathNode.join(dir, entry.name), rel);
    }
  };
  walk(rootDir, "");
  return out;
}

function readJsonFile(file: string): any {
  return JSON.parse(fsNode.readFileSync(file, "utf8"));
}

/* ------------------------------------------------------------------ */
/* Tiny test harness                                                   */
/* ------------------------------------------------------------------ */

const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
const test = (name: string, fn: () => void | Promise<void>): void => {
  tests.push({ name, fn });
};
function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}
function eq<T>(actual: T, expected: T, label = "value"): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ */
/* Mock Electron bridge + browser globals                              */
/* ------------------------------------------------------------------ */

const savedDocs = new Map<string, BoardDoc>();
let saveCount = 0;
let pickResult: AssetPickResult | null = null;
let importResult: AssetPickResult | null = null;
let pickPdfResult: PdfPickResult | null = null;
const importedPaths: string[] = [];

const workspaceIndex: WorkspaceIndex = {
  version: 1,
  name: "测试工作区",
  boardOrder: ["b_test"],
  recent: ["b_test"],
  summaries: {},
  createdAt: 0,
  updatedAt: 0,
};

const mockMila: MilaBridge = {
  workspace: {
    load: async () => ({ dir: "C:/mock-workspace", index: workspaceIndex }),
    rename: async (name) => ({ index: { ...workspaceIndex, name } }),
    choose: async () => ({ dir: null }),
    reveal: async () => true,
  },
  boards: {
    create: async () => {
      throw new Error("not used in these tests");
    },
    load: async (id) => {
      const doc = savedDocs.get(id);
      if (!doc) throw new Error(`missing doc ${id}`);
      return structuredClone(doc);
    },
    save: async ({ id, doc }) => {
      savedDocs.set(id, structuredClone(doc));
      saveCount += 1;
      return { index: workspaceIndex, updatedAt: Date.now() };
    },
    delete: async () => ({ index: workspaceIndex }),
  },
  assets: {
    pickImage: async () => pickResult,
    importImage: async (filePath) => {
      if (!filePath) return null;
      importedPaths.push(filePath);
      return importResult ? { ...importResult } : null;
    },
    importImageData: async (dataUrl, name) => {
      if (!dataUrl) return null;
      importedPaths.push(`data:${name}`);
      return importResult ? { ...importResult } : null;
    },
    read: async () => null,
    pickPdf: async () => pickPdfResult,
    importPdf: async (filePath) => {
      if (!filePath) return null;
      importedPaths.push(filePath);
      return pickPdfResult ? { ...pickPdfResult } : null;
    },
    importPdfData: async (_bytes, name) => (pickPdfResult ? { ...pickPdfResult, name } : null),
    readBinary: async () => null,
    openExternal: async () => true,
  },
  files: {
    getPath: () => "",
  },
  shell: { openExternal: async () => true },
  app: { info: async () => ({ version: "0.1.0-test", workspaceDir: "C:/mock-workspace", platform: "win32" }) },
  window: {
    minimize: async () => true,
    toggleMaximize: async () => false,
    isMaximized: async () => false,
    close: async () => true,
    closeNow: async () => true,
    onBeforeClose: () => () => undefined,
    onMaximizedChange: () => () => undefined,
  },
};

// The store touches only window.setTimeout / window.clearTimeout / window.mila.
(globalThis as unknown as { window: unknown }).window = {
  setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: number) => clearTimeout(id),
  mila: mockMila,
};

type StoreModule = typeof import("../src/store/useWorkspace");
let storeMod!: StoreModule;
const state = () => storeMod.useWorkspace.getState();
const board = (): BoardNode => {
  const b = storeMod.selectCurrentBoard(state());
  if (!b) throw new Error("no current board");
  return b;
};

async function resetWithBoard(title = "测试画板", viewport = { w: 1200, h: 800 }): Promise<void> {
  await state().flushSave();
  const built = buildBlankBoard(title);
  const doc: BoardDoc = {
    version: 1,
    id: "b_test",
    title,
    color: "sky",
    root: built.root,
    views: {},
    createdAt: 1,
    updatedAt: 1,
  };
  savedDocs.clear();
  savedDocs.set(doc.id, structuredClone(doc));
  saveCount = 0;
  pickResult = null;
  importResult = null;
  importedPaths.length = 0;
  storeMod.useWorkspace.setState({
    ready: true,
    bootError: null,
    info: { version: "0.1.0-test", workspaceDir: "C:/mock-workspace", platform: "win32" },
    index: workspaceIndex,
    view: "board",
    doc: normalizeBoardDoc(doc),
    pathIds: [doc.root.id],
    history: { past: [], future: [] },
    selection: null,
    saveStatus: "saved",
    editBase: null,
    focusRequest: null,
    toast: null,
    viewport,
    openDocId: null,
    openPdfId: null,
    pdfJumpTarget: null,
    pendingDocInsert: null,
  });
}

/* ------------------------------------------------------------------ */
/* Model tests                                                         */
/* ------------------------------------------------------------------ */

test("normalizeUrl accepts bare domains and rejects unsafe schemes", () => {
  eq(normalizeUrl("www.notion.so"), "https://www.notion.so/");
  eq(normalizeUrl("notion.so/a?b=1"), "https://notion.so/a?b=1");
  eq(normalizeUrl("mailto:hi@mila.app"), "mailto:hi@mila.app");
  eq(normalizeUrl("javascript:alert(1)"), "");
  eq(normalizeUrl("   "), "");
  eq(urlDomain("https://www.notion.so/"), "notion.so");
});

test("cloneCardWithNewIds deep-copies nested folders and todo items", () => {
  const leaf = createNote("叶子", "正文", "butter");
  const mid = createFolder("中层", createBoardNode("中层"));
  mid.board.freeCards.push(createFreeCard(leaf, 10, 20, NOTE_WIDTH));
  const top = createFolder("顶层", createBoardNode("顶层"));
  top.board.columns.push(createColumn("分组", [mid, { id: "t1", type: "todo", color: "white", title: "清单", items: [{ id: "i1", text: "一", done: false }] }]));
  const copy = cloneCardWithNewIds(top) as FolderCard;
  assert(copy.id !== top.id, "folder card id must be new");
  assert(copy.board.id !== top.board.id, "folder board id must be new");
  assert(copy.board.columns[0].id !== top.board.columns[0].id, "column id must be new");
  const copiedMid = copy.board.columns[0].cards[0] as FolderCard;
  const copiedTodo = copy.board.columns[0].cards[1] as TodoCard;
  assert(copiedMid.id !== mid.id, "nested folder card id must be new");
  assert(copiedMid.board.id !== mid.board.id, "nested board id must be new");
  assert(copiedMid.board.freeCards[0].card.id !== leaf.id, "leaf note id must be new");
  assert(copiedTodo.id !== "t1" && copiedTodo.items[0].id !== "i1", "todo ids must be new");
  eq(copiedMid.board.freeCards[0].card.title, "叶子");
  eq([copiedMid.board.freeCards[0].x, copiedMid.board.freeCards[0].y], [10, 20]);
  copiedMid.board.freeCards[0].card.title = "改副本";
  eq(leaf.title, "叶子");
});

test("resolveChain walks nested folders and stops at the deepest valid board", () => {
  const root = createBoardNode("根");
  const f1 = createFolder("第一层", createBoardNode("第一层"));
  const f2 = createFolder("第二层", createBoardNode("第二层"));
  f1.board.freeCards.push(createFreeCard(f2, 0, 0));
  root.freeCards.push(createFreeCard(f1, 0, 0));
  eq(resolveChain(root, [root.id, f1.board.id, f2.board.id]).map((b) => b.title), ["根", "第一层", "第二层"]);
  eq(currentBoard(root, [root.id, f1.board.id, f2.board.id, "missing"]).title, "第二层");
  eq(currentBoard(root, ["not-root"]).title, "根");
  eq(resolveChain(root, []).length, 1);
});

test("normalizeBoardDoc repairs older/partial board files", () => {
  const partial = {
    version: 1,
    id: "b",
    title: "旧画板",
    root: {
      id: "r",
      title: "旧画板",
      color: "sky",
      columns: [
        {
          id: "c",
          title: "列",
          tone: "plain",
          x: 0,
          y: 0,
          cards: [
            { id: "f", type: "folder", color: "sky", title: "F", board: { id: "rb", title: "F", color: "sky", columns: [] } },
            { id: "t", type: "todo", color: "white", title: "T" },
          ],
        },
      ],
    },
  } as unknown as BoardDoc;
  const norm = normalizeBoardDoc(partial);
  eq(norm.views, {});
  eq(norm.color, "sky");
  eq(norm.root.freeCards, []);
  eq(norm.root.columns[0].width, COLUMN_WIDTH);
  eq((norm.root.columns[0].cards[0] as FolderCard).board.freeCards, []);
  eq((norm.root.columns[0].cards[1] as TodoCard).items, []);
});

test("formatSummary describes empty, free and column boards", () => {
  const base = { id: "", title: "", color: "sky" as const, createdAt: 0, updatedAt: 0 };
  eq(formatSummary({ ...base, columns: 0, cards: 0 }), "Empty canvas");
  eq(formatSummary({ ...base, columns: 2, cards: 5 }), "Columns: 2 · Cards: 5");
  eq(formatSummary({ ...base, columns: 0, cards: 3 }), "Cards: 3 · Free canvas");
});

/* ------------------------------------------------------------------ */
/* Store tests                                                         */
/* ------------------------------------------------------------------ */

test("plain notes keep legacy title and body without extra blank lines", () => {
  eq(noteText(createNote("原有标题", "第一行\n第二行")), "原有标题\n第一行\n第二行");
  eq(noteText(createNote("", "正文")), "正文");
  eq(noteText(createNote("仅标题")), "仅标题");
});

test("addFreeNoteAt creates a neutral note at the pointer, focuses it, and undo/redo work", async () => {
  await resetWithBoard();
  state().addFreeNoteAt(150.24, 99.96);
  const free = board().freeCards[0];
  eq(free.card.type, "note");
  eq(free.card.color, "white");
  eq([free.x, free.y], [124.2, 80]);
  eq(state().focusRequest?.cardId, free.card.id);
  eq(state().focusRequest?.field, "body");
  eq(state().selection, { kind: "card", id: free.card.id });
  eq(state().history.past.length, 1);
  state().undo();
  eq(board().freeCards.length, 0);
  state().redo();
  eq(board().freeCards.length, 1);
  eq(board().freeCards[0].card.id, free.card.id);
});

test("each text editing session is exactly one undo step", async () => {
  await resetWithBoard();
  state().addFreeNoteAt(100, 100);
  const id = board().freeCards[0].card.id;
  state().beginEdit();
  state().updateCard(id, undefined, (c) => { if (c.type === "note") c.title = "草稿"; }, true);
  state().endEdit();
  state().beginEdit();
  state().updateCard(id, undefined, (c) => { if (c.type === "note") c.title = "最终标题"; }, true);
  state().endEdit();
  eq((board().freeCards[0].card as NoteCard).title, "最终标题");
  eq(state().history.past.length, 3);
  state().undo();
  eq((board().freeCards[0].card as NoteCard).title, "草稿");
  state().undo();
  eq((board().freeCards[0].card as NoteCard).title, "");
  state().undo();
  eq(board().freeCards.length, 0);
  state().redo();
  state().redo();
  state().redo();
  eq((board().freeCards[0].card as NoteCard).title, "最终标题");
});

test("moveFreeCard rounds coordinates and is undoable", async () => {
  await resetWithBoard();
  state().addFreeNoteAt(0, 0);
  const id = board().freeCards[0].card.id;
  eq([board().freeCards[0].x, board().freeCards[0].y], [-26, -20]);
  state().moveFreeCard(id, 10.26, 20.04);
  eq([board().freeCards[0].x, board().freeCards[0].y], [10.3, 20]);
  state().undo();
  eq([board().freeCards[0].x, board().freeCards[0].y], [-26, -20]);
});

test("moveCardTo moves free cards into a column at the requested slot", async () => {
  await resetWithBoard();
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  state().addFreeNoteAt(100, 100);
  const a = board().freeCards[0].card.id;
  state().clearFocus();
  state().addFreeNoteAt(200, 200);
  const b = board().freeCards[1].card.id;

  state().moveCardTo(a, { kind: "column", columnId: colId, index: 0 });
  eq(board().columns[0].cards.map((c) => c.id), [a]);
  eq(board().freeCards.map((f) => f.card.id), [b]);
  eq(state().selection, { kind: "card", id: a, columnId: colId });

  state().moveCardTo(b, { kind: "column", columnId: colId, index: 0 });
  eq(board().columns[0].cards.map((c) => c.id), [b, a]);
  eq(board().freeCards.length, 0);
  // addColumn + addNote a + addNote b + two moves
  eq(state().history.past.length, 5);
});

test("moveCardTo reorders within a column and ignores no-op drops", async () => {
  await resetWithBoard();
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "note");
  await state().addCardToColumn(colId, "todo");
  await state().addCardToColumn(colId, "link");
  const [a, b, c] = board().columns[0].cards.map((card) => card.id);

  const before = state().history.past.length;
  state().moveCardTo(c, { kind: "column", columnId: colId, index: 0 });
  eq(board().columns[0].cards.map((card) => card.id), [c, a, b]);
  eq(state().history.past.length, before + 1);

  // Dropping it back at the very same slot must not create another undo entry.
  state().moveCardTo(c, { kind: "column", columnId: colId, index: 0 });
  eq(state().history.past.length, before + 1);

  state().moveCardTo(c, { kind: "column", columnId: colId, index: 2 });
  eq(board().columns[0].cards.map((card) => card.id), [a, b, c]);

  state().moveCardTo(a, { kind: "column", columnId: colId, index: 1 });
  eq(board().columns[0].cards.map((card) => card.id), [b, a, c]);
});

test("moveCardTo carries full card contents across columns and back out to the canvas", async () => {
  await resetWithBoard();
  state().addColumnAtEnd();
  state().addColumnAtEnd();
  const c1 = board().columns[0].id;
  const c2 = board().columns[1].id;
  await state().addCardToColumn(c1, "todo");
  const todoId = board().columns[0].cards[0].id;
  state().updateCard(todoId, c1, (card) => {
    if (card.type !== "todo") return;
    card.title = "发布清单";
    card.items[0].text = "写发布说明";
    card.items[0].done = true;
    card.color = "butter";
  });
  state().clearFocus();

  state().moveCardTo(todoId, { kind: "column", columnId: c2, index: 0 });
  eq(board().columns[0].cards.length, 0);
  eq(board().columns[1].cards.map((card) => card.id), [todoId]);
  const moved = board().columns[1].cards[0] as TodoCard;
  eq([moved.title, moved.items[0].text, moved.items[0].done, moved.color], ["发布清单", "写发布说明", true, "butter"]);
  eq(state().selection, { kind: "card", id: todoId, columnId: c2 });

  state().moveCardTo(todoId, { kind: "free", x: 111.11, y: 222.22 });
  eq(board().columns[1].cards.length, 0);
  const free = board().freeCards[0];
  eq([free.x, free.y, free.width], [111.1, 222.2, COLUMN_WIDTH]);
  eq(free.card.id, todoId);
  eq((free.card as TodoCard).items[0].done, true);
  eq(state().selection, { kind: "card", id: todoId });

  state().undo();
  eq(board().freeCards.length, 0);
  eq(board().columns[1].cards[0].id, todoId);
  state().undo();
  eq(board().columns[0].cards[0].id, todoId);
  eq(board().columns[1].cards.length, 0);
});

test("folder cards keep their compact square width when moved in and out of columns", async () => {
  await resetWithBoard();
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addAtCenter("folder");
  const folderId = board().freeCards[0].card.id;
  eq([board().freeCards[0].width, FOLDER_SIZE], [152, 152]);
  state().moveCardTo(folderId, { kind: "column", columnId: colId, index: 0 });
  eq(board().columns[0].cards[0].type, "folder");
  state().moveCardTo(folderId, { kind: "free", x: 40, y: 50 });
  eq([board().freeCards[0].x, board().freeCards[0].y, board().freeCards[0].width], [40, 50, FOLDER_SIZE]);
});

test("dropping a free card onto open canvas simply moves it (one undo entry)", async () => {
  await resetWithBoard();
  state().addFreeNoteAt(100, 100);
  const id = board().freeCards[0].card.id;
  const before = state().history.past.length;
  state().moveCardTo(id, { kind: "free", x: 74.04, y: 80.06 });
  eq([board().freeCards[0].x, board().freeCards[0].y], [74, 80.1]);
  eq(state().history.past.length, before + 1);
  state().undo();
  eq([board().freeCards[0].x, board().freeCards[0].y], [74, 80]);
});

test("deleteSelection removes cards and whole columns, and undo restores them", async () => {
  await resetWithBoard();
  state().addFreeNoteAt(100, 100);
  const freeId = board().freeCards[0].card.id;
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "note");
  await state().addCardToColumn(colId, "link");

  state().select({ kind: "card", id: freeId });
  state().deleteSelection();
  eq(board().freeCards.length, 0);
  eq(state().selection, null);

  state().select({ kind: "column", id: colId });
  state().deleteSelection();
  eq(board().columns.length, 0);

  state().undo();
  eq(board().columns.length, 1);
  eq(board().columns[0].cards.length, 2);
  state().undo();
  eq(board().freeCards.length, 1);
  eq(board().freeCards[0].card.id, freeId);
});

test("duplicateCard deep-copies a folder's nested content and offsets the copy", async () => {
  await resetWithBoard();
  await state().addAtCenter("folder");
  const original = board().freeCards[0];
  const originalFolder = original.card as FolderCard;
  state().enterFolder(originalFolder.id);
  state().addFreeNoteAt(50, 60);
  state().clearFocus();
  const childNoteId = board().freeCards[0].card.id;
  const rootBoardId = state().pathIds[0];
  state().navigateToPath([rootBoardId]);

  state().duplicateCard(originalFolder.id);
  eq(board().freeCards.length, 2);
  const copy = board().freeCards[1];
  eq([copy.x, copy.y, copy.width], [original.x + 26, original.y + 26, FOLDER_SIZE]);
  assert(copy.card.id !== originalFolder.id, "duplicate folder card needs a new id");
  const copyFolder = copy.card as FolderCard;
  assert(copyFolder.board.id !== originalFolder.board.id, "duplicate folder needs a new board id");
  eq(copyFolder.board.freeCards.length, 1);
  assert(copyFolder.board.freeCards[0].card.id !== childNoteId, "child card id must be new");
  // The original folder keeps its own child note; the copy opens onto its own deep-copied canvas.
  state().enterFolder(copyFolder.id);
  eq(board().freeCards.length, 1);
  eq(board().freeCards[0].card.id, copyFolder.board.freeCards[0].card.id);
  assert(board().freeCards[0].card.id !== childNoteId, "the copied canvas owns a fresh card");
});

test("addTodoItem inserts after the given item and asks for focus", async () => {
  await resetWithBoard();
  await state().addAtCenter("todo");
  const todoId = board().freeCards[0].card.id;
  state().clearFocus();
  const first = (board().freeCards[0].card as TodoCard).items[0].id;
  state().addTodoItem(todoId, undefined);
  const second = state().focusRequest?.itemId as string;
  assert(Boolean(second), "appending an item focuses it");
  eq(state().focusRequest?.field, "item");
  state().addTodoItem(todoId, undefined, first);
  const third = state().focusRequest?.itemId as string;
  state().addTodoItem(todoId, undefined, second);
  const fourth = state().focusRequest?.itemId as string;
  const items = (board().freeCards[0].card as TodoCard).items;
  eq(items.map((it) => it.id), [first, third, second, fourth]);
  state().clearFocus();
  state().updateCard(todoId, undefined, (card) => {
    if (card.type === "todo") card.items[1].done = true;
  });
  eq((board().freeCards[0].card as TodoCard).items.filter((it) => it.done).length, 1);
  state().undo();
  eq((board().freeCards[0].card as TodoCard).items.filter((it) => it.done).length, 0);
});

test("folders nest to any depth, open onto an empty child canvas, and navigation returns", async () => {
  await resetWithBoard("根画板");
  const rootBoardId = state().pathIds[0];
  await state().addAtCenter("folder");
  const f1 = board().freeCards[0].card as FolderCard;
  // Entering a folder is not an undoable document change.
  const pastBefore = state().history.past.length;
  state().enterFolder(f1.id);
  eq(state().pathIds.length, 2);
  eq(board().id, f1.board.id);
  eq(board().freeCards.length, 0);
  eq(board().columns.length, 0);
  eq(state().history.past.length, 0);

  await state().addAtCenter("folder");
  const f2 = board().freeCards[0].card as FolderCard;
  state().updateCard(f2.id, undefined, (card) => {
    if (card.type === "folder") {
      card.title = "第二层";
      card.board.title = "第二层";
    }
  });
  state().enterFolder(f2.id);
  eq(state().pathIds.length, 3);
  eq(board().title, "第二层");
  state().addFreeNoteAt(40, 50);
  eq(board().freeCards.length, 1);

  state().navigateToPath([]);
  eq(state().pathIds, [rootBoardId]);
  eq(board().freeCards.length, 1);
  state().navigateToPath([rootBoardId, f1.board.id, f2.board.id]);
  eq(board().title, "第二层");
  eq(board().freeCards.length, 1);
  eq(state().history.past.length, 1);
  assert(pastBefore > 0, "creating the folder was an undoable change on the root board");
});

test("enterFolder ignores non-folder cards and navigation drops stale ids", async () => {
  await resetWithBoard();
  const rootBoardId = state().pathIds[0];
  state().addFreeNoteAt(10, 10);
  const noteId = board().freeCards[0].card.id;
  state().enterFolder(noteId);
  eq(state().pathIds, [rootBoardId]);
  state().navigateToPath([rootBoardId, "col_bogus", "x"]);
  eq(state().pathIds, [rootBoardId]);
});

test("addColumnAtEnd pans the camera only when the new column would be off-screen", async () => {
  await resetWithBoard("相机测试", { w: 1200, h: 800 });
  state().addColumnAtEnd();
  state().addColumnAtEnd();
  state().addColumnAtEnd();
  eq(board().columns.map((c) => c.x), [0, 326, 652]);
  eq(storeMod.selectCamera(state()), null);
  const past = state().history.past.length;
  state().addColumnAtEnd();
  eq(board().columns.map((c) => c.x), [0, 326, 652, 978]);
  const cam = storeMod.selectCamera(state());
  assert(cam !== null, "camera should have been set to reveal the fourth column");
  eq([cam.x, cam.y, cam.zoom], [-258, 56, 1]);
  eq(state().history.past.length, past + 1);
  assert(978 + 308 <= 1200 - 172 - cam.x, "the whole new column plus add button stays visible");
  state().undo();
  eq(board().columns.length, 3);
  eq(storeMod.selectCamera(state())?.x, -258);
});

test("setCamera clamps zoom and keeps separate views per nested board", async () => {
  await resetWithBoard();
  state().setCamera({ x: 10.04, y: -20.06, zoom: 5 });
  eq(storeMod.selectCamera(state()), { x: 10, y: -20.1, zoom: 2.5 });
  eq(state().doc?.view, { x: 10, y: -20.1, zoom: 2.5 });
  const rootBoardId = state().pathIds[0];
  await state().addAtCenter("folder");
  const folder = board().freeCards[0].card as FolderCard;
  state().enterFolder(folder.id);
  eq(storeMod.selectCamera(state()), null);
  state().setCamera({ x: -40, y: 12, zoom: 0.804 });
  eq(storeMod.selectCamera(state()), { x: -40, y: 12, zoom: 0.804 });
  eq(state().doc?.views?.[folder.board.id], { x: -40, y: 12, zoom: 0.804 });
  eq(state().doc?.view, { x: 10, y: -20.1, zoom: 2.5 });
  state().navigateToPath([rootBoardId]);
  eq(storeMod.selectCamera(state()), { x: 10, y: -20.1, zoom: 2.5 });
  state().setCamera({ x: 0, y: 0, zoom: 0.01 });
  eq(storeMod.selectCamera(state())?.zoom, 0.2);
});

test("autosave coalesces rapid changes and writes the latest snapshot through the bridge", async () => {
  await resetWithBoard("保存测试");
  state().addFreeNoteAt(100, 100);
  eq(state().saveStatus, "saving");
  eq(saveCount, 0);
  await sleep(700);
  eq(saveCount, 1);
  eq(state().saveStatus, "saved");
  eq(savedDocs.get("b_test")?.root.freeCards.length, 1);

  state().addFreeNoteAt(200, 200);
  state().moveFreeCard(board().freeCards[0].card.id, 11, 22);
  state().addFreeNoteAt(300, 300);
  await state().flushSave();
  eq(state().saveStatus, "saved");
  eq(saveCount, 2);
  const saved = savedDocs.get("b_test");
  eq(saved?.root.freeCards.length, 3);
  eq([saved?.root.freeCards[0].x, saved?.root.freeCards[0].y], [11, 22]);
  // Nothing further should be written after flushing.
  await sleep(600);
  eq(saveCount, 2);
});

test("undo after autosave marks the board dirty again and saves the reverted state", async () => {
  await resetWithBoard("撤销保存");
  state().addFreeNoteAt(100, 100);
  await state().flushSave();
  eq(savedDocs.get("b_test")?.root.freeCards.length, 1);
  state().undo();
  eq(state().saveStatus, "saving");
  await state().flushSave();
  eq(state().saveStatus, "saved");
  eq(savedDocs.get("b_test")?.root.freeCards.length, 0);
});

test("picking an image adds an image card, replacing works, cancelling changes nothing", async () => {
  await resetWithBoard("图片测试");
  pickResult = { asset: "img_test.png", dataUrl: "data:image/png;base64,AAAA", name: "test.png" };
  await state().addAtCenter("image");
  eq(board().freeCards.length, 1);
  const image = board().freeCards[0].card as ImageCard;
  eq([image.type, image.asset, board().freeCards[0].width], ["image", "img_test.png", NOTE_WIDTH]);

  pickResult = { asset: "img_two.png", dataUrl: "data:image/png;base64,BBBB", name: "two.png" };
  await state().chooseImageForCard(image.id);
  eq((board().freeCards[0].card as ImageCard).asset, "img_two.png");

  pickResult = null;
  await state().addAtCenter("image");
  eq(board().freeCards.length, 1);
  state().undo();
  eq((board().freeCards[0].card as ImageCard).asset, "img_test.png");
});

test("addCardToColumn supports every card type and focuses the right field", async () => {
  await resetWithBoard("分组测试");
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "note");
  eq(state().focusRequest?.field, "body");
  state().clearFocus();
  await state().addCardToColumn(colId, "link");
  eq(state().focusRequest?.field, "url");
  state().clearFocus();
  await state().addCardToColumn(colId, "todo");
  eq(state().focusRequest?.field, "title");
  state().clearFocus();
  await state().addCardToColumn(colId, "folder");
  eq(state().focusRequest, null);
  pickResult = { asset: "img_col.png", dataUrl: "data:image/png;base64,AAAA", name: "col.png" };
  await state().addCardToColumn(colId, "image");
  eq(board().columns[0].cards.map((c) => c.type), ["note", "link", "todo", "folder", "image"]);
  eq(state().selection, { kind: "card", id: board().columns[0].cards[4].id, columnId: colId });
  eq(state().focusRequest, null);
});

test("renaming the current board updates the doc title and can be undone", async () => {
  await resetWithBoard("旧标题");
  state().renameCurrentBoard("  新标题  ");
  eq(state().doc?.title, "新标题");
  eq(state().doc?.root.title, "新标题");
  state().undo();
  eq(state().doc?.title, "旧标题");
  eq(state().doc?.root.title, "旧标题");
  state().renameCurrentBoard("   ");
  eq(state().doc?.title, "Untitled board");
});

test("applyChange with no actual difference does not pollute history or schedule a save", async () => {
  await resetWithBoard("无变化");
  state().addFreeNoteAt(100, 100);
  await state().flushSave();
  const id = board().freeCards[0].card.id;
  const past = state().history.past.length;
  const savedBefore = saveCount;
  state().moveFreeCard(id, board().freeCards[0].x, board().freeCards[0].y);
  state().updateCard(id, undefined, (card) => {
    if (card.type === "note") card.title = "";
  });
  eq(state().history.past.length, past);
  eq(state().saveStatus, "saved");
  await sleep(600);
  eq(saveCount, savedBefore);
});

test("findCardInBoard only sees direct children of the current board", async () => {
  await resetWithBoard();
  state().addFreeNoteAt(10, 10);
  const note = board().freeCards[0].card;
  await state().addAtCenter("folder");
  const folder = board().freeCards[1].card as FolderCard;
  assert(findCardInBoard(board(), note.id) !== null, "free note is found");
  eq(findCardInBoard(folder.board, note.id), null);
});

/* ------------------------------------------------------------------ */
/* Connectors                                                          */
/* ------------------------------------------------------------------ */

test("addConnector rejects only identical edge-to-edge links; other sides and the reverse direction are allowed", async () => {
  await resetWithBoard("连线测试");
  state().addFreeNoteAt(60, 60);
  state().addFreeNoteAt(420, 60);
  const [a, b] = board().freeCards.map((f) => f.card.id);
  const past = state().history.past.length;

  eq(state().addConnector(a, "right", b, "left"), "added");
  let connectors = board().connectors ?? [];
  eq(connectors.length, 1);
  eq([connectors[0].from, connectors[0].to, connectors[0].fromSide, connectors[0].toSide], [a, b, "right", "left"]);
  eq(state().history.past.length, past + 1);

  // Exactly the same source edge → target edge is the only duplicate.
  eq(state().addConnector(a, "right", b, "left"), "exists");
  eq(state().history.past.length, past + 1);

  // Another outgoing line from the same card (different edge) is fine.
  eq(state().addConnector(a, "bottom", b, "top"), "added");
  // …and so is the reverse direction (B → A), even along the same pair of edges.
  eq(state().addConnector(b, "left", a, "right"), "added");
  eq(state().addConnector(b, "left", a, "right"), "exists");

  connectors = board().connectors ?? [];
  eq(connectors.length, 3);
  eq(connectors.map((c) => `${c.from === a ? "A" : "B"}:${c.fromSide}->${c.to === a ? "A" : "B"}:${c.toSide}`), [
    "A:right->B:left",
    "A:bottom->B:top",
    "B:left->A:right",
  ]);
  eq(state().history.past.length, past + 3);

  eq(state().addConnector(a, "top", a, "bottom"), "invalid");
  eq(state().addConnector(a, "top", "missing", "left"), "invalid");
  eq((board().connectors ?? []).length, 3);
});

test("every card can have many incoming and many outgoing connectors", async () => {
  await resetWithBoard("多进多出");
  state().addColumnAt(500, 200);
  const colId = board().columns[0].id;
  // hub + three senders in the column + two receivers on the canvas
  await state().addCardToColumn(colId, "folder", 0);
  const hub = board().columns[0].cards[0].id;
  for (let i = 0; i < 3; i++) await state().addCardToColumn(colId, "note");
  const senders = board().columns[0].cards.slice(1).map((c) => c.id);
  await state().addFreeCardAt("todo", 300, 500);
  await state().addFreeCardAt("link", 700, 500);
  const receivers = board().freeCards.map((f) => f.card.id);

  // Three different senders → the folder (many incoming).
  eq(state().addConnector(senders[0], "right", hub, "left"), "added");
  eq(state().addConnector(senders[1], "right", hub, "left"), "added");
  eq(state().addConnector(senders[2], "bottom", hub, "top"), "added");
  // The same folder → two different receivers (many outgoing).
  eq(state().addConnector(hub, "right", receivers[0], "left"), "added");
  eq(state().addConnector(hub, "bottom", receivers[1], "top"), "added");
  // …plus an extra outgoing line back to the first sender (bidirectional pair) and one to a receiver from another edge.
  eq(state().addConnector(hub, "left", senders[0], "right"), "added");
  eq(state().addConnector(hub, "right", receivers[0], "top"), "added");

  const all = board().connectors ?? [];
  eq(all.length, 7);
  eq(all.filter((c) => c.to === hub).map((c) => c.from), senders);
  eq(all.filter((c) => c.from === hub).length, 4);
  eq(new Set(all.map((c) => c.id)).size, 7); // every line has its own id
  eq(state().addConnector(senders[0], "right", hub, "left"), "exists"); // identical repeat still rejected

  // Removing one line leaves the others untouched.
  const one = all.find((c) => c.from === hub && c.to === receivers[1])!;
  state().select({ kind: "connector", id: one.id });
  state().deleteSelection();
  eq((board().connectors ?? []).length, 6);
  eq((board().connectors ?? []).filter((c) => c.to === hub).length, 3);
  eq((board().connectors ?? []).filter((c) => c.from === hub).length, 3);
  state().undo();
  eq((board().connectors ?? []).length, 7);
});

test("connectors can link cards inside columns with free cards and folders", async () => {
  await resetWithBoard();
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "todo");
  await state().addAtCenter("folder");
  const todoId = board().columns[0].cards[0].id;
  const folderId = board().freeCards[0].card.id;
  eq(state().addConnector(folderId, "right", todoId, "left"), "added");
  eq(state().addConnector(folderId, "right", todoId, "left"), "exists");
  eq(state().addConnector(todoId, "bottom", folderId, "top"), "added");
  eq((board().connectors ?? []).length, 2);
  eq(new Set((board().connectors ?? []).map((c) => c.id)).size, 2);
});

test("selecting a connector and deleting it is undoable; reverseConnector swaps endpoints", async () => {
  await resetWithBoard("连线撤销");
  state().addFreeNoteAt(60, 60);
  state().addFreeNoteAt(420, 60);
  const [a, b] = board().freeCards.map((f) => f.card.id);
  state().addConnector(a, "right", b, "left");
  const connectorId = (board().connectors ?? [])[0].id;

  state().reverseConnector(connectorId);
  let c = (board().connectors ?? [])[0];
  eq([c.from, c.to, c.fromSide, c.toSide], [b, a, "left", "right"]);
  state().undo();
  c = (board().connectors ?? [])[0];
  eq([c.from, c.to, c.fromSide, c.toSide], [a, b, "right", "left"]);

  state().select({ kind: "connector", id: connectorId });
  state().deleteSelection();
  eq(board().connectors ?? [], []);
  eq(state().selection, null);
  eq(state().toast?.message.includes("Line deleted"), true);
  state().undo();
  eq((board().connectors ?? []).length, 1);
  eq((board().connectors ?? [])[0].id, connectorId);

  // Deleting a selection whose connector no longer exists is harmless.
  state().redo();
  state().select({ kind: "connector", id: "line_gone" });
  state().deleteSelection();
  eq(state().selection, null);
});

test("deleting a card or a whole column removes its connectors, and undo brings them back", async () => {
  await resetWithBoard();
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "note");
  await state().addCardToColumn(colId, "todo");
  state().addFreeNoteAt(500, 500);
  const colCards = board().columns[0].cards.map((c) => c.id);
  const freeId = board().freeCards[0].card.id;
  state().addConnector(freeId, "right", colCards[0], "left");
  state().addConnector(freeId, "bottom", colCards[1], "top");
  eq((board().connectors ?? []).length, 2);

  // Removing one card drops only its own connector.
  state().select({ kind: "card", id: colCards[0] });
  state().deleteSelection();
  eq((board().connectors ?? []).map((c) => c.to), [colCards[1]]);
  state().undo();
  eq((board().connectors ?? []).length, 2);

  // Removing the column drops both connectors that pointed at its cards.
  state().select({ kind: "column", id: colId });
  state().deleteSelection();
  eq(board().columns.length, 0);
  eq(board().connectors ?? [], []);
  state().undo();
  eq(board().columns.length, 1);
  eq((board().connectors ?? []).length, 2);
});

test("duplicating a folder remaps connectors inside its child board to the copied cards", async () => {
  await resetWithBoard("复制连线");
  await state().addAtCenter("folder");
  const folder = board().freeCards[0].card as FolderCard;
  const rootBoardId = state().pathIds[0];
  state().enterFolder(folder.id);
  state().addFreeNoteAt(40, 40);
  state().addFreeNoteAt(380, 40);
  const [childA, childB] = board().freeCards.map((f) => f.card.id);
  state().addConnector(childA, "right", childB, "left");
  state().navigateToPath([rootBoardId]);

  state().duplicateCard(folder.id);
  const copy = board().freeCards[1].card as FolderCard;
  const originalConnector = (board().freeCards[0].card as FolderCard).board.connectors?.[0];
  const copiedConnectors = copy.board.connectors ?? [];
  eq(copiedConnectors.length, 1);
  const copiedIds = copy.board.freeCards.map((f) => f.card.id);
  eq([copiedConnectors[0].from, copiedConnectors[0].to], copiedIds);
  eq([copiedConnectors[0].fromSide, copiedConnectors[0].toSide], ["right", "left"]);
  assert(copiedConnectors[0].id !== originalConnector?.id, "copied connector needs a new id");
  assert(
    copiedConnectors[0].from !== originalConnector?.from && copiedConnectors[0].to !== originalConnector?.to,
    "connection endpoints must point at the copied cards, not the originals",
  );
});

test("normalizeBoardDoc fills default connector sides, drops malformed links and keeps folder icons", async () => {
  const partial = {
    version: 1,
    id: "b",
    title: "旧数据",
    root: {
      id: "r",
      title: "旧数据",
      color: "sky",
      columns: [],
      freeCards: [
        {
          x: 0,
          y: 0,
          width: 288,
          card: { id: "f1", type: "folder", color: "sky", title: "灵感", icon: "lightbulb", board: { id: "rb", title: "灵感", color: "sky" } },
        },
      ],
      connectors: [
        { id: "l1", from: "a", to: "b" },
        { id: "l2", from: "a", to: "a" },
        { id: "l3", from: "a" },
      ],
    },
  } as unknown as BoardDoc;
  const norm = normalizeBoardDoc(partial);
  eq(norm.root.connectors, [{ id: "l1", from: "a", to: "b", fromSide: "right", toSide: "left" }]);
  const folder = norm.root.freeCards[0].card as FolderCard;
  eq(folder.icon, "lightbulb");
  eq(folder.board.connectors, []);
});

test("a folder's custom icon is editable, survives duplication and stays optional", async () => {
  await resetWithBoard("图标测试");
  await state().addAtCenter("folder");
  const folderId = board().freeCards[0].card.id;
  eq((board().freeCards[0].card as FolderCard).icon, undefined);
  state().updateCard(folderId, undefined, (card) => {
    if (card.type === "folder") card.icon = "lightbulb";
  });
  eq((board().freeCards[0].card as FolderCard).icon, "lightbulb");
  state().undo();
  eq((board().freeCards[0].card as FolderCard).icon, undefined);
  state().redo();
  state().duplicateCard(folderId);
  const copy = board().freeCards[1].card as FolderCard;
  eq(copy.icon, "lightbulb");
  assert(copy.id !== folderId && copy.board.id !== (board().freeCards[0].card as FolderCard).board.id, "copy keeps fresh ids");
  // Changing the icon of the original does not touch the copy.
  state().updateCard(folderId, undefined, (card) => {
    if (card.type === "folder") card.icon = "rocket";
  });
  eq((board().freeCards[0].card as FolderCard).icon, "rocket");
  eq(copy.icon, "lightbulb");
});

/* ------------------------------------------------------------------ */
/* Connector styling                                                   */
/* ------------------------------------------------------------------ */

test("automatic attachment follows the other endpoint around the entire object boundary", async () => {
  const { anchorTowardRect } = await import("../src/components/Connectors");
  const rect = { left: 0, top: 0, width: 200, height: 100 };
  eq(anchorTowardRect(rect, { x: 300, y: 75 }, 0).point, { x: 200, y: 62.5 });
  eq(anchorTowardRect(rect, { x: 140, y: 200 }, 0).point, { x: 113.33333333333333, y: 100 });
  eq(anchorTowardRect(rect, { x: -100, y: 10 }, 0).point, { x: 0, y: 30 });
  eq(anchorTowardRect(rect, { x: 200, y: -80 }, 0, { x: 100, y: 20 }).point, { x: 120, y: 0 });
});

test("connector clearance respects folder captions in both directions and leaves free ends alone", async () => {
  const { clippedQuadraticConnector, CONNECTOR_GAP } = await import("../src/components/Connectors");
  const a = { x: 50, y: 50 }, b = { x: 50, y: 350 };
  const top = { left: 0, top: 0, width: 100, height: 100, caption: { left: -20, top: 110, width: 140, height: 40 } };
  const bottom = { left: 0, top: 300, width: 100, height: 100 };
  const down = clippedQuadraticConnector(a, b, 0, top, bottom);
  const up = clippedQuadraticConnector(b, a, 0, bottom, top);
  for (const p of [down.start, up.end]) assert(Math.abs(p.y - 150 - CONNECTOR_GAP) < .001, "caption clearance");
  for (const p of [up.start, down.end]) assert(Math.abs(p.y - 300 + CONNECTOR_GAP) < .001, "tile clearance");
  assert(!down.fromGuide && !up.toGuide, "selection guides must not cross text");
  eq(clippedQuadraticConnector(a, b, 0, top).end, b);
});

test("visible line and faded guides remain portions of the same quadratic", async () => {
  const { clippedQuadraticConnector } = await import("../src/components/Connectors");
  const a = { x: 150, y: 140 }, b = { x: 462, y: 140 };
  const left = { left: 0, top: 100, width: 300, height: 180 };
  const right = { left: 312, top: 100, width: 300, height: 180 };
  for (const bend of [-40.1, -75, -200, 0, 60]) {
    const curve = clippedQuadraticConnector(a, b, bend, left, right, 1.4);
    assert(curve.d !== "" && curve.fromGuide && curve.toGuide, "non-overlapping objects must produce a visible line");
    for (const path of [curve.fromGuide, curve.d, curve.toGuide]) {
      const [x0, y0, xc, yc, x1, y1] = path.match(/-?[0-9.]+/g)!.map(Number);
      for (const t of [0, .25, .5, .75, 1]) {
        const u = 1-t;
        const x = u*u*x0 + 2*u*t*xc + t*t*x1;
        const y = u*u*y0 + 2*u*t*yc + t*t*y1;
        const wholeT = (x-a.x)/(b.x-a.x);
        const expected = a.y + 4*bend*wholeT*(1-wholeT);
        assert(Math.abs(y-expected) < .4, `segments must remain on one curve for bend ${bend}`);
      }
    }
  }
});

test("a connector fully covered by overlapping objects does not draw misleading guides", async () => {
  const { clippedQuadraticConnector } = await import("../src/components/Connectors");
  const box = { left: 0, top: 0, width: 300, height: 200 };
  const curve = clippedQuadraticConnector({ x: 120, y: 80 }, { x: 180, y: 80 }, 0, box, box);
  eq([curve.d, curve.arrow, curve.fromGuide, curve.toGuide], ["", "", undefined, undefined]);
});

test("curved connection aims both ends around objects and straight connections stay direct", async () => {
  const { anchorTowardRect, curveControlPoint } = await import("../src/components/Connectors");
  const left = { left: 0, top: 100, width: 300, height: 160 };
  const right = { left: 600, top: 100, width: 300, height: 160 };
  const from = { x: 150, y: 180 }, to = { x: 750, y: 180 };
  const control = curveControlPoint(from, to, -250);
  eq(anchorTowardRect(left, control, 0).normal, { x: 0, y: -1 });
  eq(anchorTowardRect(right, control, 0).normal, { x: 0, y: -1 });
  eq(anchorTowardRect(left, to, 0).normal, { x: 1, y: 0 });
  eq(anchorTowardRect(right, from, 0).normal, { x: -1, y: 0 });
  const lower = { left: 0, top: 500, width: 300, height: 160 };
  const lowerCenter = { x: 150, y: 580 };
  const sideControl = curveControlPoint(from, lowerCenter, 200);
  eq(anchorTowardRect(left, sideControl, 0).normal, { x: -1, y: 0 });
  eq(anchorTowardRect(lower, sideControl, 0).normal, { x: -1, y: 0 });
});

test("free connector endpoints, bend and mixed selection survive undo and normalization", async () => {
  await resetWithBoard("独立连线");
  state().addFreeNoteAt(40, 40);
  const cardId = board().freeCards[0].card.id;
  state().addFreeConnector(200, 200);
  const id = board().connectors![0].id;
  eq([board().connectors![0].fromPoint, board().connectors![0].toPoint], [{ x: 120, y: 200 }, { x: 280, y: 200 }]);
  state().setConnectorBend(id, 42);
  eq(state().moveConnectorEndpoint(id, "from", cardId, "right"), "updated");
  state().addFreeConnector(400, 400);
  const second = board().connectors![1].id;
  eq(state().moveConnectorEndpoint(second, "from", cardId, "right"), "updated");
  state().select({ kind: "connector", id: second });
  state().deleteSelection();
  eq([board().connectors![0].from, board().connectors![0].fromPoint], [cardId, undefined]);
  state().detachConnectorEnd(id, "from", 95, 115);
  const link = board().connectors![0];
  eq([link.from, link.fromPoint, link.bend], ["", { x: 95, y: 115 }, 42]);
  const doc = structuredClone(state().doc!);
  eq(normalizeBoardDoc(doc).root.connectors![0].fromPoint, { x: 95, y: 115 });
  state().setMultiSelection([cardId], [], [id]);
  state().moveBoardItems([{ id: cardId, x: 65, y: 55 }], [], undefined, [{ id, dx: 25, dy: 15 }]);
  eq([board().connectors![0].fromPoint, board().connectors![0].toPoint],
    [{ x: 120, y: 130 }, { x: 305, y: 215 }]);
  state().undo();
  eq(board().connectors![0].fromPoint, { x: 95, y: 115 });
  state().setMultiSelection([cardId], [], [id]);
  state().deleteSelection();
  eq([board().freeCards.length, board().connectors!.length], [0, 0]);
  state().undo();
  eq([board().freeCards.length, board().connectors!.length], [1, 1]);
});

test("updateConnector restyles color, thickness and dash pattern, all undoable", async () => {
  await resetWithBoard("线条样式");
  state().addFreeNoteAt(60, 60);
  state().addFreeNoteAt(420, 60);
  const [a, b] = board().freeCards.map((f) => f.card.id);
  state().addConnector(a, "right", b, "left");
  const id = (board().connectors ?? [])[0].id;
  const past = state().history.past.length;

  state().updateConnector(id, { color: "#8fb8ff" });
  let c = (board().connectors ?? [])[0];
  eq(c.color, "#8fb8ff");
  eq(state().history.past.length, past + 1);

  state().updateConnector(id, { width: 4.5 });
  state().updateConnector(id, { lineStyle: "dotted" });
  c = (board().connectors ?? [])[0];
  eq([c.color, c.width, c.lineStyle], ["#8fb8ff", 4.5, "dotted"]);

  // Thickness is clamped to a sane range.
  state().updateConnector(id, { width: 99 });
  eq((board().connectors ?? [])[0].width, 8);
  state().updateConnector(id, { width: 0.1 });
  eq((board().connectors ?? [])[0].width, 1);
  state().updateConnector(id, { width: 3 });
  eq((board().connectors ?? [])[0].width, 3);

  // Solid is stored explicitly (not just the absence of "dashed").
  state().updateConnector(id, { lineStyle: "solid" });
  eq((board().connectors ?? [])[0].lineStyle, "solid");

  // "default" / null removes the custom color.
  state().updateConnector(id, { color: "default" });
  eq((board().connectors ?? [])[0].color, undefined);
  state().updateConnector(id, { color: "#f0cf65" });
  state().updateConnector(id, { color: null });
  eq((board().connectors ?? [])[0].color, undefined);

  state().undo(); // back to the amber color
  eq((board().connectors ?? [])[0].color, "#f0cf65");
  state().undo(); // back to the default color
  eq((board().connectors ?? [])[0].color, undefined);
});

test("connector styles survive reverse, duplicate and normalization; old dashed flags migrate", async () => {
  await resetWithBoard("样式兼容");
  state().addFreeNoteAt(60, 60);
  state().addFreeNoteAt(420, 60);
  const [a, b] = board().freeCards.map((f) => f.card.id);
  state().addConnector(a, "right", b, "left");
  const id = (board().connectors ?? [])[0].id;
  state().updateConnector(id, { color: "#f07f92", width: 3, lineStyle: "dotted" });
  state().reverseConnector(id);
  const c = (board().connectors ?? [])[0];
  eq([c.from, c.to, c.color, c.width, c.lineStyle], [b, a, "#f07f92", 3, "dotted"]);

  const partial = {
    version: 1,
    id: "b",
    title: "旧数据",
    root: {
      id: "r",
      title: "旧数据",
      color: "sky",
      columns: [],
      freeCards: [],
      connectors: [
        { id: "l1", from: "a", to: "b", dashed: true },
        { id: "l2", from: "a", to: "c", color: "#6fd6c3", width: 50, lineStyle: "dotted" },
        { id: "l3", from: "a", to: "d", width: -3 },
      ],
    },
  } as unknown as BoardDoc;
  const norm = normalizeBoardDoc(partial);
  const links = norm.root.connectors ?? [];
  eq(links[0].lineStyle, "dashed");
  eq([links[1].color, links[1].width, links[1].lineStyle], ["#6fd6c3", 8, "dotted"]);
  eq(links[2].width, undefined);
  eq(links[0].fromSide, "right");
});

test("new folders default to the neutral (near-black) tile colour", async () => {
  await resetWithBoard("默认文件夹颜色");
  await state().addAtCenter("folder");
  eq((board().freeCards[0].card as FolderCard).color, "white");
  eq((board().freeCards[0].card as FolderCard).icon, undefined);
  const colId = (state().addColumnAtEnd(), board().columns[0].id);
  await state().addCardToColumn(colId, "folder");
  eq(board().columns[0].cards[0].color, "white");
  // The folder card is themed after the dark palette now; its color can still be changed and undone.
  state().updateCard(board().columns[0].cards[0].id, colId, (card) => {
    card.color = "sky";
  });
  eq(board().columns[0].cards[0].color, "sky");
  state().undo();
  eq(board().columns[0].cards[0].color, "white");
});

test("renaming a folder card updates its inner board title and is one undo step", async () => {
  await resetWithBoard("文件夹就地重命名");
  await state().addFreeCardAt("folder", 300, 260);
  const before = state().history.past.length;
  const freeId = board().freeCards[0].card.id;
  state().updateCard(freeId, undefined, (card) => {
    if (card.type === "folder") {
      card.title = "设计资料";
      card.board.title = "设计资料";
    }
  });
  const folder = board().freeCards[0].card as FolderCard;
  eq([folder.title, folder.board.title], ["设计资料", "设计资料"]);
  eq(state().history.past.length, before + 1);
  state().undo();
  const reverted = board().freeCards[0].card as FolderCard;
  eq([reverted.title, reverted.board.title], ["Board", "Board"]);
  state().redo();
  eq([(board().freeCards[0].card as FolderCard).title, (board().freeCards[0].card as FolderCard).board.title], ["设计资料", "设计资料"]);

  // Same for a folder row inside a column.
  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "folder");
  const colFolderId = board().columns[0].cards[0].id;
  state().updateCard(colFolderId, colId, (card) => {
    if (card.type === "folder") {
      card.title = "分组里的文件夹";
      card.board.title = "分组里的文件夹";
    }
  });
  const colFolder = board().columns[0].cards[0] as FolderCard;
  eq([colFolder.title, colFolder.board.title], ["分组里的文件夹", "分组里的文件夹"]);
});

/* ------------------------------------------------------------------ */
/* Dragging tools from the toolbar onto the canvas                     */
/* ------------------------------------------------------------------ */

test("addFreeCardAt drops tool cards centred on a world point", async () => {
  await resetWithBoard("拖放创建");
  await state().addFreeCardAt("note", 400, 300);
  let free = board().freeCards[0];
  eq([free.x, free.y, free.width], [256, 254, NOTE_WIDTH]);
  eq(free.card.color, "white");
  eq(state().focusRequest?.field, "body");
  eq(state().selection, { kind: "card", id: free.card.id });
  state().clearFocus();

  await state().addFreeCardAt("todo", 100, 120);
  free = board().freeCards[1];
  eq([free.x, free.y], [100 - COLUMN_WIDTH / 2, 74]);
  eq(free.card.type, "todo");
  eq(state().focusRequest?.field, "title");

  await state().addFreeCardAt("link", 500, 200);
  eq(board().freeCards[2].card.type, "link");
  eq(state().focusRequest?.field, "url");

  await state().addFreeCardAt("folder", 300.4, 260.6);
  free = board().freeCards[3];
  eq([free.x, free.y, free.width], [224.4, 210.6, FOLDER_SIZE]);
  eq((free.card as FolderCard).color, "white");
  eq((free.card as FolderCard).icon, undefined);
  eq(state().selection, { kind: "card", id: free.card.id });
  eq(state().history.past.length, 4);
  state().undo();
  eq(board().freeCards.length, 3);
});

test("addFreeCardAt with an image tool asks for a file and cancels cleanly", async () => {
  await resetWithBoard("拖放图片");
  pickResult = null;
  await state().addFreeCardAt("image", 200, 200);
  eq(board().freeCards.length, 0);
  eq(state().history.past.length, 0);

  pickResult = { asset: "img_drop.png", dataUrl: "data:image/png;base64,AAAA", name: "drop.png" };
  await state().addFreeCardAt("image", 200, 200);
  eq(board().freeCards.length, 1);
  const free = board().freeCards[0];
  eq([free.x, free.y, free.width], [56, 154, NOTE_WIDTH]);
  const img = free.card as ImageCard;
  eq([img.type, img.asset], ["image", "img_drop.png"]);
  eq(state().selection, { kind: "card", id: img.id });
  state().undo();
  eq(board().freeCards.length, 0);
});

test("addColumnAt creates a column at the drop point without moving the camera", async () => {
  await resetWithBoard("拖放分组");
  state().addColumnAt(700.2, 300.8);
  const col = board().columns[0];
  eq([col.x, col.y, col.width, col.cards.length], [672.2, 280.8, COLUMN_WIDTH, 0]);
  eq(col.title, "New column");
  eq(state().selection, { kind: "column", id: col.id });
  eq(state().doc?.view, undefined);
  eq(state().history.past.length, 1);
  state().undo();
  eq(board().columns.length, 0);
  state().redo();
  eq(board().columns.length, 1);
});

test("addCardToColumn with an index inserts at that slot (clamped to the list)", async () => {
  await resetWithBoard("拖入分组");
  state().addColumnAt(400, 200);
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "note");
  await state().addCardToColumn(colId, "todo");
  await state().addCardToColumn(colId, "link");
  eq(board().columns[0].cards.map((c) => c.type), ["note", "todo", "link"]);

  await state().addCardToColumn(colId, "folder", 0);
  await state().addCardToColumn(colId, "note", 2);
  eq(board().columns[0].cards.map((c) => c.type), ["folder", "note", "note", "todo", "link"]);
  eq(state().selection, { kind: "card", id: board().columns[0].cards[2].id, columnId: colId });
  eq(state().focusRequest?.field, "body");

  await state().addCardToColumn(colId, "todo", 99);
  eq(board().columns[0].cards[board().columns[0].cards.length - 1].type, "todo");
  await state().addCardToColumn(colId, "folder", -5);
  eq(board().columns[0].cards[0].type, "folder");

  // A folder dropped into a column keeps the neutral tile colour.
  eq((board().columns[0].cards[0] as FolderCard).color, "white");
  eq(state().toast?.message.includes("Board created"), true);
});

test("addCardToColumn with an image asks for a file; cancelling inserts nothing", async () => {
  await resetWithBoard();
  state().addColumnAt(400, 200);
  const colId = board().columns[0].id;
  pickResult = null;
  await state().addCardToColumn(colId, "image", 0);
  eq(board().columns[0].cards.length, 0);
  pickResult = { asset: "img_col_drop.png", dataUrl: "data:image/png;base64,AAAA", name: "col.png" };
  await state().addCardToColumn(colId, "image", 0);
  eq(board().columns[0].cards.length, 1);
  eq((board().columns[0].cards[0] as ImageCard).asset, "img_col_drop.png");
});

/* ------------------------------------------------------------------ */
/* Dragging a connector's head or tail onto another card               */
/* ------------------------------------------------------------------ */

test("moveConnectorEndpoint re-attaches the arrow head (to) while keeping the tail, id and style", async () => {
  await resetWithBoard("拖动箭头端");
  await state().addFreeCardAt("note", 200, 200);
  await state().addFreeCardAt("note", 600, 200);
  await state().addFreeCardAt("folder", 600, 500);
  const [a, b, c] = board().freeCards.map((f) => f.card.id);
  eq(state().addConnector(a, "right", b, "left"), "added");
  const id = (board().connectors ?? [])[0].id;
  state().updateConnector(id, { color: "#8fb8ff", width: 3, lineStyle: "solid" });
  const past = state().history.past.length;
  state().select({ kind: "connector", id });

  eq(state().moveConnectorEndpoint(id, "to", c, "top"), "updated");
  let conn = (board().connectors ?? [])[0];
  eq([conn.id, conn.from, conn.fromSide, conn.to, conn.toSide], [id, a, "right", c, "top"]);
  eq([conn.color, conn.width, conn.lineStyle], ["#8fb8ff", 3, "solid"]);
  eq(state().history.past.length, past + 1);
  eq(state().selection, { kind: "connector", id }); // selection stays on the connector being re-attached

  state().undo();
  conn = (board().connectors ?? [])[0];
  eq([conn.to, conn.toSide], [b, "left"]);
  state().redo();
  eq((board().connectors ?? [])[0].to, c);
});

test("moveConnectorEndpoint re-attaches the tail (from); invalid, unchanged and duplicate drops are refused", async () => {
  await resetWithBoard("拖动起点");
  await state().addFreeCardAt("note", 200, 200);
  await state().addFreeCardAt("note", 600, 200);
  await state().addFreeCardAt("todo", 200, 500);
  await state().addFreeCardAt("link", 650, 520);
  const [a, b, d, e] = board().freeCards.map((f) => f.card.id);
  eq(state().addConnector(a, "right", b, "left"), "added");
  const id = (board().connectors ?? [])[0].id;
  eq(state().addConnector(a, "right", e, "top"), "added"); // a second outgoing line from A

  // Drag the tail of A→B onto D: the head stays on B.
  eq(state().moveConnectorEndpoint(id, "from", d, "bottom"), "updated");
  let conn = (board().connectors ?? []).find((c) => c.id === id)!;
  eq([conn.from, conn.fromSide, conn.to, conn.toSide], [d, "bottom", b, "left"]);

  // Same endpoint again: unchanged, no history entry, no duplicate toast path.
  const past = state().history.past.length;
  eq(state().moveConnectorEndpoint(id, "from", d, "bottom"), "unchanged");
  eq(state().moveConnectorEndpoint(id, "to", b, "left"), "unchanged");
  eq(state().history.past.length, past);

  // Tail cannot be dropped on the card the head is already attached to (a card can't link to itself).
  eq(state().moveConnectorEndpoint(id, "from", b, "right"), "invalid");
  eq(state().moveConnectorEndpoint(id, "to", d, "left"), "invalid");
  eq(state().moveConnectorEndpoint(id, "to", "missing", "left"), "invalid");
  eq(state().moveConnectorEndpoint("line_missing", "to", e, "left"), "invalid");
  conn = (board().connectors ?? []).find((c) => c.id === id)!;
  eq([conn.from, conn.to], [d, b]);

  // Moving the head of D→B to E as left would make D→E (right? no—side is explicit) — allowed.
  eq(state().moveConnectorEndpoint(id, "to", e, "left"), "updated");
  conn = (board().connectors ?? []).find((c) => c.id === id)!;
  eq([conn.from, conn.fromSide, conn.to, conn.toSide], [d, "bottom", e, "left"]);

  // Another connector already runs A.right → E.top. Re-attaching this connector's tail to A.right
  // yields A.right → E.left — a different target edge, so it is allowed alongside the existing line.
  const other = (board().connectors ?? []).find((c) => c.id !== id)!;
  eq([other.from, other.fromSide, other.to, other.toSide], [a, "right", e, "top"]);
  eq(state().moveConnectorEndpoint(id, "from", a, "right"), "updated");
  const third = (board().connectors ?? []).find((c) => c.id === id)!;
  eq([third.from, third.fromSide, third.to, third.toSide], [a, "right", e, "left"]);
});

test("moveConnectorEndpoint refuses to create an exact duplicate of another connector", async () => {
  await resetWithBoard("拖动去重");
  await state().addFreeCardAt("note", 200, 200);
  await state().addFreeCardAt("note", 600, 200);
  await state().addFreeCardAt("note", 200, 500);
  const [a, b, d] = board().freeCards.map((f) => f.card.id);
  eq(state().addConnector(a, "right", b, "left"), "added");
  eq(state().addConnector(a, "right", d, "top"), "added");
  const [toB, toD] = board().connectors ?? [];
  const past = state().history.past.length;

  // Re-attaching the head of A→D to B as left would duplicate A.right→B.left.
  eq(state().moveConnectorEndpoint(toD.id, "to", b, "left"), "exists");
  let second = (board().connectors ?? []).find((c) => c.id === toD.id)!;
  eq([second.to, second.toSide], [d, "top"]);
  eq(state().history.past.length, past);

  // A different edge on the same target is not a duplicate.
  eq(state().moveConnectorEndpoint(toD.id, "to", b, "bottom"), "updated");
  second = (board().connectors ?? []).find((c) => c.id === toD.id)!;
  eq([second.to, second.toSide], [b, "bottom"]);
  eq((board().connectors ?? []).find((c) => c.id === toB.id)!.toSide, "left");

  // Moving the tail of the second connector to B would make B→B: invalid.
  eq(state().moveConnectorEndpoint(toD.id, "from", b, "top"), "invalid");
  eq(state().moveConnectorEndpoint(toD.id, "from", a, "right"), "unchanged");
});

/* ------------------------------------------------------------------ */
/* Images dropped from Explorer & folder custom icons                  */
/* ------------------------------------------------------------------ */

test("pre-imported assets (dropped images) skip the file dialog and land at the drop point", async () => {
  await resetWithBoard("拖入图片");
  pickResult = null; // no dialog result available: only presetAsset can create the card
  await state().addFreeCardAt("image", 300, 300, "img_dropped_a.png");
  eq(board().freeCards.length, 1);
  const free = board().freeCards[0];
  eq([free.x, free.y, free.width], [156, 254, NOTE_WIDTH]);
  eq((free.card as ImageCard).asset, "img_dropped_a.png");
  eq(state().selection, { kind: "card", id: free.card.id });

  state().addColumnAt(600, 200);
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "image", 0, "img_dropped_b.png");
  eq(board().columns[0].cards.length, 1);
  eq((board().columns[0].cards[0] as ImageCard).asset, "img_dropped_b.png");
  eq(state().selection, { kind: "card", id: board().columns[0].cards[0].id, columnId: colId });
  state().undo();
  eq(board().columns[0].cards.length, 0);
});

test("folder custom icon images are optional, editable, clonable and cleared by built-in icons", async () => {
  await resetWithBoard("自定义文件夹图标");
  await state().addFreeCardAt("folder", 300, 300);
  const folderId = board().freeCards[0].card.id;
  eq((board().freeCards[0].card as FolderCard).iconAsset, undefined);
  state().updateCard(folderId, undefined, (card) => {
    if (card.type === "folder") card.iconAsset = "img_icon_a.png";
  });
  eq((board().freeCards[0].card as FolderCard).iconAsset, "img_icon_a.png");
  // The built-in icon stays as a fallback while a custom image is shown.
  eq((board().freeCards[0].card as FolderCard).icon, undefined);
  state().duplicateCard(folderId);
  const copy = board().freeCards[1].card as FolderCard;
  eq(copy.iconAsset, "img_icon_a.png");
  assert(copy.id !== folderId, "copy needs a new id");
  // Choosing a built-in icon replaces (clears) the custom image, like the picker does.
  state().updateCard(folderId, undefined, (card) => {
    if (card.type !== "folder") return;
    card.icon = "rocket";
    delete card.iconAsset;
  });
  eq((board().freeCards[0].card as FolderCard).icon, "rocket");
  eq((board().freeCards[0].card as FolderCard).iconAsset, undefined);
  eq(copy.iconAsset, "img_icon_a.png");
  state().undo();
  eq((board().freeCards[0].card as FolderCard).iconAsset, "img_icon_a.png");
});

test("folder icon library: 160 unique built-in icons in 10 categories, plus lookups", async () => {
  const icons = await import("../src/components/FolderIcon");
  eq(icons.FOLDER_ICON_CATEGORIES.length, 10);
  let total = 0;
  const ids = new Set<string>();
  for (const category of icons.FOLDER_ICON_CATEGORIES) {
    eq(category.icons.length, 16, `category ${category.id} size`);
    assert(category.label.length > 0, "category needs a label");
    for (const icon of category.icons) {
      assert(!ids.has(icon.id), `duplicate icon id ${icon.id}`);
      ids.add(icon.id);
      total += 1;
    }
  }
  eq(total, 160);
  eq(icons.FOLDER_ICON_OPTIONS.length, 160);
  eq(icons.FOLDER_ICON_OPTIONS[0].id, "folder");
  eq(icons.FOLDER_ICON_OPTIONS[0].Icon, null);
  eq(icons.folderCategoryForIcon("rocket"), "work");
  eq(icons.folderCategoryForIcon("gamepad-2"), "fun");
  eq(icons.folderCategoryForIcon(undefined), "basic");
  eq(icons.folderCategoryForIcon("no-such-icon"), "basic");
  eq(icons.folderIconLabel("lightbulb"), "Idea");
  eq(icons.folderIconLabel(undefined), "Folder");
  eq(icons.folderIconLabel("star", true), "Custom image");
  assert(icons.FOLDER_ICON_CATEGORIES.every((c) => c.icons.every((i) => i.label.length > 0)), "every icon needs a label");
});

/* ------------------------------------------------------------------ */
/* Workspace storage: real nested folders on disk                      */
/* ------------------------------------------------------------------ */

/** Builds a rich board tree: folder → folder → note, plus a folder inside a column, plus connectors. */
function buildNestedDoc(storage: any, title = "项目总览"): { ws: string; doc: any; ids: any } {
  const ws = storage.workspaceDir as string;
  const created = storage.createBoard({ title, color: "sky", root: buildBlankBoard(title).root });
  const doc = created.doc;
  const leafNote = createNote("叶子便签", "最里面的一层", "butter");
  const f2 = createFolder("第二层", createBoardNode("第二层"), "white") as FolderCard;
  f2.board.title = "第二层";
  f2.icon = "lightbulb";
  f2.board.freeCards.push(createFreeCard(leafNote, 12, 34, 288));
  const innerNote = createNote("第一层里的便签", "hello", "white");
  const f1 = createFolder("第一层", createBoardNode("第一层"), "white") as FolderCard;
  f1.board.title = "第一层";
  f1.board.freeCards.push(createFreeCard(f2, 40, 50, 152));
  f1.board.freeCards.push(createFreeCard(innerNote, 260, 50, 288));
  f1.board.connectors = [{ id: "line_child", from: f1.board.freeCards[0].card.id, to: innerNote.id, fromSide: "left", toSide: "right" }];
  doc.root.freeCards.push(createFreeCard(f1, 100, 120, 152));

  const g1 = createFolder("列里的文件夹", createBoardNode("列里的文件夹"), "white") as FolderCard;
  g1.iconAsset = "img_custom_icon.png";
  g1.board.freeCards.push(createFreeCard(createNote("列文件夹里的便签", "", "sky"), 5, 6, 288));
  const col = createColumn("分组", [g1], "plain", { x: 10, y: 20, width: 308 });
  doc.root.columns.push(col);
  doc.root.connectors = [{ id: "line_root", from: f1.id, to: g1.id, fromSide: "right", toSide: "left", color: "#8fb8ff", width: 3, lineStyle: "dotted" }];
  doc.root.title = title;
  doc.title = title;
  doc.view = { x: 64, y: 56, zoom: 1 };
  doc.views = { [f1.board.id]: { x: 10, y: 20, zoom: 0.9 } };
  return { ws, doc, ids: { f1: f1.id, f2: f2.id, g1: g1.id, f1Board: f1.board.id, f2Board: f2.board.id, leafNote: leafNote.id } };
}

test("storage: boards are folders and every folder card is a real nested folder with its own board.json", () => {
  const storage = createStorage(tempWorkspace("storage-tree"));
  const { ws, doc, ids } = buildNestedDoc(storage);
  const saved = storage.saveBoard({ id: doc.id, doc });
  eq(saved.index.summaries[doc.id].file, "项目总览/board.json");
  eq((saved.index.summaries[doc.id] as any).title, "项目总览");

  const tree = listTree(ws);
  for (const expected of [
    "assets/",
    "trash/",
    "workspace.json",
    "项目总览/board.json",
    "项目总览/第一层/board.json",
    "项目总览/第一层/第二层/board.json",
    "项目总览/列里的文件夹/board.json",
  ]) {
    assert(tree.includes(expected), `missing on disk: ${expected} — got ${JSON.stringify(tree)}`);
  }

  // Parent board.json: folder cards point at child directories and no longer embed child boards.
  const onDisk = readJsonFile(pathNode.join(ws, "项目总览", "board.json"));
  const cardOnDisk = onDisk.root.freeCards[0].card;
  eq(cardOnDisk.dir, "第一层");
  eq(cardOnDisk.board, undefined);
  eq(cardOnDisk.type, "folder");
  const columnCardOnDisk = onDisk.root.columns[0].cards[0];
  eq([columnCardOnDisk.dir, columnCardOnDisk.iconAsset, columnCardOnDisk.board], ["列里的文件夹", "img_custom_icon.png", undefined]);
  eq(onDisk.root.connectors, [{ id: "line_root", from: ids.f1, to: ids.g1, fromSide: "right", toSide: "left", color: "#8fb8ff", width: 3, lineStyle: "dotted" }]);
  eq([onDisk.view, onDisk.views[ids.f1Board]], [{ x: 64, y: 56, zoom: 1 }, { x: 10, y: 20, zoom: 0.9 }]);

  const level1 = readJsonFile(pathNode.join(ws, "项目总览", "第一层", "board.json"));
  eq([level1.id, level1.title, level1.color], [ids.f1Board, "第一层", "sky"]);
  eq(level1.root.connectors.length, 1);
  const nestedCard = level1.root.freeCards[0].card;
  eq([nestedCard.dir, nestedCard.icon, nestedCard.board], ["第二层", "lightbulb", undefined]);
  const level2 = readJsonFile(pathNode.join(ws, "项目总览", "第一层", "第二层", "board.json"));
  eq(level2.root.freeCards[0].card.title, "叶子便签");

  // Loading rebuilds the exact nested model in memory.
  const loaded = storage.loadBoard(doc.id);
  eq(loaded.root.title, "项目总览");
  const lf1 = loaded.root.freeCards[0].card;
  eq([lf1.id, lf1.title, "dir" in lf1, "board" in lf1], [ids.f1, "第一层", false, true]);
  eq([lf1.board.id, lf1.board.title, lf1.board.freeCards.length, lf1.board.connectors.length], [ids.f1Board, "第一层", 2, 1]);
  const lf2 = lf1.board.freeCards[0].card;
  eq([lf2.id, lf2.title, lf2.icon, lf2.board.id, "dir" in lf2], [ids.f2, "第二层", "lightbulb", ids.f2Board, false]);
  eq([lf2.board.freeCards[0].card.title, lf2.board.freeCards[0].card.body], ["叶子便签", "最里面的一层"]);
  const lg1 = loaded.root.columns[0].cards[0];
  eq([lg1.title, lg1.iconAsset, lg1.board.freeCards.length, "dir" in lg1], ["列里的文件夹", "img_custom_icon.png", 1, false]);
  eq(loaded.root.connectors[0].width, 3);
  fsNode.rmSync(ws, { recursive: true, force: true });
});

test("storage: renaming a folder or board renames its directory; unchanged titles keep their folder", () => {
  const storage = createStorage(tempWorkspace("storage-rename"));
  const { ws, doc, ids } = buildNestedDoc(storage);
  storage.saveBoard({ id: doc.id, doc });

  // Rename folder 第一层 → 灵感库 (both the card title and its child board title).
  const f1 = doc.root.freeCards[0].card;
  f1.title = "灵感库";
  f1.board.title = "灵感库";
  storage.saveBoard({ id: doc.id, doc });
  let tree = listTree(ws);
  assert(tree.includes("项目总览/灵感库/board.json"), "renamed folder dir should exist");
  assert(tree.includes("项目总览/灵感库/第二层/board.json"), "nested folder should move with its parent");
  assert(!tree.includes("项目总览/第一层/"), "old folder dir should be gone");
  eq(readJsonFile(pathNode.join(ws, "项目总览", "board.json")).root.freeCards[0].card.dir, "灵感库");

  // Re-saving with no title change must not create "灵感库 2" or similar churn.
  storage.saveBoard({ id: doc.id, doc });
  storage.saveBoard({ id: doc.id, doc });
  tree = listTree(ws);
  assert(tree.includes("项目总览/灵感库/board.json") && !tree.includes("项目总览/灵感库 2/"), "dir should stay stable");

  // Rename the top-level board: its whole directory (with nested folders) is renamed.
  doc.root.title = "项目总览 2026";
  doc.title = "项目总览 2026";
  const renamed = storage.saveBoard({ id: doc.id, doc });
  tree = listTree(ws);
  assert(tree.includes("项目总览 2026/灵感库/第二层/board.json"), "whole tree should move to the new board folder");
  assert(!tree.includes("项目总览/"), "old board folder should be gone");
  eq(renamed.index.summaries[doc.id].file, "项目总览 2026/board.json");
  eq(renamed.index.summaries[doc.id].title, "项目总览 2026");
  const loaded = storage.loadBoard(doc.id);
  eq([loaded.root.title, loaded.root.freeCards[0].card.title, loaded.root.freeCards[0].card.board.freeCards[0].card.title], ["项目总览 2026", "灵感库", "第二层"]);
  fsNode.rmSync(ws, { recursive: true, force: true });
});

test("storage: folder name collisions get stable suffixes and never overwrite each other", () => {
  const storage = createStorage(tempWorkspace("storage-collide"));
  const ws = storage.workspaceDir as string;
  const created = storage.createBoard({ title: "画板", color: "sky", root: buildBlankBoard("画板").root });
  const doc = created.doc;
  const a = createFolder("同名片", createBoardNode("同名片"), "white") as FolderCard;
  const b = createFolder("同名片", createBoardNode("同名片"), "white") as FolderCard;
  a.title = "同名片";
  b.title = "同名片";
  a.icon = "star";
  b.icon = "rocket";
  a.board.title = "同名片";
  b.board.title = "同名片";
  a.board.freeCards.push(createFreeCard(createNote("A 的内容", "", "white"), 0, 0, 288));
  b.board.freeCards.push(createFreeCard(createNote("B 的内容", "", "white"), 0, 0, 288));
  doc.root.freeCards.push(createFreeCard(a, 0, 0, 152), createFreeCard(b, 200, 0, 152));
  storage.saveBoard({ id: doc.id, doc });
  let onDisk = readJsonFile(pathNode.join(ws, "画板", "board.json"));
  eq(onDisk.root.freeCards.map((f: any) => f.card.dir), ["同名片", "同名片 2"]);
  eq(readJsonFile(pathNode.join(ws, "画板", "同名片", "board.json")).root.freeCards[0].card.title, "A 的内容");
  eq(readJsonFile(pathNode.join(ws, "画板", "同名片 2", "board.json")).root.freeCards[0].card.title, "B 的内容");

  // Saving again keeps the suffixed names stable (no endless 同名片 3/4…).
  storage.saveBoard({ id: doc.id, doc });
  storage.saveBoard({ id: doc.id, doc });
  onDisk = readJsonFile(pathNode.join(ws, "画板", "board.json"));
  eq(onDisk.root.freeCards.map((f: any) => f.card.dir), ["同名片", "同名片 2"]);
  eq(listTree(ws).filter((p) => p.startsWith("画板/同名片")).sort(), ["画板/同名片 2/", "画板/同名片 2/board.json", "画板/同名片/", "画板/同名片/board.json"]);

  // Rename B to something unique: only B's directory changes.
  b.title = "火箭计划";
  b.board.title = "火箭计划";
  storage.saveBoard({ id: doc.id, doc });
  onDisk = readJsonFile(pathNode.join(ws, "画板", "board.json"));
  eq(onDisk.root.freeCards.map((f: any) => f.card.dir), ["同名片", "火箭计划"]);
  // Rename A to the same title as B: it picks a free suffix and B keeps its directory.
  a.title = "火箭计划";
  a.board.title = "火箭计划";
  storage.saveBoard({ id: doc.id, doc });
  onDisk = readJsonFile(pathNode.join(ws, "画板", "board.json"));
  // Both cards now share the title 火箭计划; the directories must stay distinct and the reloaded content intact.
  const renamingDirs = onDisk.root.freeCards.map((f: any) => f.card.dir);
  eq(new Set(renamingDirs).size, 2);
  assert(renamingDirs.includes("火箭计划"), "B keeps its directory");
  const loaded = storage.loadBoard(doc.id);
  const loadedA = loaded.root.freeCards.find((f: any) => f.card.id === a.id).card;
  const loadedB = loaded.root.freeCards.find((f: any) => f.card.id === b.id).card;
  eq([loadedA.title, loadedA.board.freeCards[0].card.title, loadedA.icon], ["火箭计划", "A 的内容", "star"]);
  eq([loadedB.title, loadedB.board.freeCards[0].card.title, loadedB.icon], ["火箭计划", "B 的内容", "rocket"]);

  // Top-level boards with the same title get unique folders too.
  const second = storage.createBoard({ title: "画板", color: "sky", root: buildBlankBoard("画板").root });
  const third = storage.createBoard({ title: "画板", color: "sky", root: buildBlankBoard("画板").root });
  eq(second.index.summaries[second.doc.id].file, "画板 2/board.json");
  eq(third.index.summaries[third.doc.id].file, "画板 3/board.json");
  eq(listTree(ws).filter((p) => p.endsWith("/board.json") && !p.includes("/同名片") && !p.includes("/火箭计划")).sort(), ["画板 2/board.json", "画板 3/board.json", "画板/board.json"]);
  fsNode.rmSync(ws, { recursive: true, force: true });
});

test("storage: reserved or dangerous titles become safe directory names", () => {
  const storage = createStorage(tempWorkspace("storage-safe"));
  const ws = storage.workspaceDir as string;
  const names = new Map<string, string>();
  for (const title of ["assets", "trash", "boards", "CON", "..", "a/b:c*?", ".hidden", "x".repeat(80)]) {
    const res = storage.createBoard({ title, color: "sky", root: buildBlankBoard(title).root });
    names.set(title, res.index.summaries[res.doc.id].file);
  }
  eq(names.get("assets"), "assets 画板/board.json");
  eq(names.get("trash"), "trash 画板/board.json");
  eq(names.get("boards"), "boards 画板/board.json");
  eq(names.get("CON"), "CON_画板/board.json");
  const dotdot = names.get("..") as string;
  eq(dotdot, "未命名画板/board.json");
  eq(names.get("a/b:c*?"), "a b c/board.json");
  assert((names.get(".hidden") as string).startsWith("hidden/"), "leading dots are stripped");
  assert((names.get("x".repeat(80)) as string).length < 60, "long titles are truncated");
  for (const file of names.values()) {
    assert(fsNode.existsSync(pathNode.join(ws, file as string)), `board file should exist: ${file}`);
  }
  // Reserved workspace directories were not touched as boards.
  assert(fsNode.statSync(pathNode.join(ws, "assets")).isDirectory(), "assets dir still exists");
  assert(fsNode.statSync(pathNode.join(ws, "trash")).isDirectory(), "trash dir still exists");
  fsNode.rmSync(ws, { recursive: true, force: true });
});

test("storage: deleting a folder card or a board moves directories to trash; re-adding the folder restores it", () => {
  const storage = createStorage(tempWorkspace("storage-trash"));
  const { ws, doc, ids } = buildNestedDoc(storage);
  storage.saveBoard({ id: doc.id, doc });

  // Delete folder 第一层 from the board (like deleting the folder card), then save.
  const f1Free = doc.root.freeCards[0];
  doc.root.freeCards = [];
  storage.saveBoard({ id: doc.id, doc });
  let tree = listTree(ws);
  assert(!tree.includes("项目总览/第一层/"), "deleted folder dir should leave the board folder");
  const removedTrash = tree.find((p) => p.startsWith("trash/removed-folder-第一层") && p.endsWith("/board.json"));
  assert(Boolean(removedTrash), `deleted folder should be kept in trash — got ${JSON.stringify(tree)}`);
  assert(tree.some((p) => p.startsWith("trash/removed-folder-第一层") && p.endsWith("第二层/board.json")), "nested folder goes to trash with its parent");

  // Undo (re-add the folder card) + save restores the whole nested directory tree.
  doc.root.freeCards = [f1Free];
  storage.saveBoard({ id: doc.id, doc });
  tree = listTree(ws);
  assert(tree.includes("项目总览/第一层/第二层/board.json"), "restored folder tree should be back on disk");
  eq(storage.loadBoard(doc.id).root.freeCards[0].card.board.freeCards[0].card.title, "第二层");

  // Deleting the whole board moves its complete directory to trash.
  const res = storage.deleteBoard(doc.id);
  eq(res.index.boardOrder, []);
  eq(res.index.summaries[doc.id], undefined);
  tree = listTree(ws);
  assert(!tree.some((p) => p.startsWith("项目总览/")), "board folder should be gone from the workspace root");
  assert(tree.some((p) => p.startsWith("trash/项目总览-") && p.endsWith("第一层/第二层/board.json")), "whole board folder (with nested folders) should be in trash");
  fsNode.rmSync(ws, { recursive: true, force: true });
});

test("storage: legacy flat boards/*.json workspace migrates to nested folders and keeps a backup in trash", () => {
  const ws = tempWorkspace("storage-legacy");
  fsNode.mkdirSync(pathNode.join(ws, "boards"), { recursive: true });
  fsNode.mkdirSync(pathNode.join(ws, "assets"), { recursive: true });
  fsNode.writeFileSync(pathNode.join(ws, "assets", "keep.png"), "fake-png");

  // legacy board 1 with a nested folder + connectors + icon fields
  const leafNote = createNote("旧版叶子便签", "迁移后仍在", "butter");
  const inner = createFolder("嵌套文件夹", createBoardNode("嵌套文件夹"), "sky") as FolderCard;
  inner.icon = "lightbulb";
  inner.board.freeCards.push(createFreeCard(leafNote, 30, 40, 288));
  const outer = createFolder("旧版文件夹", createBoardNode("旧版文件夹"), "sky") as FolderCard;
  outer.board.freeCards.push(createFreeCard(inner, 10, 10, 152));
  const legacyRoot = buildBlankBoard("旧画板")!.root;
  legacyRoot.freeCards.push(createFreeCard(outer, 50, 60, 152));
  legacyRoot.connectors = [{ id: "line_legacy", from: outer.id, to: leafNote.id, fromSide: "bottom", toSide: "top" }];
  const legacyDoc = { version: 1, id: "b_legacy1", title: "旧画板", color: "sky", root: legacyRoot, views: {}, createdAt: 111, updatedAt: 222 };
  fsNode.writeFileSync(pathNode.join(ws, "boards", "旧画板.json"), JSON.stringify(legacyDoc, null, 2));
  const legacyDoc2 = { version: 1, id: "b_legacy2", title: "第二块", color: "sage", root: buildBlankBoard("第二块").root, views: {}, createdAt: 333, updatedAt: 444 };
  legacyDoc2.root.title = "第二块";
  fsNode.writeFileSync(pathNode.join(ws, "boards", "第二块.json"), JSON.stringify(legacyDoc2, null, 2));
  const oldIndex = {
    version: 1,
    name: "旧的工作区",
    boardOrder: ["b_legacy2", "b_legacy1"],
    recent: ["b_legacy1"],
    summaries: {
      b_legacy1: { id: "b_legacy1", title: "旧画板", color: "sky", file: "旧画板.json", createdAt: 111, updatedAt: 222, columns: 0, cards: 1 },
      b_legacy2: { id: "b_legacy2", title: "第二块", color: "sage", file: "第二块.json", createdAt: 333, updatedAt: 444, columns: 0, cards: 0 },
    },
    createdAt: 1,
    updatedAt: 2,
  };
  fsNode.writeFileSync(pathNode.join(ws, "workspace.json"), JSON.stringify(oldIndex, null, 2));

  const storage = createStorage(ws);
  const payload = storage.loadWorkspace();
  eq(payload.dir, ws);
  eq(payload.index.name, "旧的工作区");
  eq(payload.index.boardOrder, ["b_legacy2", "b_legacy1"]);
  eq(payload.index.recent, ["b_legacy1"]);
  eq(payload.index.summaries.b_legacy1.file, "旧画板/board.json");
  eq(payload.index.summaries.b_legacy2.file, "第二块/board.json");
  eq(payload.index.summaries.b_legacy1.title, "旧画板");

  const tree = listTree(ws);
  for (const expected of [
    "assets/keep.png",
    "旧画板/board.json",
    "旧画板/旧版文件夹/board.json",
    "旧画板/旧版文件夹/嵌套文件夹/board.json",
    "第二块/board.json",
  ]) {
    assert(tree.includes(expected), `migrated tree missing ${expected}: ${JSON.stringify(tree)}`);
  }
  assert(!tree.includes("boards/"), "legacy boards folder should be moved away");
  const backupRoots = tree.filter((p) => /^trash\/legacy-boards-[^/]+\/$/.test(p));
  eq(backupRoots.length, 1);
  assert(tree.includes(`${backupRoots[0]}旧画板.json`), "legacy files kept as backup in trash");
  assert(tree.includes(`${backupRoots[0]}第二块.json`), "all legacy files kept as backup in trash");

  const loaded = storage.loadBoard("b_legacy1");
  eq([loaded.id, loaded.root.title, loaded.createdAt, loaded.updatedAt], ["b_legacy1", "旧画板", 111, 222]);
  const lf = loaded.root.freeCards[0].card;
  eq([lf.title, lf.board.freeCards[0].card.title, lf.board.freeCards[0].card.icon], ["旧版文件夹", "嵌套文件夹", "lightbulb"]);
  eq(lf.board.freeCards[0].card.board.freeCards[0].card.title, "旧版叶子便签");
  eq(loaded.root.connectors[0].id, "line_legacy");
  eq(storage.loadBoard("b_legacy2").root.title, "第二块");

  // A second load must be idempotent (no extra folders, no second backup).
  const again = storage.loadWorkspace();
  eq(again.index.boardOrder, ["b_legacy2", "b_legacy1"]);
  eq(listTree(ws).filter((p) => /^trash\/legacy-boards-[^/]+\/$/.test(p)).length, 1);
  eq(listTree(ws).filter((p) => p === "旧画板/board.json").length, 1);
  fsNode.rmSync(ws, { recursive: true, force: true });
});

test("storage: a broken legacy workspace aborts migration without losing or duplicating anything", () => {
  const ws = tempWorkspace("storage-legacy-bad");
  fsNode.mkdirSync(pathNode.join(ws, "boards"), { recursive: true });
  fsNode.writeFileSync(pathNode.join(ws, "boards", "A.json"), JSON.stringify({ version: 1, id: "b_good", title: "好的", color: "sky", root: buildBlankBoard("好的").root }));
  fsNode.writeFileSync(pathNode.join(ws, "boards", "B.json"), "{ this is not json");
  const storage = createStorage(ws);
  let threw = false;
  try {
    storage.loadWorkspace();
  } catch {
    threw = true;
  }
  assert(threw, "migration should fail loudly when a legacy board file is unreadable");
  const tree = listTree(ws);
  assert(tree.includes("boards/A.json") && tree.includes("boards/B.json"), "legacy files must stay untouched after a failed migration");
  assert(!tree.includes("好的/"), "partially migrated folders must be rolled back");
  fsNode.rmSync(ws, { recursive: true, force: true });
});

test("storage: folder references cannot escape the board directory", () => {
  const ws = tempWorkspace("storage-safety");
  fsNode.mkdirSync(pathNode.join(ws, "画板"), { recursive: true });
  fsNode.mkdirSync(pathNode.join(ws, "outside"), { recursive: true });
  const outsideRoot = {
    id: "root_outside",
    title: "外面的内容",
    color: "sky",
    columns: [],
    freeCards: [{ x: 0, y: 0, width: 288, card: { id: "n1", type: "note", color: "white", title: "机密", body: "" } }],
  };
  fsNode.writeFileSync(
    pathNode.join(ws, "outside", "board.json"),
    JSON.stringify({ version: 1, id: "root_outside", title: "外面的内容", color: "sky", root: outsideRoot }),
  );
  const evilBoard = {
    version: 1,
    id: "b_evil",
    title: "画板",
    color: "sky",
    views: {},
    createdAt: 1,
    updatedAt: 2,
    root: {
      id: "root_evilboard",
      title: "画板",
      color: "sky",
      columns: [],
      connectors: [],
      freeCards: [
        { x: 0, y: 0, width: 152, card: { id: "folder_1", type: "folder", color: "white", title: "偷看", dir: "../outside" } },
        { x: 200, y: 0, width: 152, card: { id: "folder_2", type: "folder", color: "white", title: "穿越", dir: "a/../../outside" } },
        { x: 400, y: 0, width: 152, card: { id: "folder_3", type: "folder", color: "white", title: "绝对路径", dir: pathNode.join(ws, "outside") } },
        { x: 600, y: 0, width: 152, card: { id: "folder_4", type: "folder", color: "white", title: "反斜杠", dir: "..\\outside" } },
      ],
    },
  };
  fsNode.writeFileSync(pathNode.join(ws, "画板", "board.json"), JSON.stringify(evilBoard));
  fsNode.writeFileSync(
    pathNode.join(ws, "workspace.json"),
    JSON.stringify({
      version: 1,
      name: "x",
      boardOrder: ["b_evil"],
      recent: ["b_evil"],
      summaries: { b_evil: { id: "b_evil", title: "画板", color: "sky", file: "画板/board.json", createdAt: 1, updatedAt: 2, columns: 0, cards: 4 } },
      createdAt: 1,
      updatedAt: 2,
    }),
  );
  const storage = createStorage(ws);
  const loaded = storage.loadBoard("b_evil");
  eq(loaded.root.freeCards.map((f: any) => f.card.title), ["偷看", "穿越", "绝对路径", "反斜杠"]);
  for (const free of loaded.root.freeCards) {
    eq(free.card.board.freeCards.length, 0, `folder ${free.card.title} must not read outside the board directory`);
    eq(free.card.board.title === "外面的内容", false);
    eq("dir" in free.card, false);
  }
  // The files outside the board folder were never touched.
  assert(fsNode.existsSync(pathNode.join(ws, "outside", "board.json")), "outside board.json stays untouched");
  fsNode.rmSync(ws, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ */
/* 笔记（Markdown long-form notes） + column snap alignment            */
/* ------------------------------------------------------------------ */

test("doc cards: created by the toolbar builder, clonable, normalized, and usable in columns", async () => {
  await resetWithBoard("长笔记卡片");
  await state().addFreeCardAt("doc", 420, 300);
  const free = board().freeCards[0];
  eq(free.card.type, "doc");
  eq([free.x, free.y, free.width], [420 - COLUMN_WIDTH / 2, 300 - 46, COLUMN_WIDTH]);
  const docCard = free.card as DocCard;
  eq([docCard.title, docCard.markdown, docCard.color], ["", "", "white"]);
  eq(state().focusRequest?.field, "title");

  const copy = cloneCardWithNewIds(docCard) as DocCard;
  assert(copy.id !== docCard.id && copy.type === "doc" && copy.title === "" && copy.markdown === "", "cloned doc gets a new id and keeps its fields");
  docCard.markdown = "# 原标题";
  eq(copy.markdown, "", "clone must not share the markdown string mutation");

  state().addColumnAtEnd();
  const colId = board().columns[0].id;
  await state().addCardToColumn(colId, "doc");
  const inCol = board().columns[0].cards[0] as DocCard;
  eq([inCol.type, inCol.markdown], ["doc", ""]);

  // Older / broken files: missing or non-string fields are repaired in place.
  const broken: any = { id: "doc_bad", type: "doc", color: "white", title: 5, markdown: null };
  const brokenDoc: BoardDoc = {
    version: 1,
    id: "b_bad",
    title: "坏数据",
    color: "sky",
    root: { id: "r_bad", title: "坏数据", columns: [], freeCards: [{ x: 0, y: 0, width: NOTE_WIDTH, card: broken }], connectors: [] },
    views: {},
    createdAt: 1,
    updatedAt: 1,
  };
  normalizeBoardDoc(brokenDoc);
  const repaired = brokenDoc.root.freeCards[0].card as DocCard;
  eq([repaired.type, repaired.title, repaired.markdown], ["doc", "", ""]);
});

test("doc editing session: live updateDoc calls collapse into one undo step and autosave the content", async () => {
  await resetWithBoard("长笔记编辑");
  await state().addFreeCardAt("doc", 300, 220);
  const id = board().freeCards[0].card.id;
  const before = state().history.past.length;
  state().openDoc(id);
  eq(state().openDocId, id);

  state().beginEdit();
  state().updateDoc(id, { title: "学习笔记" });
  state().updateDoc(id, { markdown: "# 标题\n" });
  state().updateDoc(id, { markdown: "# 标题\n\n正文 $E = mc^2$\n" });
  state().updateDoc(id, { title: "学习笔记 · 相对论" });
  state().endEdit();

  const card = board().freeCards[0].card as DocCard;
  eq([card.title, card.markdown], ["学习笔记 · 相对论", "# 标题\n\n正文 $E = mc^2$\n"]);
  eq(state().history.past.length, before + 1, "a whole editing session is exactly one undo step");

  await state().flushSave();
  const saved = savedDocs.get("b_test")!;
  const savedCard = saved.root.freeCards[0].card as DocCard;
  eq([savedCard.title, savedCard.markdown], ["学习笔记 · 相对论", "# 标题\n\n正文 $E = mc^2$\n"]);

  state().undo();
  const undone = board().freeCards[0].card as DocCard;
  eq([undone.title, undone.markdown], ["", ""]);
  state().redo();
  eq((board().freeCards[0].card as DocCard).markdown, "# 标题\n\n正文 $E = mc^2$\n");

  // A second editing session becomes its own undo step.
  state().beginEdit();
  state().updateDoc(id, { markdown: "# 重写\n" });
  state().endEdit();
  eq(state().history.past.length, before + 2);
  state().undo();
  eq((board().freeCards[0].card as DocCard).markdown, "# 标题\n\n正文 $E = mc^2$\n");

  state().closeDoc();
  eq(state().openDocId, null);
  // Non-doc cards cannot be opened as pages.
  state().openDoc("missing-id");
  eq(state().openDocId, null);
});

test("markdown rendering: headings, lists, tables, code, links and raw HTML is escaped", () => {
  const html = renderMarkdown(
    "# 标题\n\n- 一\n- 二\n\n**粗体** 与 `code`\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst a = 1;\n```\n\n[链接](https://example.com)\n\n<script>alert(1)</script>",
  );
  assert(html.includes("<h1>标题</h1>"), "h1 rendered");
  assert(html.includes("<li>一</li>") && html.includes("<li>二</li>"), "list items rendered");
  assert(html.includes("<strong>粗体</strong>"), "bold rendered");
  assert(html.includes("<table>") && html.includes("<th>A</th>") && html.includes("<td>1</td>"), "table rendered");
  assert(html.includes('<pre><code class="language-js">'), "fenced code rendered");
  assert(html.includes('href="https://example.com"') && html.includes('target="_blank"') && html.includes('rel="noopener noreferrer"'), "links open in a new window safely");
  assert(!html.includes("<script>alert(1)</script>"), "raw HTML must not pass through");
  assert(html.includes("&lt;script&gt;"), "raw HTML is shown as text");
});

test("markdown math: inline/display formulas render with KaTeX; prices and code are left alone", () => {
  const html = renderMarkdown(
    "质能方程 $E = mc^2$，以及 \\(a^2 + b^2 = c^2\\)。\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n\n\\[\\sum_{i=1}^n i\\]",
  );
  assert(html.includes('class="katex"'), "inline formula rendered by KaTeX");
  assert(html.includes("katex-display"), "display formula rendered in display mode");
  assert(html.includes("katex-mathml"), "MathML copy included for accessibility");
  assert(!html.includes("doc-math-error"), "valid formulas must not fall into the error state");
  const displays = (html.match(/katex-display/g) ?? []).length;
  assert(displays >= 2, "$$...$$ and \\[...\\] both render as display formulas");

  const price = renderMarkdown("价格 $5 和 $10，不是公式。");
  assert(!price.includes("katex"), "currency amounts are not treated as math");
  assert(price.includes("$5 和 $10"), "currency text stays intact");

  const code = renderMarkdown("`$x^2$`\n\n```\n$$x^2$$\n```");
  assert(!code.includes("katex"), "math inside code spans / code blocks is not rendered");
  assert(code.includes("$x^2$"), "code keeps the raw math source");
});

test("markdown images: asset references resolve to workspace data URLs, missing ones get a placeholder", () => {
  const md = "![示意图](asset:img_abc.png)\n\n![直接写文件名](img_def.jpg)\n\n![远程](https://example.com/a.png)";
  eq(extractDocAssets(md), ["img_abc.png", "img_def.jpg"]);
  eq(assetMarkdown("img_new.png", "新[图]"), "![新图](asset:img_new.png)");

  const html = renderMarkdown(md, { "img_abc.png": "data:image/png;base64,AAA", "img_def.jpg": null });
  assert(html.includes('src="data:image/png;base64,AAA"'), "stored workspace image is inlined as a data URL");
  assert(html.includes('data-asset="img_abc.png"'), "asset name is kept on the image element");
  assert(html.includes('data-asset="img_def.jpg"') && html.includes("data:image/svg+xml"), "missing asset gets a readable placeholder instead of a broken image");
  assert(html.includes('src="https://example.com/a.png"'), "ordinary external image URLs are left untouched");

  const loading = renderMarkdown("![x](asset:img_wait.png)", {});
  assert(loading.includes("data:image/svg+xml") && loading.includes('data-asset="img_wait.png"'), "unloaded asset shows the loading placeholder");
});

test("doc excerpts strip Markdown syntax for the card preview", () => {
  const excerpt = docExcerpt(
    "# 标题\n\n这是 **粗体** 和 [链接](https://x.y) 以及 $E=mc^2$\n\n![示意图](asset:img_a.png)\n\n- 列表项\n\n| A | B |\n| --- | --- |\n| 1 | 2 |",
  );
  assert(excerpt.includes("标题") && excerpt.includes("粗体") && excerpt.includes("链接") && excerpt.includes("列表项"), "plain text words survive");
  assert(!excerpt.includes("](") && !excerpt.includes("**") && !excerpt.includes("$") && !excerpt.includes("#"), "markdown syntax is stripped");
  assert(excerpt.includes("示意图") && excerpt.includes("E=mc^2"), "image alt text and formula text stay readable");
  const long = docExcerpt("a".repeat(300), 20);
  eq([long.length, long.endsWith("…")], [21, true]);
  eq(docExcerpt("   \n\n  "), "");
});

test("column snapping: dragged columns sit flush beside neighbours with a small gap and share a top line", () => {
  const base = { id: "a", x: 100, y: 100, width: 300 };
  const other = { id: "b", x: 500, y: 140, width: 320 };
  const gap = 12;

  // Near the right side of `base`: pulled to base.right + gap and top-aligned with base.
  let r = snapColumnPosition({ id: "moving", x: 428, y: 122, width: 300 }, [base]);
  eq([r.x, r.y, r.snappedX, r.snappedY], [base.x + base.width + gap, base.y, true, true]);
  eq(r.x - (base.x + base.width), gap, "small consistent gap between side-by-side columns");

  // Near the left side of `other`: pulled to other.left - gap - width and top-aligned with other.
  r = snapColumnPosition({ id: "moving", x: 165, y: 135, width: 300 }, [other]);
  eq([r.x, r.y, r.snappedX, r.snappedY], [other.x - gap - 300, other.y, true, true]);

  // Far enough away: nothing is forced, the column stays exactly where it was dropped.
  r = snapColumnPosition({ id: "moving", x: 475, y: 220, width: 300 }, [base]);
  eq([r.x, r.y, r.snappedX, r.snappedY], [475, 220, false, false]);

  // Badly overlapping the neighbour's right edge (25px inside): still snaps out to a clean gap.
  r = snapColumnPosition({ id: "moving", x: 385, y: 112, width: 300 }, [base]);
  eq([r.x, r.y], [base.x + base.width + gap, 100]);

  // Near horizontally but not adjacent: only the top edge snaps to the same line.
  r = snapColumnPosition({ id: "moving", x: 95, y: 118, width: 300 }, [base]);
  eq([r.x, r.y, r.snappedX, r.snappedY], [95, 100, false, true]);

  // Far away horizontally: the top is not aligned with unrelated columns.
  r = snapColumnPosition({ id: "moving", x: 900, y: 110, width: 300 }, [base]);
  eq([r.x, r.y, r.snappedX, r.snappedY], [900, 110, false, false]);

  // A third column dragged near a tidy pair joins the row at the same top and the same gap.
  const second = { id: "b", x: base.x + base.width + gap, y: 100, width: 320 };
  r = snapColumnPosition({ id: "moving", x: second.x + 320 + gap + 12, y: 118, width: 300 }, [base, second]);
  eq([r.x, r.y, r.snappedX, r.snappedY], [second.x + 320 + gap, 100, true, true]);
  eq(r.x - (second.x + second.width), gap);
});

test("dropping a new column near an existing one snaps it beside the neighbour; far drops stay put", async () => {
  await resetWithBoard("分组吸附");
  state().addColumnAt(100, 120); // x = 72, y = 100, width = 308
  const first = board().columns[0];
  eq([first.x, first.y, first.width], [72, 100, COLUMN_WIDTH]);

  state().addColumnAt(first.x + first.width + 12 + 28 + 10, first.y + 20 + 5);
  const second = board().columns[1];
  eq([second.x, second.y], [first.x + first.width + 12, first.y]);
  eq(second.x - (first.x + first.width), 12);

  state().addColumnAt(900, 600);
  const third = board().columns[2];
  eq([third.x, third.y], [872, 580]);
});

test("folder magnetic snapping aligns side-by-side (并排) and stacked (并列) folders with guides", () => {
  const base = { id: "f1", x: 100, y: 120, width: FOLDER_SIZE, height: 132, isFolder: true };

  // Side-by-side (并排): dragged close to right side + similar Y -> snaps to uniform horizontal gap and aligned Y
  const rowSnap = snapFreeCardPosition(
    { id: "f2", x: base.x + FOLDER_SIZE + FOLDER_GAP_X + 9, y: base.y + 8, width: FOLDER_SIZE, height: 132, isFolder: true },
    [base],
  );
  eq([rowSnap.x, rowSnap.y, rowSnap.snappedX, rowSnap.snappedY], [base.x + FOLDER_SIZE + FOLDER_GAP_X, base.y, true, true]);
  assert(rowSnap.guides.some((g) => g.axis === "y"), "expected horizontal alignment guide");

  // Stacked vertically (并列): dragged below base with slight X offset -> snaps X center and uniform vertical gap
  const colSnap = snapFreeCardPosition(
    { id: "f3", x: base.x - 7, y: base.y + base.height + FOLDER_GAP_Y + 10, width: FOLDER_SIZE, height: 132, isFolder: true },
    [base],
  );
  eq([colSnap.x, colSnap.y, colSnap.snappedX, colSnap.snappedY], [base.x, base.y + base.height + FOLDER_GAP_Y, true, true]);
  assert(colSnap.guides.some((g) => g.axis === "x"), "expected vertical alignment guide");
});

test("arrangeLayoutBoxes supports row, column, grid, distribute and alignment", () => {
  const boxes = [
    { id: "a", x: 420, y: 180, width: 152, height: 132, isFolder: true },
    { id: "b", x: 100, y: 140, width: 152, height: 132, isFolder: true },
    { id: "c", x: 250, y: 210, width: 152, height: 132, isFolder: true },
  ];

  const row = arrangeLayoutBoxes(boxes, "row");
  eq(row.map((p) => p.id), ["b", "c", "a"]);
  eq(row.map((p) => p.y), [140, 140, 140]);
  eq(row[1].x - (row[0].x + 152), FOLDER_GAP_X);
  eq(row[2].x - (row[1].x + 152), FOLDER_GAP_X);

  const col = arrangeLayoutBoxes(boxes, "column");
  eq(col.map((p) => p.id), ["b", "a", "c"]);
  eq(col.map((p) => p.x), [100, 100, 100]);
  eq(col[1].y - (col[0].y + 132), FOLDER_GAP_Y);

  const distH = arrangeLayoutBoxes(boxes, "distribute-h");
  eq([distH[0].x, distH[1].x, distH[2].x], [100, 260, 420]);

  const gridBoxes = [
    ...boxes,
    { id: "d", x: 600, y: 300, width: 152, height: 132, isFolder: true },
  ];
  const grid = arrangeLayoutBoxes(gridBoxes, "grid");
  eq(grid.length, 4);
  eq(grid[0].y, grid[1].y);
  eq(grid[2].y, grid[3].y);
  eq(grid[0].x, grid[2].x);
  eq(grid[1].x, grid[3].x);
});

test("multi-selection supports toggle, group move (1 undo step), and batch delete", async () => {
  await resetWithBoard("多选编排");
  await state().addFreeCardAt("folder", 120, 120);
  await state().addFreeCardAt("folder", 320, 180);
  await state().addFreeCardAt("folder", 520, 240);
  const [f1, f2, f3] = board().freeCards;

  state().select({ kind: "card", id: f1.card.id });
  state().toggleSelectFreeCard(f2.card.id);
  state().toggleSelectFreeCard(f3.card.id);
  eq(state().selectedCardIds.length, 3);

  const pastBefore = state().history.past.length;
  state().moveFreeCards([
    { id: f1.card.id, x: 100, y: 100 },
    { id: f2.card.id, x: 276, y: 100 },
    { id: f3.card.id, x: 452, y: 100 },
  ]);
  eq(state().history.past.length, pastBefore + 1);
  eq(board().freeCards.map((f) => [f.x, f.y]), [[100, 100], [276, 100], [452, 100]]);

  state().undo();
  eq(board().freeCards[1].y, f2.y);

  state().setSelectedFreeCards([f1.card.id, f2.card.id]);
  state().deleteSelection();
  eq(board().freeCards.length, 1);
  eq(board().freeCards[0].card.id, f3.card.id);
  state().undo();
  eq(board().freeCards.length, 3);
});

test("extractDocHeadings parses H1-H4 outline and ignores hashes inside code blocks", () => {
  const md = [
    "# 第一章 总览",
    "正文内容",
    "```python",
    "# 这只是代码注释",
    "## 不是标题",
    "```",
    "## 1.1 **重点**设计",
    "### 细节说明",
  ].join("\n");
  const headings = extractDocHeadings(md);
  eq(
    headings.map((h) => [h.level, h.text, h.index]),
    [
      [1, "第一章 总览", 0],
      [2, "1.1 重点设计", 1],
      [3, "细节说明", 2],
    ],
  );
  eq(estimateReadMinutes(0), 0);
  eq(estimateReadMinutes(120), 1);
  eq(estimateReadMinutes(1140), 3);
});

test("language changes update labels and creation defaults without rewriting saved content", async () => {
  await resetWithBoard("个人项目");
  eq(state().language, "en");
  eq(createCalendar().title, "Work calendar");
  const icons = await import("../src/components/FolderIcon");
  await state().addFreeCardAt("folder", 20, 30);
  const original = structuredClone(board());
  try {
    await state().setLanguage("zh-CN");
    eq(createCalendar().title, "工作日历");
    eq(icons.folderIconLabel("lightbulb"), "点子");
    eq(createColumn().title, "新分组");
    eq(board(), original);
  } finally {
    await state().setLanguage("en");
  }
  eq(icons.folderIconLabel("lightbulb"), "Idea");
  eq(board(), original);
});

test("calendar: Monday-first grid, local dates, leap day and crossing year boundaries", () => {
  const days = monthGrid(new Date(2024, 1, 15));
  eq(days.length, 42);
  eq(dayKey(days[0]), "2024-01-29");
  eq(dayKey(days[31]), "2024-02-29");
  eq(dayKey(days[41]), "2024-03-10");
  eq(dayKey(shiftDay(new Date(2025, 0, 1), -1)), "2024-12-31");
  eq(dayKey(shiftDay(new Date(2025, 11, 31), 1)), "2026-01-01");
});

test("calendar: loading and editing another day preserves existing Markdown including checkboxes", async () => {
  await resetWithBoard();
  const old = "## 日程\n\n- [ ] **设计**\n- [x] 开会\n\n第一行\n第二行";
  const cal = createCalendar();
  cal.plans["2026-12-29"] = old;
  state().applyChange((root) => { root.freeCards.push(createFreeCard(cal, 20, 20)); });
  state().beginEdit();
  state().updateDayPlan(cal.id, "2026-12-30", "* [x] 确认计划\n");
  state().endEdit();
  await state().flushSave();
  const saved = normalizeBoardDoc(structuredClone(savedDocs.get("b_test")!));
  const loaded = saved.root.freeCards[0].card;
  assert(loaded.type === "calendar");
  eq(loaded.plans, { "2026-12-29": old, "2026-12-30": "* [x] 确认计划\n" });
});

test("calendar: independent day edits, undo, deletion, duplication and autosave", async () => {
  await resetWithBoard();
  await state().addFreeCardAt("calendar", 180, 220);
  const id = board().freeCards[0].card.id;
  const current = () => {
    const card = findCardInBoard(board(), id);
    if (card?.type !== "calendar") throw new Error("missing calendar");
    return card;
  };
  state().beginEdit();
  state().updateDayPlan(id, "2026-12-31", "会");
  state().updateDayPlan(id, "2026-12-31", "会议");
  state().endEdit();
  state().beginEdit();
  state().updateDayPlan(id, "2027-01-01", "休息");
  state().endEdit();
  state().undo();
  eq(current().plans, { "2026-12-31": "会议" });
  state().undo();
  eq(current().plans, {});
  state().redo();
  state().redo();
  const copy = cloneCardWithNewIds(current());
  assert(copy.id !== id && copy.type === "calendar" && copy.plans !== current().plans);
  state().updateDayPlan(id, "2026-12-31", "");
  state().endEdit();
  eq(current().plans, { "2027-01-01": "休息" });
  eq(copy.plans["2026-12-31"], "会议");
  await state().flushSave();
  eq(savedDocs.get("b_test")?.root.freeCards[0].card, current());
});

test("calendar: plans survive storage inside a column on a nested board", () => {
  const dir = tempWorkspace("calendar");
  try {
    const storage = createStorage(dir);
    const root = createBoardNode("工作");
    const folder = createFolder("子项目");
    const calendar = createCalendar();
    calendar.plans["2028-02-29"] = "## 计划\n- [ ] 写周报";
    folder.board.columns.push(createColumn("日程", [calendar]));
    root.freeCards.push(createFreeCard(folder, 10, 20));
    const { doc } = storage.createBoard({ title: root.title, root });
    const loaded = normalizeBoardDoc(storage.loadBoard(doc.id));
    const sub = loaded.root.freeCards[0].card;
    assert(sub.type === "folder");
    eq(sub.board.columns[0].cards[0], calendar);
  } finally {
    fsNode.rmSync(dir, { recursive: true, force: true });
  }
});

test("storage: doc cards are stored as real .md files with relative asset links, rename, external edits, and trash", () => {
  const dir = tempWorkspace("doc-md");
  const st = createStorage(dir);

  const topDoc = createDoc("架构笔记", "# 架构\n\n![图](asset:img_top123.png)\n");
  const innerDoc = createDoc("子章节", "## 细节\n\n![子图](asset:img_sub456.png)\n");
  const innerBoard = createBoardNode("设计文档");
  innerBoard.freeCards.push(createFreeCard(innerDoc, 20, 30));
  const folder = createFolder("设计文档", innerBoard);

  const root = createBoardNode("主画板");
  root.freeCards.push(createFreeCard(topDoc, 10, 20));
  root.freeCards.push(createFreeCard(folder, 300, 20));

  const created = st.createBoard({ title: "主画板", color: "sky", root });

  // 1) Real .md files exist at both top level and nested folder level, with standard relative asset paths.
  const topMdPath = pathNode.join(dir, "主画板", "架构笔记.md");
  const subMdPath = pathNode.join(dir, "主画板", "设计文档", "子章节.md");
  assert(fsNode.existsSync(topMdPath), "top-level doc should be a real .md file");
  assert(fsNode.existsSync(subMdPath), "nested folder doc should be a real .md file");
  eq(fsNode.readFileSync(topMdPath, "utf8"), "# 架构\n\n![图](../assets/img_top123.png)\n");
  eq(fsNode.readFileSync(subMdPath, "utf8"), "## 细节\n\n![子图](../../assets/img_sub456.png)\n");

  // board.json references `file` and does not duplicate `markdown`.
  const diskTopJson = readJsonFile(pathNode.join(dir, "主画板", "board.json"));
  const diskTopCard = diskTopJson.root.freeCards[0].card;
  eq(diskTopCard.file, "架构笔记.md");
  eq(diskTopCard.markdown, undefined);

  // 2) Loading hydrates markdown and converts relative asset paths back to portable `asset:` refs.
  const loaded = st.loadBoard(created.doc.id);
  const loadedTop = loaded.root.freeCards[0].card as DocCard;
  const loadedInner = (loaded.root.freeCards[1].card as FolderCard).board.freeCards[0].card as DocCard;
  eq(loadedTop.markdown, "# 架构\n\n![图](asset:img_top123.png)\n");
  eq(loadedInner.markdown, "## 细节\n\n![子图](asset:img_sub456.png)\n");

  // 3) External edit directly on the .md file (e.g. Obsidian/VS Code) is read back on loadBoard.
  fsNode.writeFileSync(topMdPath, "# 外部修改后的标题\n\n新增内容", "utf8");
  const reloaded = st.loadBoard(created.doc.id);
  eq((reloaded.root.freeCards[0].card as DocCard).markdown, "# 外部修改后的标题\n\n新增内容");

  // 4) Renaming a doc card renames its .md file on disk.
  (reloaded.root.freeCards[0].card as DocCard).title = "新架构笔记";
  st.saveBoard({ id: created.doc.id, doc: reloaded });
  assert(!fsNode.existsSync(topMdPath), "old .md filename should be renamed away");
  assert(fsNode.existsSync(pathNode.join(dir, "主画板", "新架构笔记.md")), "new .md filename should exist");

  // 5) Unrelated user .md file dropped into the board folder stays untouched when deleting a Mila doc card.
  const manualMd = pathNode.join(dir, "主画板", "外部手工笔记.md");
  fsNode.writeFileSync(manualMd, "manual", "utf8");
  reloaded.root.freeCards = reloaded.root.freeCards.filter((f) => f.card.id !== topDoc.id);
  st.saveBoard({ id: created.doc.id, doc: reloaded });
  assert(!fsNode.existsSync(pathNode.join(dir, "主画板", "新架构笔记.md")), "deleted doc .md should be moved to trash");
  assert(fsNode.existsSync(manualMd), "untracked manual .md file should never be removed");
  const trashFiles = fsNode.readdirSync(pathNode.join(dir, "trash"));
  assert(trashFiles.some((f) => f.startsWith("removed-note-") && f.endsWith(".md")), "deleted doc .md should exist in trash");
});

test("storage: legacy inline doc.markdown migrates automatically to real .md file on load and blocks path escape", () => {
  const dir = tempWorkspace("doc-migrate");
  const st = createStorage(dir);
  const created = st.createBoard({ title: "旧画板", color: "sky", root: createBoardNode("旧画板") });
  const boardJsonPath = pathNode.join(dir, "旧画板", "board.json");

  // Write a secret file outside the board dir and a legacy inline doc + malicious file path in board.json.
  fsNode.writeFileSync(pathNode.join(dir, "secret.md"), "TOP_SECRET", "utf8");
  const raw = readJsonFile(boardJsonPath);
  raw.root.freeCards = [
    createFreeCard(createDoc("旧笔记", "旧内容正文"), 0, 0),
    { x: 100, y: 0, width: 288, card: { id: "doc_escape", type: "doc", color: "white", title: "越界测试", file: "../secret.md" } },
  ];
  fsNode.writeFileSync(boardJsonPath, JSON.stringify(raw, null, 2), "utf8");

  const loaded = st.loadBoard(created.doc.id);
  eq((loaded.root.freeCards[0].card as DocCard).markdown, "旧内容正文");
  eq((loaded.root.freeCards[1].card as DocCard).markdown, "");
  assert(fsNode.existsSync(pathNode.join(dir, "旧画板", "旧笔记.md")), "legacy inline doc should materialize into real .md file");
  eq(fsNode.readFileSync(pathNode.join(dir, "旧画板", "旧笔记.md"), "utf8"), "旧内容正文");
});

test("clipboard snapshots preserve selected groups, internal lines and detached endpoints across repeated pastes", async () => {
  await resetWithBoard("复制粘贴");
  await state().addFreeCardAt("todo", 100, 200);
  state().addColumnAt(500, 100);
  const col = board().columns[0].id;
  await state().addCardToColumn(col, "note");
  const note = board().columns[0].cards[0].id;
  const item = board().freeCards[0].card.id;
  state().addConnector(item, "right", note, "left");
  state().addFreeConnector(200, 350);
  const line = board().connectors![1];
  state().setMultiSelection([item], [col], [line.id]);
  const snapshot = state().captureSelection()!;
  state().deleteSelection();
  state().pasteSelection(snapshot, 28, 28);
  state().pasteSelection(snapshot, 56, 56);
  const b = board();
  eq(b.freeCards.length, 2);
  eq(b.columns.length, 2);
  eq(b.connectors!.length, 4);
  eq(b.connectors![2].from, b.freeCards[1].card.id);
  eq(b.connectors![2].to, b.columns[1].cards[0].id);
  eq(b.connectors![3].fromPoint!.x, line.fromPoint!.x + 56);
  eq(b.connectors![1].fromPoint!.x, line.fromPoint!.x + 28);
  assert(b.freeCards[0].card.id !== b.freeCards[1].card.id, "independent copies");
  state().undo();
  eq(board().columns.length, 1);
  eq(board().connectors!.length, 2);
  state().setMultiSelection([], [], [board().connectors![0].id]);
  const detached = state().captureSelection(id => ({ x: id === board().freeCards[0].card.id ? 12 : 48, y: 25 }))!;
  state().pasteSelection(detached, 10, 15);
  eq(board().connectors![2].fromPoint, { x: 22, y: 40 });
  eq(board().connectors![2].toPoint, { x: 58, y: 40 });
});

test("batch operations: box-selected cards and columns support batch recolor, duplicate (with connectors), move and delete", async () => {
  await resetWithBoard("批量操作");
  await state().addFreeCardAt("note", 120, 120);
  await state().addFreeCardAt("folder", 340, 120);
  state().addColumnAt(560, 120);
  const [n1, f1] = board().freeCards;
  const col1 = board().columns[0];
  state().addConnector(n1.card.id, "right", f1.card.id, "left");

  // Multi-select both free cards and the column.
  state().setMultiSelection([n1.card.id, f1.card.id], [col1.id]);
  eq(state().selectedCardIds.length, 2);
  eq(state().selectedColumnIds.length, 1);

  // Batch recolor updates cards + column tone in 1 undo step.
  state().batchSetColor("sage");
  eq(board().freeCards[0].card.color, "sage");
  eq(board().freeCards[1].card.color, "sage");
  eq(board().columns[0].tone, "sage");

  // Batch duplicate clones cards, column, and remaps internal connector between duplicated cards.
  state().batchDuplicate();
  eq(board().freeCards.length, 4);
  eq(board().columns.length, 2);
  eq((board().connectors ?? []).length, 2);
  eq(state().selectedCardIds.length, 2);
  eq(state().selectedColumnIds.length, 1);

  // Batch delete removes the newly duplicated selection (2 cards + 1 column + its internal connector) in 1 step.
  state().deleteSelection();
  eq(board().freeCards.length, 2);
  eq(board().columns.length, 1);
  eq((board().connectors ?? []).length, 1);
});

test("columns support connectors to cards and other columns (add, retarget, duplicate, delete + undo)", async () => {
  await resetWithBoard("分组连线");
  state().addColumnAt(60, 80);
  state().addColumnAt(440, 80);
  await state().addFreeCardAt("note", 820, 120);
  const colA = board().columns[0].id;
  const colB = board().columns[1].id;
  const noteId = board().freeCards[0].card.id;

  // Column -> Column and Column -> Card connections succeed.
  eq(state().addConnector(colA, "right", colB, "left"), "added");
  eq(state().addConnector(colB, "right", noteId, "left"), "added");
  eq(state().addConnector(colA, "right", colA, "left"), "invalid");
  eq((board().connectors ?? []).length, 2);

  // Retargeting an endpoint onto another column works.
  const connId = (board().connectors ?? [])[1].id;
  eq(state().moveConnectorEndpoint(connId, "from", colA, "bottom"), "updated");
  eq((board().connectors ?? [])[1].from, colA);

  // Batch duplicating both columns also clones & remaps the connector between them.
  state().setMultiSelection([], [colA, colB]);
  state().batchDuplicate();
  eq(board().columns.length, 4);
  eq((board().connectors ?? []).length, 3);
  state().undo();
  eq(board().columns.length, 2);
  eq((board().connectors ?? []).length, 2);

  // Deleting a column removes all connectors attached directly to it; undo restores them.
  state().select({ kind: "column", id: colA });
  state().deleteSelection();
  eq(board().columns.length, 1);
  eq((board().connectors ?? []).length, 0);
  state().undo();
  eq(board().columns.length, 2);
  eq((board().connectors ?? []).length, 2);
});

test("mixed objects snap at edges, centers and selection bounds unless Alt is held", () => {
  const column = { id: "col:a", x: 10, y: 20, width: 300, height: 200 };
  const note = { id: "note", x: 208, y: 166, width: 100, height: 50 };
  const snapped = snapDrag(note, [column], 1, false);
  eq([snapped.x, snapped.y, snapped.guides.length], [210, 170, 2]);
  const inverse = snapDrag(column, [note], 1, false);
  eq([inverse.x, inverse.y], [8, 16]);
  const free = snapDrag(column, [note], 1, true);
  eq([free.x, free.y, free.guides.length], [10, 20, 0]);
  const folder = { id: "folder", x: 113, y: 79, width: 92, height: 132, isFolder: true };
  const centered = snapDrag(folder, [column], 1, false);
  eq([centered.x, centered.y], [114, 74]);
  const bounds = selectionBounds([folder, note]);
  eq([bounds.x, bounds.y, bounds.width, bounds.height], [113, 79, 195, 137]);
  const aligned = arrangeLayoutBoxes([folder, note], "align-center-y");
  eq(aligned[0].y + 46, aligned[1].y + 25);
  const again = arrangeLayoutBoxes([{ ...folder, ...aligned[0] }, { ...note, ...aligned[1] }], "align-center-y");
  eq(again, aligned);
});

test("diagonal and straight arrows to the same side have separate tips", async () => {
  const { anchorOnRect, spreadEndpoints } = await import("../src/components/Connectors");
  const tile = { left: 300, top: 300, width: 100, height: 100 };
  const links = [0, 300, 600].map((top, i) => ({
    connector: { id: "line" + i, from: "tile" + i, to: "center" },
    a: anchorOnRect({ ...tile, left: 0, top }, i === 1 ? "right" : i === 0 ? "bottom" : "top"),
    b: anchorOnRect(tile, "left"),
    width: 1.4,
  }));
  spreadEndpoints(links);
  eq(links[1].b.point.y, 350);
  assert(links[0].b.point.y < 340 && links[2].b.point.y > 360, "tips must clear the straight line");
  assert(links[0].b.normal.y < 0 && links[2].b.normal.y > 0, "curves enter at opposite angles");
});

test("manually resized folders keep dimensions through duplication and grouping", async () => {
  await resetWithBoard();
  state().addColumnAtEnd();
  await state().addAtCenter("folder");
  const id = board().freeCards[0].card.id;
  const columnId = board().columns[0].id;
  state().applyChange((b) => {
    b.freeCards[0].width = 241;
    b.freeCards[0].card.height = 163;
    b.columns[0].height = 440;
  });
  state().duplicateCard(id);
  eq(board().freeCards[1].width, 241);
  eq(board().freeCards[1].card.height, 163);
  state().moveCardTo(id, { kind: "column", columnId, index: 0 });
  eq(board().columns[0].cards[0].columnWidth, 241);
  state().moveCardTo(id, { kind: "free", x: 40, y: 50 });
  const free = board().freeCards.find((item) => item.card.id === id)!;
  eq([free.width, free.card.height, board().columns[0].height], [241, 163, 440]);
});

test("near-coincident targets on uneven rows keep the arch within view", async () => {
  const { anchorOnRect, routeConnections } = await import("../src/components/Connectors");
  const anchor = (left: number, top: number) => anchorOnRect({ left, top, width: 176, height: 90 }, "top");
  const curves = routeConnections([0, 1].map((i) => ({
    connector: { id: "arc" + i, from: "source", to: "target" + i },
    a: anchor(0, 150), b: anchor(400 + i * 0.1, 150 + i * 44), width: 1.4,
  })), 0.575);
  for (const curve of curves) {
    const coords = curve.d.match(/-?[\d.]+/g)!.map(Number);
    assert(coords.every((value, index) => index % 2 === 0 || value > 0), "arch should not shoot off screen");
  }
});

test("actual nested paths stay separated on every edge at the same screen coordinate", async () => {
  const { anchorOnRect, routeConnections } = await import("../src/components/Connectors");
  for (const side of ["top", "bottom", "left", "right"] as const) {
    for (const zoom of [0.22, 0.575, 1, 2.5]) for (const sign of [1, -1]) {
      const horizontal = side === "top" || side === "bottom";
      const anchor = (along: number, depth: number) => anchorOnRect({
        left: zoom * (horizontal ? along : depth), top: zoom * (horizontal ? depth : along),
        width: 288 * zoom, height: 132 * zoom,
      }, side);
      const links = [2, 1, 3].map((i) => {
        const a = anchor(0, 0), b = anchor(i * sign * 350, i === 2 ? 12 : 0);
        const reverse = i === 2;
        return {
          connector: { id: String(i), from: reverse ? "other" + i : "shared", to: reverse ? "shared" : "other" + i },
          a: reverse ? b : a, b: reverse ? a : b, width: 1.4,
        };
      });
      const arcs = routeConnections(links, zoom).sort((a, b) => Number(a.id) - Number(b.id)).map((g) => {
        const p = g.d.match(/-?[\d.]+/g)!.map(Number);
        const along = horizontal ? 0 : 1;
        const point = (t: number, axis: number) => (1-t)**3 * p[axis] + 3*t*(1-t)**2 * p[2+axis]
          + 3*t*t*(1-t) * p[4+axis] + t**3 * p[6+axis];
        return { x: (t: number) => point(t, along),
          h: (t: number) => point(t, 1-along) * (side === "top" || side === "left" ? -1 : 1) };
      });
      for (let i = 1; i < arcs.length; i++) {
        const inner = arcs[i-1], outer = arcs[i];
        const increasing = outer.x(1) > outer.x(0);
        for (let j = 0; j <= 160; j++) {
          const t = j / 160, x = inner.x(t);
          let l = 0, r = 1;
          for (let k = 0; k < 25; k++) {
            const mid = (l + r) / 2;
            if ((outer.x(mid) < x) === increasing) l = mid;
            else r = mid;
          }
          assert(outer.h(l) > inner.h(t) + 2, `crossing on ${side} at zoom ${zoom}, t=${t}`);
        }
      }
    }
  }
});

test("same-side nested arch connectors strictly wrap shorter inner arches without crossing", async () => {
  const { connectorHandleLength } = await import("../src/components/Connectors");
  const up = { x: 0, y: -1 };
  const p0 = { x: 0, y: 0 };
  const innerSpan = 660;
  const outerSpan = 920;
  const kInner = connectorHandleLength(p0, up, { x: innerSpan, y: 0 }, up, 0, 1);
  const kOuter = connectorHandleLength(p0, up, { x: outerSpan, y: 0 }, up, 0, 1);

  // Even without extra sibling lift, outer arch slope k/span must exceed inner arch slope,
  // ensuring y_outer(x) is strictly above (more negative than) y_inner(x) for every x in (0, innerSpan).
  assert(kOuter / outerSpan > kInner / innerSpan, "outer arch must have steeper initial lift than inner arch");
  for (let x = 20; x < innerSpan; x += 20) {
    const tIn = x / innerSpan;
    const tOut = x / outerSpan;
    const hIn = 3 * kInner * tIn * (1 - tIn);
    const hOut = 3 * kOuter * tOut * (1 - tOut);
    assert(hOut > hIn, `expected outer arch (${hOut.toFixed(1)}) strictly above inner arch (${hIn.toFixed(1)}) at x=${x}`);
  }
});

test("PDF cards: creation, normalization, cloning, column move, and tile geometry", async () => {
  const pdf = createPdf("pdf_abc123.pdf", "", "Attention Is All You Need.pdf");
  eq(pdf.type, "pdf", "pdf type");
  eq(pdf.title, "Attention Is All You Need", "strip .pdf extension");
  eq(pdf.annotations.length, 0, "empty annotations");
  eq(pdfTitleFromName("  Paper.PDF  "), "Paper", "case-insensitive .pdf strip");

  const free = createFreeCard(pdf, 120, 80);
  eq(free.width, FOLDER_SIZE, "free PDF uses board tile width");

  await resetWithBoard("Research");
  const col = createColumn("Papers", []);
  state().applyChange((cur) => {
    cur.columns.push(col);
    cur.freeCards.push(free);
  });

  // Move PDF into column and back out onto the free canvas
  state().moveCardTo(pdf.id, { kind: "column", columnId: col.id, index: 0 });
  let board = currentBoard(state().doc!.root, state().pathIds);
  eq(board.freeCards.length, 0, "moved off free canvas");
  eq(board.columns[0].cards.length, 1, "placed inside column");
  eq(board.columns[0].cards[0].id, pdf.id, "pdf inside column");

  state().moveCardTo(pdf.id, { kind: "free", x: 300, y: 200 });
  board = currentBoard(state().doc!.root, state().pathIds);
  eq(board.columns[0].cards.length, 0, "removed from column");
  eq(board.freeCards.length, 1, "restored to free canvas");
  eq(board.freeCards[0].width, FOLDER_SIZE, "restored board tile width");

  // Annotations survive cloning with brand-new IDs and normalization repairs out-of-range rects
  const ann = state().addPdfAnnotation(pdf.id, {
    page: 3,
    kind: "text",
    color: "yellow",
    rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.04 }],
    quote: "Self-attention relates different positions",
    note: "Key mechanism",
  });
  assert(ann !== null, "annotation created");
  board = currentBoard(state().doc!.root, state().pathIds);
  const storedPdf = findCardInBoard(board, pdf.id) as PdfCard;
  const cloned = cloneCardWithNewIds(storedPdf) as PdfCard;
  assert(cloned.id !== storedPdf.id, "cloned pdf gets new id");
  eq(cloned.annotations.length, 1, "cloned annotations preserved");
  assert(cloned.annotations[0].id !== ann.id, "cloned annotation gets new id");
  eq(cloned.annotations[0].quote, ann.quote, "cloned quote preserved");

  const dirtyDoc = normalizeBoardDoc({
    version: 1,
    id: "b_norm_pdf",
    title: "Norm",
    color: "sky",
    root: {
      id: "r1",
      title: "Norm",
      columns: [],
      freeCards: [
        {
          x: 0,
          y: 0,
          width: 0,
          card: {
            id: "pdf_1",
            type: "pdf",
            color: "white",
            title: "Broken",
            asset: "pdf_1.pdf",
            annotations: [
              { id: "a1", page: -5, kind: "text", color: "invalid" as any, rects: [{ x: -1, y: 2, w: 0.5, h: 0.2 }], quote: "q", note: "n", createdAt: 1, updatedAt: 1 },
            ],
          } as PdfCard,
        },
      ],
    },
    createdAt: 1,
    updatedAt: 1,
  });
  const normFree = dirtyDoc.root.freeCards[0];
  eq(normFree.width, FOLDER_SIZE, "normalized width falls back to FOLDER_SIZE");
  const normPdf = normFree.card as PdfCard;
  eq(normPdf.annotations[0].page, 1, "negative page clamped to 1");
  eq(normPdf.annotations[0].color, "yellow", "invalid color falls back to yellow");
  eq(normPdf.annotations[0].rects[0].x, 0, "rect x clamped to 0");
  eq(normPdf.annotations[0].rects[0].y, 1, "rect y clamped to 1");
});

test("PDF++ citations: URL round-trip, Markdown formatting, and sibling doc split view", async () => {
  await resetWithBoard("Study");
  const pdf = createPdf("pdf_study.pdf", "Deep Learning", "dl.pdf");
  const docFree = createDoc("Reading Notes", "# Notes");
  const col = createColumn("Chapter Docs", [createDoc("Chapter 1", "")]);
  const docCol = col.cards[0] as DocCard;
  state().applyChange((cur) => {
    cur.freeCards.push(createFreeCard(pdf, 50, 50), createFreeCard(docFree, 260, 50));
    cur.columns.push(col);
  });

  const board = currentBoard(state().doc!.root, state().pathIds);
  const siblings = listSiblingDocs(board);
  eq(siblings.length, 2, "finds both free and column sibling docs");
  eq(siblings[0].card.id, docFree.id, "free sibling doc listed");
  eq(siblings[1].card.id, docCol.id, "column sibling doc listed");
  eq(siblings[1].columnTitle, "Chapter Docs", "column title preserved");
  eq(listSiblingPdfs(board).length, 1, "finds sibling pdf");

  // Annotation CRUD + citation formatting
  const ann = state().addPdfAnnotation(pdf.id, {
    page: 7,
    kind: "text",
    color: "green",
    rects: [{ x: 0.12, y: 0.34, w: 0.6, h: 0.03 }],
    quote: "Backpropagation computes gradients efficiently.",
    note: "Review chain rule",
  });
  assert(ann !== null, "annotation added");

  const url = buildPdfCitationUrl({ pdfId: pdf.id, page: 7, annotationId: ann.id, color: "green" });
  assert(url.startsWith("#pdf="), "citation uses safe hash URL");
  const parsed = parsePdfCitationUrl(url);
  assert(parsed !== null, "citation parses back");
  eq(parsed.pdfId, pdf.id, "parsed pdfId");
  eq(parsed.page, 7, "parsed page");
  eq(parsed.annotationId, ann.id, "parsed annotationId");
  eq(parsed.color, "green", "parsed color");

  const quoteMd = formatPdfCitationMarkdown(pdf, ann, "quote");
  assert(quoteMd.includes("> Backpropagation computes gradients efficiently."), "quote included");
  assert(quoteMd.includes(`[Deep Learning, p. 7](${url})`), "deep link included");
  assert(quoteMd.includes("Review chain rule"), "note included");

  const linkMd = formatPdfCitationMarkdown(pdf, ann, "link");
  eq(linkMd, `[Deep Learning, p. 7](${url})`, "link-only format");

  const updatedPdf = findCardInBoard(currentBoard(state().doc!.root, state().pathIds), pdf.id) as PdfCard;
  assert(formatAllPdfAnnotationsMarkdown(updatedPdf).includes(url), "export all includes citation");

  // Split view transitions: open PDF -> select sibling doc -> cite -> jump from standalone doc -> create new split doc
  state().openPdf(pdf.id);
  eq(state().openPdfId, pdf.id, "PDF opened");
  eq(state().openDocId, null, "standalone PDF initially");

  state().setSplitDoc(docCol.id);
  eq(state().openPdfId, pdf.id, "PDF remains open");
  eq(state().openDocId, docCol.id, "sibling doc opened in split pane");

  state().citeToDoc(docCol.id, quoteMd, false);
  assert(state().pendingDocInsert !== null, "pending citation insert queued");
  eq(state().pendingDocInsert!.docId, docCol.id, "targeted split doc");
  state().clearPendingDocInsert();

  // Close PDF -> standalone doc -> clicking a citation re-opens PDF in split view and sets jump target!
  state().closePdf();
  eq(state().openPdfId, null, "PDF closed");
  eq(state().openDocId, docCol.id, "doc stays open");

  const jumped = state().jumpToPdfCitation(pdf.id, 7, ann.id);
  assert(jumped, "jumpToPdfCitation succeeds");
  eq(state().openPdfId, pdf.id, "PDF re-opened in split view");
  eq(state().openDocId, docCol.id, "doc remains open in split view");
  eq(state().pdfJumpTarget?.page, 7, "jump target page set");
  eq(state().pdfJumpTarget?.annotationId, ann.id, "jump target annotationId set");

  // Create a brand new sibling doc directly from split view
  const newDocId = state().createSplitDoc("Summary Sheet");
  assert(newDocId !== null, "new split doc created");
  eq(state().openDocId, newDocId, "new doc automatically active in split pane");
  eq(listSiblingDocs(currentBoard(state().doc!.root, state().pathIds)).length, 3, "new doc added to same board");

  // Update & delete annotation + undo
  state().updatePdfAnnotation(pdf.id, ann.id, { note: "Updated note", color: "blue" });
  let curPdf = findCardInBoard(currentBoard(state().doc!.root, state().pathIds), pdf.id) as PdfCard;
  eq(curPdf.annotations[0].note, "Updated note", "annotation note updated");
  eq(curPdf.annotations[0].color, "blue", "annotation color updated");

  state().deletePdfAnnotation(pdf.id, ann.id);
  curPdf = findCardInBoard(currentBoard(state().doc!.root, state().pathIds), pdf.id) as PdfCard;
  eq(curPdf.annotations.length, 0, "annotation deleted");

  state().undo();
  curPdf = findCardInBoard(currentBoard(state().doc!.root, state().pathIds), pdf.id) as PdfCard;
  eq(curPdf.annotations.length, 1, "undo restored deleted annotation");

  // Deep tree lookup finds PDF inside nested folders
  const folder = createFolder("Subfolder");
  const nestedPdf = createPdf("pdf_nested.pdf", "Nested Paper");
  folder.board.freeCards.push(createFreeCard(nestedPdf, 0, 0));
  const treeRoot = createBoardNode("Top");
  treeRoot.freeCards.push(createFreeCard(folder, 0, 0));
  const hit = findPdfInTree(treeRoot, nestedPdf.id);
  assert(hit !== null, "findPdfInTree locates nested PDF");
  eq(hit.pathIds, [treeRoot.id, folder.board.id], "returns full board path");

  // Storage round-trip preserves PDF card + annotations on disk
  const wsDir = tempWorkspace("pdf-storage");
  try {
    const storage = createStorage(wsDir);
    const created = storage.createBoard({ title: "PDF Vault", root: currentBoard(state().doc!.root, state().pathIds) });
    const loaded = storage.loadBoard(created.doc.id);
    const loadedPdf = findCardInBoard(loaded.root, pdf.id) as PdfCard | null;
    assert(loadedPdf !== null && loadedPdf.type === "pdf", "PDF card persisted in board.json");
    eq(loadedPdf.asset, "pdf_study.pdf", "PDF asset filename persisted");
    eq(loadedPdf.annotations.length, 1, "PDF annotations persisted");
    eq(loadedPdf.annotations[0].note, "Updated note", "annotation note persisted");
  } finally {
    fsNode.rmSync(wsDir, { recursive: true, force: true });
  }

  // Toolbar PDF pick + cancel handling
  pickPdfResult = null;
  const beforeCount = currentBoard(state().doc!.root, state().pathIds).freeCards.length;
  await state().addFreeCardAt("pdf", 100, 100);
  eq(currentBoard(state().doc!.root, state().pathIds).freeCards.length, beforeCount, "cancelling PDF pick adds nothing");

  pickPdfResult = { asset: "pdf_picked.pdf", name: "Picked Guide.pdf", size: 1024 };
  await state().addFreeCardAt("pdf", 100, 100);
  const afterFree = currentBoard(state().doc!.root, state().pathIds).freeCards;
  eq(afterFree.length, beforeCount + 1, "picking PDF adds a card");
  const pickedCard = afterFree[afterFree.length - 1].card as PdfCard;
  eq(pickedCard.type, "pdf", "picked card is pdf");
  eq(pickedCard.title, "Picked Guide", "picked card title derived from filename");
  pickPdfResult = null;
});

/** Build a valid ZIP archive in memory (deflate method 8) for testing electron/epub.cjs. */
function buildTestZip(files: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const raw = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, "utf8");
    const comp = zlibNode.deflateRawSync(raw);
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    localChunks.push(lfh, nameBuf, comp);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt32LE(comp.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    centralChunks.push(cdh, nameBuf);

    offset += 30 + nameBuf.length + comp.length;
  }
  const cdSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

test("EPUB parser & unified File objects: ZIP extraction, sanitization, TOC, annotations and #file citations", async () => {
  const tinyPng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const epubBuf = buildTestZip([
    {
      name: "META-INF/container.xml",
      content: `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    },
    {
      name: "OEBPS/content.opf",
      content: `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Design of Everyday Things</dc:title><dc:creator>Don Norman</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/><item id="img1" href="images/fig1.png" media-type="image/png"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    },
    {
      name: "OEBPS/nav.xhtml",
      content: `<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Affordances</a></li><li><a href="ch2.xhtml#sec2">Signifiers</a></li></ol></nav></body></html>`,
    },
    {
      name: "OEBPS/ch1.xhtml",
      content: `<html><body><h1>Chapter 1</h1><script>alert(1)</script><p>Good design is visible. See <a href="ch2.xhtml#sec2">next</a>.</p><img src="images/fig1.png" alt="fig"/></body></html>`,
    },
    {
      name: "OEBPS/ch2.xhtml",
      content: `<html><body><h2 id="sec2">Signifiers</h2><p>Signifiers communicate where the action should take place.</p></body></html>`,
    },
    { name: "OEBPS/images/fig1.png", content: tinyPng },
  ]);

  const parsed = parseEpubBuffer(epubBuf);
  eq(parsed.title, "Design of Everyday Things", "EPUB title");
  eq(parsed.author, "Don Norman", "EPUB author");
  eq(parsed.chapters.length, 2, "2 chapters in spine");
  eq(parsed.toc.length, 2, "2 TOC entries");
  eq(parsed.toc[0].title, "Affordances", "first TOC title");
  eq(parsed.toc[0].chapterIndex, 0, "first TOC chapter index");
  eq(parsed.toc[1].chapterIndex, 1, "second TOC chapter index");
  eq(parsed.toc[1].fragment, "sec2", "second TOC fragment");
  assert(!parsed.chapters[0].html.includes("<script"), "script tag stripped");
  assert(parsed.chapters[0].html.includes("data:image/png;base64,"), "embedded image inlined");
  assert(parsed.chapters[0].html.includes('data-epub-chapter="1"'), "internal chapter link rewritten");

  // Unified File card (EPUB) + annotations + #file citation round-trip
  await resetWithBoard("Reading Room");
  const epubCard = createPdf("epub_123456.epub", "", "Design of Everyday Things.epub");
  eq(fileFormatOf(epubCard), "epub", "format inferred as epub");
  eq(fileFormatLabel(fileFormatOf(epubCard)), "EPUB", "format badge label");
  eq(epubCard.title, "Design of Everyday Things", "strip .epub extension");
  state().applyChange((cur) => {
    cur.freeCards.push(createFreeCard(epubCard, 40, 40));
  });

  const ann = state().addPdfAnnotation(epubCard.id, {
    page: 2,
    kind: "text",
    color: "purple",
    rects: [],
    chapterIndex: 1,
    chapterTitle: "Signifiers",
    startOffset: 10,
    endOffset: 54,
    quote: "Signifiers communicate where the action should take place.",
    note: "Contrast with affordances",
  });
  assert(ann !== null, "EPUB annotation created");
  eq(ann.chapterIndex, 1, "chapterIndex stored");
  eq(ann.startOffset, 10, "startOffset stored");

  const citeUrl = buildPdfCitationUrl({ pdfId: epubCard.id, page: 2, annotationId: ann.id, color: "purple", format: "epub" });
  assert(citeUrl.startsWith("#file="), "EPUB citation uses #file= URL");
  const parsedCite = parsePdfCitationUrl(citeUrl);
  assert(parsedCite !== null, "#file= citation parses cleanly");
  eq(parsedCite.pdfId, epubCard.id, "parsed card id");
  eq(parsedCite.page, 2, "parsed chapter 1-based number");
  eq(parsedCite.annotationId, ann.id, "parsed annotation id");
  eq(parsedCite.color, "purple", "parsed highlight color");

  const mdCite = formatPdfCitationMarkdown(epubCard, ann, "quote");
  assert(mdCite.includes(citeUrl), "EPUB quote citation includes #file link");
  assert(mdCite.includes("Contrast with affordances"), "EPUB quote citation includes note");

  const jumped = state().jumpToPdfCitation(parsedCite.pdfId, parsedCite.page, parsedCite.annotationId);
  assert(jumped, "clicking #file citation jumps to EPUB card");
  eq(state().openPdfId, epubCard.id, "EPUB opened");
  eq(state().pdfJumpTarget?.page, 2, "jump target chapter set");
});

test("moveItemsIntoFolder drops sibling cards, columns and internal lines into a Board while staying on current level", async () => {
  await resetWithBoard("Parent Level");
  const targetBoard = createFolder("Archive");
  const note = createNote("", "Loose idea");
  const docCard = createDoc("Spec", "# Details");
  const fileCard = createPdf("pdf_ref.pdf", "Reference Paper", "ref.pdf");
  const nestedBoard = createFolder("Subtopic");
  const col = createColumn("Group A", [createNote("", "Inside col")]);
  const colNoteId = col.cards[0].id;
  const siblingStay = createNote("", "Stays outside");

  state().applyChange((cur) => {
    cur.freeCards.push(
      createFreeCard(targetBoard, 600, 100),
      createFreeCard(note, 100, 100),
      createFreeCard(docCard, 420, 100),
      createFreeCard(fileCard, 100, 260),
      createFreeCard(nestedBoard, 280, 260),
      createFreeCard(siblingStay, 900, 100),
    );
    cur.columns.push(col);
  });
  state().addConnector(note.id, "right", docCard.id, "left");
  state().addConnector(note.id, "right", siblingStay.id, "left");

  const initialPath = [...state().pathIds];

  // Reject dropping a board into itself
  eq(state().moveItemsIntoFolder(targetBoard.id, { cardIds: [targetBoard.id] }), false, "rejects self-drop");

  // Move multi-selection (note + doc + file + nestedBoard + col) into targetBoard
  const moved = state().moveItemsIntoFolder(targetBoard.id, {
    cardIds: [note.id, docCard.id, fileCard.id, nestedBoard.id],
    columnIds: [col.id],
  });
  assert(moved, "moveItemsIntoFolder succeeded");
  eq(state().pathIds, initialPath, "stays on parent board level without entering folder");

  const parent = currentBoard(state().doc!.root, state().pathIds);
  eq(parent.freeCards.map((f) => f.card.id).sort(), [siblingStay.id, targetBoard.id].sort(), "only target board and untouched sibling stay");
  eq(parent.columns.length, 0, "moved column removed from parent");
  eq(parent.connectors?.length ?? 0, 0, "dangling connector to moved note removed from parent");

  const dest = (findCardInBoard(parent, targetBoard.id) as FolderCard).board;
  eq(dest.freeCards.length, 4, "4 free cards moved inside target board");
  eq(dest.columns.length, 1, "column moved inside target board");
  eq(dest.columns[0].cards[0].id, colNoteId, "column child card preserved");
  eq(dest.connectors?.length ?? 0, 1, "internal connector between moved cards preserved inside target board");
  eq(dest.connectors![0].from, note.id, "internal connector from preserved");
  eq(dest.connectors![0].to, docCard.id, "internal connector to preserved");

  // Moving another item later places it cleanly to the right without overlapping existing items
  const moved2 = state().moveItemsIntoFolder(targetBoard.id, { cardIds: [siblingStay.id] });
  assert(moved2, "second drop into non-empty board succeeds");
  const destAfter2 = (findCardInBoard(currentBoard(state().doc!.root, state().pathIds), targetBoard.id) as FolderCard).board;
  const stayFree = destAfter2.freeCards.find((f) => f.card.id === siblingStay.id)!;
  assert(stayFree.x > 0, "second drop is placed to the right of existing content");

  // Undo restores the second drop cleanly
  state().undo();
  assert(findCardInBoard(currentBoard(state().doc!.root, state().pathIds), siblingStay.id) !== null, "undo restores second drop");

  // Undo restores the multi-item drop + parent connectors cleanly
  state().undo();
  const restored = currentBoard(state().doc!.root, state().pathIds);
  eq(restored.freeCards.length, 6, "undo restores all free cards to parent");
  eq(restored.columns.length, 1, "undo restores column to parent");
  eq(restored.connectors?.length ?? 0, 2, "undo restores both connectors on parent");

  // Re-apply and verify disk storage writes the moved .md doc and nested subfolder inside Archive/
  state().redo();
  const wsDir = tempWorkspace("drop-into-board");
  try {
    const storage = createStorage(wsDir);
    storage.createBoard({ title: "Parent Level", root: currentBoard(state().doc!.root, state().pathIds) });
    const tree = listTree(wsDir);
    assert(tree.includes("Parent Level/Archive/Spec.md"), "moved doc written as real .md inside target folder");
    assert(tree.includes("Parent Level/Archive/Subtopic/board.json"), "moved nested board written inside target folder");
  } finally {
    fsNode.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("goToRoot returns directly from deeply nested boards and open readers to the outermost root canvas", async () => {
  await resetWithBoard("Root Canvas");
  const outer = createFolder("Level 1");
  const inner = createFolder("Level 2");
  const docCard = createDoc("Deep Note", "hello");
  const pdfCard = createPdf("pdf_deep.pdf", "Deep Paper", "deep.pdf");
  inner.board.freeCards.push(createFreeCard(docCard, 0, 0), createFreeCard(pdfCard, 200, 0));
  outer.board.freeCards.push(createFreeCard(inner, 0, 0));
  state().applyChange((cur) => {
    cur.freeCards.push(createFreeCard(outer, 0, 0));
  });

  state().enterFolder(outer.id);
  state().enterFolder(inner.id);
  eq(state().pathIds.length, 3, "inside nested Level 2 board");
  state().openPdf(pdfCard.id, { docId: docCard.id });
  eq(state().openPdfId, pdfCard.id, "PDF open");
  eq(state().openDocId, docCard.id, "Doc open in split view");

  state().goToRoot();
  eq(state().view, "board", "stays in board view (no HomeView)");
  eq(state().pathIds, [state().doc!.root.id], "returned directly to outermost root board");
  eq(state().openPdfId, null, "closed open PDF");
  eq(state().openDocId, null, "closed open Doc");
});

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

export async function run(): Promise<number> {
  storeMod = await import("../src/store/useWorkspace");
  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      passed += 1;
      console.log(`  PASS  ${t.name}`);
    } catch (error) {
      failed += 1;
      console.error(`  FAIL  ${t.name}`);
      console.error(`        ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    }
  }
  // Let the store finish any pending debounce timer cleanly.
  try {
    await state().flushSave();
  } catch {
    /* ignore */
  }
  console.log(`\n${passed} passed, ${failed} failed, ${tests.length} total`);
  return failed;
}
