import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// Transpile src/lib/syncMerge.ts on the fly for Node test runner without extra build tooling.
const syncMergePath = path.resolve(import.meta.dirname, "..", "src/lib/syncMerge.ts");
const source = fs.readFileSync(syncMergePath, "utf8");
const transpiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = await import(`data:text/javascript;base64,${Buffer.from(transpiled, "utf8").toString("base64")}`);
const { stripLocalViews, restoreLocalViews, collectBoardAssets, mergeBoardDocs, absorbBoardIntoPrimary, isBoardEmpty } = mod;

test("stripLocalViews removes camera views and restoreLocalViews preserves device camera", () => {
  const local = {
    version: 1,
    id: "b_1",
    title: "Board",
    color: "sky",
    view: { x: 120, y: 80, zoom: 1.5 },
    views: { sub_1: { x: 10, y: 20, zoom: 0.8 } },
    root: { id: "root_1", title: "Board", columns: [], freeCards: [], connectors: [] },
    createdAt: 1000,
    updatedAt: 2000,
  };
  const stripped = stripLocalViews(local);
  assert.equal(stripped.view, undefined);
  assert.equal(stripped.views, undefined);

  const remote = { ...stripped, title: "Updated Board", updatedAt: 3000 };
  const restored = restoreLocalViews(remote, local);
  assert.deepEqual(restored.view, { x: 120, y: 80, zoom: 1.5 });
  assert.deepEqual(restored.views, { sub_1: { x: 10, y: 20, zoom: 0.8 } });
  assert.equal(restored.title, "Updated Board");
});

test("collectBoardAssets finds images, link covers, PDFs, EPUBs, folder icons, and embedded Markdown assets", () => {
  const doc = {
    version: 1,
    id: "b_assets",
    title: "Assets",
    color: "sky",
    createdAt: 1,
    updatedAt: 2,
    root: {
      id: "root_a",
      title: "Assets",
      columns: [
        {
          id: "col_1",
          title: "Reading",
          tone: "plain",
          x: 0,
          y: 0,
          width: 300,
          cards: [
            { id: "c1", type: "pdf", format: "epub", title: "Book", asset: "epub_abc123.epub", color: "white", annotations: [] },
            { id: "c2", type: "doc", title: "Doc", color: "white", markdown: "Look ![pic](asset:img_md01.png) and asset://img_md02.webp" },
          ],
        },
      ],
      freeCards: [
        { x: 0, y: 0, width: 240, card: { id: "c3", type: "image", asset: "img_free1.jpg", caption: "", color: "white" } },
        { x: 0, y: 0, width: 240, card: { id: "c4", type: "link", title: "Site", url: "https://example.com", description: "", asset: "img_cover1.png", color: "white" } },
        { x: 0, y: 0, width: 240, card: { id: "c5", type: "calendar", title: "Cal", color: "white", plans: { "2026-12-30": "![day](asset:img_cal1.png)" } } },
        {
          x: 0,
          y: 0,
          width: 112,
          card: {
            id: "c6",
            type: "folder",
            title: "Sub",
            color: "white",
            iconAsset: "img_icon1.png",
            board: {
              id: "sub_b",
              title: "Sub",
              columns: [],
              freeCards: [
                { x: 0, y: 0, width: 112, card: { id: "c7", type: "pdf", format: "pdf", title: "Paper", asset: "pdf_nested1.pdf", color: "white", annotations: [] } },
              ],
              connectors: [],
            },
          },
        },
      ],
      connectors: [],
    },
  };

  const assets = collectBoardAssets(doc).sort();
  assert.deepEqual(assets, [
    "epub_abc123.epub",
    "img_cal1.png",
    "img_cover1.png",
    "img_free1.jpg",
    "img_icon1.png",
    "img_md01.png",
    "img_md02.webp",
    "pdf_nested1.pdf",
  ]);
});

test("mergeBoardDocs merges cards, PDF annotations, calendar plans, and nested folders across devices without data loss", () => {
  const local = {
    version: 1,
    id: "b_merge",
    title: "Project",
    color: "sky",
    view: { x: 50, y: 60, zoom: 1.2 },
    createdAt: 1000,
    updatedAt: 5000,
    root: {
      id: "root_m",
      title: "Project",
      columns: [],
      freeCards: [
        { x: 10, y: 10, width: 240, card: { id: "note_mac", type: "note", title: "Mac note", body: "from mac", color: "white" } },
        {
          x: 300,
          y: 10,
          width: 112,
          card: {
            id: "pdf_1",
            type: "pdf",
            title: "Spec",
            asset: "pdf_1.pdf",
            color: "white",
            pageCount: 20,
            annotations: [
              { id: "ann_shared", page: 1, kind: "text", color: "yellow", rects: [], quote: "q", note: "old note", createdAt: 100, updatedAt: 200 },
              { id: "ann_mac", page: 2, kind: "text", color: "green", rects: [], quote: "mac", note: "mac highlight", createdAt: 300, updatedAt: 300 },
            ],
          },
        },
        {
          x: 500,
          y: 10,
          width: 280,
          card: {
            id: "cal_1",
            type: "calendar",
            title: "Plan",
            color: "white",
            plans: { "2026-12-30": "Mac tasks" },
          },
        },
      ],
      connectors: [{ id: "conn_mac", from: "note_mac", to: "pdf_1" }],
    },
  };

  const remote = {
    version: 1,
    id: "b_merge",
    title: "Project",
    color: "sky",
    createdAt: 1000,
    updatedAt: 4000,
    root: {
      id: "root_m",
      title: "Project",
      columns: [],
      freeCards: [
        { x: 10, y: 200, width: 240, card: { id: "note_iphone", type: "note", title: "iPhone quick note", body: "from iphone", color: "butter" } },
        {
          x: 300,
          y: 10,
          width: 112,
          card: {
            id: "pdf_1",
            type: "pdf",
            title: "Spec",
            asset: "pdf_1.pdf",
            color: "white",
            pageCount: 20,
            annotations: [
              { id: "ann_shared", page: 1, kind: "text", color: "blue", rects: [], quote: "q", note: "newer iphone edit", createdAt: 100, updatedAt: 900 },
              { id: "ann_iphone", page: 5, kind: "text", color: "rose", rects: [], quote: "ios", note: "ios highlight", createdAt: 400, updatedAt: 400 },
            ],
          },
        },
        {
          x: 500,
          y: 10,
          width: 280,
          card: {
            id: "cal_1",
            type: "calendar",
            title: "Plan",
            color: "white",
            plans: { "2026-12-31": "iPhone tasks" },
          },
        },
      ],
      connectors: [{ id: "conn_iphone", from: "note_iphone", to: "pdf_1" }],
    },
  };

  const merged = mergeBoardDocs(local, remote);
  const freeIds = merged.root.freeCards.map((f) => f.card.id).sort();
  assert.deepEqual(freeIds, ["cal_1", "note_iphone", "note_mac", "pdf_1"]);

  const mergedPdf = merged.root.freeCards.find((f) => f.card.id === "pdf_1").card;
  assert.deepEqual(mergedPdf.annotations.map((a) => a.id).sort(), ["ann_iphone", "ann_mac", "ann_shared"]);
  assert.equal(mergedPdf.annotations.find((a) => a.id === "ann_shared").note, "newer iphone edit");

  const mergedCal = merged.root.freeCards.find((f) => f.card.id === "cal_1").card;
  assert.equal(mergedCal.plans["2026-12-30"], "Mac tasks");
  assert.equal(mergedCal.plans["2026-12-31"], "iPhone tasks");

  assert.deepEqual(merged.root.connectors.map((c) => c.id).sort(), ["conn_iphone", "conn_mac"]);
  assert.deepEqual(merged.view, { x: 50, y: 60, zoom: 1.2 });
});

test("absorbBoardIntoPrimary keeps primary board id and title while absorbing secondary device cards without loss", () => {
  const primary = {
    version: 1,
    id: "b_windows",
    title: "Main Workspace",
    color: "sky",
    createdAt: 1000,
    updatedAt: 2000,
    root: {
      id: "root_win",
      title: "Main Workspace",
      columns: [],
      freeCards: [
        { x: 0, y: 0, width: 240, card: { id: "c_win", type: "note", title: "Win", body: "windows note", color: "white" } },
      ],
      connectors: [],
    },
  };
  const emptySecondary = {
    version: 1,
    id: "b_empty",
    title: "Untitled board",
    color: "sky",
    createdAt: 3000,
    updatedAt: 3000,
    root: { id: "root_empty", title: "Untitled board", columns: [], freeCards: [], connectors: [] },
  };
  assert.equal(isBoardEmpty(emptySecondary), true);
  assert.equal(isBoardEmpty(primary), false);

  const secondary = {
    version: 1,
    id: "b_iphone",
    title: "Untitled board",
    color: "sky",
    createdAt: 3000,
    updatedAt: 9000,
    root: {
      id: "root_ios",
      title: "Untitled board",
      columns: [],
      freeCards: [
        { x: 260, y: 0, width: 240, card: { id: "c_ios", type: "note", title: "iPhone", body: "offline ios note", color: "butter" } },
      ],
      connectors: [],
    },
  };

  const consolidated = absorbBoardIntoPrimary(primary, secondary);
  assert.equal(consolidated.id, "b_windows");
  assert.equal(consolidated.root.id, "root_win");
  assert.equal(consolidated.title, "Main Workspace");
  assert.deepEqual(consolidated.root.freeCards.map((f) => f.card.id).sort(), ["c_ios", "c_win"]);
});
