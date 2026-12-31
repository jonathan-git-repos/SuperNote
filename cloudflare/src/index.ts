/**
 * SuperNote Cloud Sync Worker (Cloudflare Workers + D1 + optional R2 + Static PWA Assets).
 *
 * Asset storage automatically uses R2 (`ASSETS_BUCKET`) when bound, or falls back to
 * streaming 512 KB chunked storage in D1 (`asset_meta` + `asset_chunks`) with zero credit card required.
 *
 * Routes:
 *   GET  /api/health                  Public liveness check
 *   GET  /api/sync/ping               Authenticated connectivity & token check
 *   GET  /api/sync/manifest           Workspace metadata + all board revisions
 *   PUT  /api/sync/workspace          Update workspace name & boardOrder
 *   GET  /api/sync/boards/:id         Download a board document + rev
 *   PUT  /api/sync/boards/:id         Upload a board with optimistic concurrency (baseRev)
 *   HEAD /api/sync/assets/:name       Check if an asset exists
 *   GET  /api/sync/assets/:name       Stream an asset (R2 or D1 chunks)
 *   PUT  /api/sync/assets/:name       Stream-upload an asset (R2 or D1 chunks)
 */

const SAFE_BOARD_ID = /^[a-zA-Z0-9_-]{3,80}$/;
const SAFE_ASSET_NAME = /^[a-zA-Z0-9_-]{3,120}\.[a-zA-Z0-9]{1,8}$/;
const MAX_BOARD_JSON_BYTES = 16 * 1024 * 1024; // 16 MB per board JSON
const D1_CHUNK_BYTES = 512 * 1024; // 512 KB raw bytes per D1 chunk (~682 KB base64, well below D1's 1 MB row limit)
const MAX_D1_ASSET_BYTES = 100 * 1024 * 1024; // 100 MB cap per asset in D1 mode

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".epub": "application/epub+zip",
};

interface WorkspaceMetaRow {
  id: string;
  name: string;
  board_order: string;
  updated_at: number;
  rev: number;
}

interface BoardSummaryRow {
  id: string;
  title: string;
  color: string;
  created_at: number;
  updated_at: number;
  deleted: number;
  rev: number;
}

interface BoardFullRow extends BoardSummaryRow {
  doc_json: string;
}

interface AssetMetaRow {
  name: string;
  content_type: string;
  size: number;
  chunk_count: number;
  updated_at: number;
}

interface AssetChunkRow {
  data: string;
}

function corsHeaders(request: Request): Headers {
  const headers = new Headers();
  const origin = request.headers.get("Origin");
  headers.set("Access-Control-Allow-Origin", origin || "*");
  headers.set("Access-Control-Allow-Methods", "GET, PUT, HEAD, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-SuperNote-Client");
  headers.set("Access-Control-Max-Age", "86400");
  headers.set("Vary", "Origin");
  return headers;
}

function jsonResponse(request: Request, data: unknown, status = 200): Response {
  const headers = corsHeaders(request);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}

function mimeForAsset(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  return MIME_BY_EXT[name.slice(dot).toLowerCase()] ?? "application/octet-stream";
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function verifyBearerToken(request: Request, expectedToken: string | undefined): Promise<boolean> {
  if (!expectedToken || expectedToken.length < 8) return false;
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7).trim();
  if (!provided) return false;

  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expectedToken)),
  ]);
  return crypto.subtle.timingSafeEqual(providedHash, expectedHash);
}

async function ensureSchema(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS workspace_meta (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT 'My workspace',
        board_order TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL DEFAULT 0,
        rev INTEGER NOT NULL DEFAULT 0
      )`,
    ),
    db.prepare(
      `INSERT OR IGNORE INTO workspace_meta (id, name, board_order, updated_at, rev)
       VALUES ('default', 'My workspace', '[]', 0, 0)`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS boards (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT 'sky',
        doc_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        rev INTEGER NOT NULL DEFAULT 1
      )`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS asset_meta (
        name TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        chunk_count INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS asset_chunks (
        name TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (name, chunk_index)
      )`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS board_revisions (
        board_id TEXT NOT NULL,
        rev INTEGER NOT NULL,
        title TEXT NOT NULL,
        doc_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (board_id, rev)
      )`,
    ),
  ]);
}

function parseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function putAssetToD1(
  db: D1Database,
  assetName: string,
  contentType: string,
  body: ReadableStream<Uint8Array>,
): Promise<{ size: number; chunkCount: number }> {
  await db.prepare("DELETE FROM asset_chunks WHERE name = ?").bind(assetName).run();

  const reader = body.getReader();
  let pending = new Uint8Array(0);
  let totalSize = 0;
  let chunkIndex = 0;

  const flushChunk = async (chunk: Uint8Array) => {
    const b64 = uint8ToBase64(chunk);
    await db
      .prepare("INSERT OR REPLACE INTO asset_chunks (name, chunk_index, data) VALUES (?, ?, ?)")
      .bind(assetName, chunkIndex, b64)
      .run();
    chunkIndex += 1;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalSize += value.byteLength;
      if (totalSize > MAX_D1_ASSET_BYTES) {
        throw new Error("Asset exceeds 100 MB limit in D1 storage mode");
      }

      const combined = new Uint8Array(pending.byteLength + value.byteLength);
      combined.set(pending, 0);
      combined.set(value, pending.byteLength);

      let offset = 0;
      while (combined.byteLength - offset >= D1_CHUNK_BYTES) {
        await flushChunk(combined.subarray(offset, offset + D1_CHUNK_BYTES));
        offset += D1_CHUNK_BYTES;
      }
      pending = combined.slice(offset);
    }

    if (pending.byteLength > 0) {
      await flushChunk(pending);
    }

    await db
      .prepare(
        `INSERT OR REPLACE INTO asset_meta (name, content_type, size, chunk_count, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(assetName, contentType, totalSize, chunkIndex, Date.now())
      .run();

    return { size: totalSize, chunkCount: chunkIndex };
  } catch (error) {
    await db.prepare("DELETE FROM asset_chunks WHERE name = ?").bind(assetName).run().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function handleAssetRequest(request: Request, env: Env, assetName: string): Promise<Response> {
  // Prefer R2 if bound; otherwise use D1 streaming chunk storage (no credit card required).
  if (env.ASSETS_BUCKET) {
    if (request.method === "HEAD") {
      const head = await env.ASSETS_BUCKET.head(assetName);
      const headers = corsHeaders(request);
      if (!head) return new Response(null, { status: 404, headers });
      headers.set("Content-Length", String(head.size));
      headers.set("Content-Type", head.httpMetadata?.contentType ?? mimeForAsset(assetName));
      headers.set("ETag", head.httpEtag);
      return new Response(null, { status: 200, headers });
    }
    if (request.method === "GET") {
      const obj = await env.ASSETS_BUCKET.get(assetName);
      if (!obj) return jsonResponse(request, { error: "Asset not found" }, 404);
      const headers = corsHeaders(request);
      headers.set("Content-Type", obj.httpMetadata?.contentType ?? mimeForAsset(assetName));
      headers.set("Content-Length", String(obj.size));
      headers.set("ETag", obj.httpEtag);
      headers.set("Cache-Control", "private, max-age=31536000, immutable");
      return new Response(obj.body, { status: 200, headers });
    }
    if (request.method === "PUT") {
      if (!request.body) return jsonResponse(request, { error: "Missing asset body" }, 400);
      const contentType = request.headers.get("Content-Type") || mimeForAsset(assetName);
      const putResult = await env.ASSETS_BUCKET.put(assetName, request.body, {
        httpMetadata: { contentType },
      });
      return jsonResponse(request, {
        ok: true,
        storage: "r2",
        asset: assetName,
        size: putResult?.size ?? 0,
        etag: putResult?.httpEtag ?? "",
      });
    }
    return jsonResponse(request, { error: "Method not allowed" }, 405);
  }

  // D1 streaming chunk storage fallback
  if (request.method === "HEAD") {
    const meta = await env.DB.prepare(
      "SELECT name, content_type, size, chunk_count, updated_at FROM asset_meta WHERE name = ?",
    )
      .bind(assetName)
      .first<AssetMetaRow>();
    const headers = corsHeaders(request);
    if (!meta) return new Response(null, { status: 404, headers });
    headers.set("Content-Length", String(meta.size));
    headers.set("Content-Type", meta.content_type || mimeForAsset(assetName));
    headers.set("ETag", `"d1-${meta.size}-${meta.updated_at}"`);
    return new Response(null, { status: 200, headers });
  }

  if (request.method === "GET") {
    const meta = await env.DB.prepare(
      "SELECT name, content_type, size, chunk_count, updated_at FROM asset_meta WHERE name = ?",
    )
      .bind(assetName)
      .first<AssetMetaRow>();
    if (!meta) return jsonResponse(request, { error: "Asset not found" }, 404);

    const headers = corsHeaders(request);
    headers.set("Content-Type", meta.content_type || mimeForAsset(assetName));
    headers.set("Content-Length", String(meta.size));
    headers.set("ETag", `"d1-${meta.size}-${meta.updated_at}"`);
    headers.set("Cache-Control", "private, max-age=31536000, immutable");

    let nextIndex = 0;
    const totalChunks = meta.chunk_count;
    const db = env.DB;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (nextIndex >= totalChunks) {
          controller.close();
          return;
        }
        const row = await db
          .prepare("SELECT data FROM asset_chunks WHERE name = ? AND chunk_index = ?")
          .bind(assetName, nextIndex)
          .first<AssetChunkRow>();
        nextIndex += 1;
        if (!row) {
          controller.error(new Error("Missing asset chunk"));
          return;
        }
        controller.enqueue(base64ToUint8(row.data));
      },
    });
    return new Response(stream, { status: 200, headers });
  }

  if (request.method === "PUT") {
    if (!request.body) return jsonResponse(request, { error: "Missing asset body" }, 400);
    const contentType = request.headers.get("Content-Type") || mimeForAsset(assetName);
    const result = await putAssetToD1(env.DB, assetName, contentType, request.body);
    return jsonResponse(request, {
      ok: true,
      storage: "d1",
      asset: assetName,
      size: result.size,
      chunks: result.chunkCount,
    });
  }

  return jsonResponse(request, { error: "Method not allowed" }, 405);
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const pathname = url.pathname;
  if (pathname === "/api/health" && request.method === "GET") {
    return jsonResponse(request, {
      ok: true,
      service: "supernote-sync",
      version: "1",
      assetStorage: env.ASSETS_BUCKET ? "r2" : "d1",
      serverTime: Date.now(),
    });
  }

  if (!pathname.startsWith("/api/sync")) {
    return jsonResponse(request, { error: "Not found" }, 404);
  }

  if (!env.SYNC_TOKEN) {
    console.error(JSON.stringify({ message: "SYNC_TOKEN secret is not configured" }));
    return jsonResponse(request, { error: "Server missing SYNC_TOKEN configuration" }, 503);
  }

  const authorized = await verifyBearerToken(request, env.SYNC_TOKEN);
  if (!authorized) {
    return jsonResponse(request, { error: "Unauthorized" }, 401);
  }

  await ensureSchema(env.DB);

  // GET /api/sync/ping
  if (pathname === "/api/sync/ping" && request.method === "GET") {
    return jsonResponse(request, {
      ok: true,
      assetStorage: env.ASSETS_BUCKET ? "r2" : "d1",
      serverTime: Date.now(),
    });
  }

  // GET /api/sync/manifest
  if (pathname === "/api/sync/manifest" && request.method === "GET") {
    const [meta, boardsResult] = await Promise.all([
      env.DB.prepare("SELECT id, name, board_order, updated_at, rev FROM workspace_meta WHERE id = 'default'").first<WorkspaceMetaRow>(),
      env.DB.prepare(
        "SELECT id, title, color, created_at, updated_at, deleted, rev FROM boards ORDER BY updated_at DESC",
      ).all<BoardSummaryRow>(),
    ]);

    return jsonResponse(request, {
      serverTime: Date.now(),
      workspace: {
        name: meta?.name ?? "My workspace",
        boardOrder: parseJsonArray(meta?.board_order ?? "[]"),
        updatedAt: meta?.updated_at ?? 0,
        rev: meta?.rev ?? 0,
      },
      boards: (boardsResult.results ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        color: row.color,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deleted: Boolean(row.deleted),
        rev: row.rev,
      })),
    });
  }

  // PUT /api/sync/workspace
  if (pathname === "/api/sync/workspace" && request.method === "PUT") {
    const body = await request.json<{ name?: string; boardOrder?: string[]; updatedAt?: number }>();
    const current = await env.DB.prepare("SELECT id, name, board_order, updated_at, rev FROM workspace_meta WHERE id = 'default'").first<WorkspaceMetaRow>();
    const now = Date.now();
    const nextName =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 60)
        : (current?.name ?? "My workspace");
    const nextOrder = Array.isArray(body.boardOrder)
      ? body.boardOrder.filter((id): id is string => typeof id === "string" && SAFE_BOARD_ID.test(id))
      : parseJsonArray(current?.board_order ?? "[]");
    const nextUpdatedAt = Math.max(now, Number(body.updatedAt) || 0, current?.updated_at ?? 0);
    const nextRev = (current?.rev ?? 0) + 1;

    await env.DB.prepare(
      "UPDATE workspace_meta SET name = ?, board_order = ?, updated_at = ?, rev = ? WHERE id = 'default'",
    )
      .bind(nextName, JSON.stringify(nextOrder), nextUpdatedAt, nextRev)
      .run();

    return jsonResponse(request, {
      ok: true,
      workspace: { name: nextName, boardOrder: nextOrder, updatedAt: nextUpdatedAt, rev: nextRev },
    });
  }

  // /api/sync/boards/:id
  const boardMatch = /^\/api\/sync\/boards\/([^/]+)$/.exec(pathname);
  if (boardMatch) {
    const boardId = decodeURIComponent(boardMatch[1]);
    if (!SAFE_BOARD_ID.test(boardId)) {
      return jsonResponse(request, { error: "Invalid board id" }, 400);
    }

    if (request.method === "GET") {
      const row = await env.DB.prepare(
        "SELECT id, title, color, doc_json, created_at, updated_at, deleted, rev FROM boards WHERE id = ?",
      )
        .bind(boardId)
        .first<BoardFullRow>();
      if (!row) {
        return jsonResponse(request, { error: "Board not found" }, 404);
      }
      let doc: unknown = null;
      try {
        doc = JSON.parse(row.doc_json);
      } catch {
        doc = null;
      }
      return jsonResponse(request, {
        id: row.id,
        title: row.title,
        color: row.color,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deleted: Boolean(row.deleted),
        rev: row.rev,
        doc,
      });
    }

    if (request.method === "PUT") {
      const contentLen = Number(request.headers.get("Content-Length") || 0);
      if (contentLen > MAX_BOARD_JSON_BYTES) {
        return jsonResponse(request, { error: "Board payload too large" }, 413);
      }
      const payload = await request.json<{
        baseRev?: number;
        deleted?: boolean;
        doc?: {
          id?: string;
          title?: string;
          color?: string;
          createdAt?: number;
          updatedAt?: number;
          root?: { title?: string; color?: string };
        } | null;
      }>();

      const baseRev = typeof payload.baseRev === "number" && Number.isFinite(payload.baseRev) ? Math.floor(payload.baseRev) : 0;
      const existing = await env.DB.prepare(
        "SELECT id, title, color, doc_json, created_at, updated_at, deleted, rev FROM boards WHERE id = ?",
      )
        .bind(boardId)
        .first<BoardFullRow>();

      if (existing && baseRev < existing.rev) {
        let serverDoc: unknown = null;
        try {
          serverDoc = JSON.parse(existing.doc_json);
        } catch {
          serverDoc = null;
        }
        return jsonResponse(
          request,
          {
            error: "conflict",
            serverRev: existing.rev,
            serverDeleted: Boolean(existing.deleted),
            serverUpdatedAt: existing.updated_at,
            serverDoc,
          },
          409,
        );
      }

      const now = Date.now();
      const deleted = Boolean(payload.deleted);
      const nextRev = existing ? existing.rev + 1 : 1;

      if (deleted) {
        const title = existing?.title ?? payload.doc?.title ?? "Untitled board";
        const color = existing?.color ?? payload.doc?.color ?? "sky";
        const docJson = existing?.doc_json ?? JSON.stringify(payload.doc ?? {});
        const createdAt = existing?.created_at ?? now;
        await env.DB.prepare(
          `INSERT INTO boards (id, title, color, doc_json, created_at, updated_at, deleted, rev)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(id) DO UPDATE SET
             updated_at = excluded.updated_at,
             deleted = 1,
             rev = excluded.rev`,
        )
          .bind(boardId, title, color, docJson, createdAt, now, nextRev)
          .run();

        return jsonResponse(request, { ok: true, id: boardId, rev: nextRev, updatedAt: now, deleted: true });
      }

      if (!payload.doc || typeof payload.doc !== "object" || !payload.doc.root) {
        return jsonResponse(request, { error: "Missing valid board doc" }, 400);
      }

      const title = String(payload.doc.root.title || payload.doc.title || "Untitled board").slice(0, 120);
      const color = String(payload.doc.color || payload.doc.root.color || "sky").slice(0, 32);
      const createdAt = Number(payload.doc.createdAt) || existing?.created_at || now;
      const updatedAt = Math.max(now, Number(payload.doc.updatedAt) || 0);
      const docJson = JSON.stringify({ ...payload.doc, id: boardId, updatedAt });

      if (docJson.length > MAX_BOARD_JSON_BYTES) {
        return jsonResponse(request, { error: "Board payload too large" }, 413);
      }

      // Archive the previous version into board_revisions (keep latest 30 snapshots per board) before overwriting.
      if (existing && existing.doc_json) {
        await env.DB.batch([
          env.DB.prepare(
            `INSERT OR REPLACE INTO board_revisions (board_id, rev, title, doc_json, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
          ).bind(existing.id, existing.rev, existing.title, existing.doc_json, existing.updated_at),
          env.DB.prepare(
            `DELETE FROM board_revisions
             WHERE board_id = ? AND rev NOT IN (
               SELECT rev FROM board_revisions WHERE board_id = ? ORDER BY rev DESC LIMIT 30
             )`,
          ).bind(existing.id, existing.id),
        ]);
      }

      await env.DB.prepare(
        `INSERT INTO boards (id, title, color, doc_json, created_at, updated_at, deleted, rev)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           color = excluded.color,
           doc_json = excluded.doc_json,
           updated_at = excluded.updated_at,
           deleted = 0,
           rev = excluded.rev`,
      )
        .bind(boardId, title, color, docJson, createdAt, updatedAt, nextRev)
        .run();

      return jsonResponse(request, { ok: true, id: boardId, rev: nextRev, updatedAt, deleted: false });
    }
  }

  // /api/sync/assets/:name
  const assetMatch = /^\/api\/sync\/assets\/([^/]+)$/.exec(pathname);
  if (assetMatch) {
    const assetName = decodeURIComponent(assetMatch[1]);
    if (!SAFE_ASSET_NAME.test(assetName)) {
      return jsonResponse(request, { error: "Invalid asset name" }, 400);
    }
    return handleAssetRequest(request, env, assetName);
  }

  return jsonResponse(request, { error: "Method not allowed" }, 405);
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, env, url);
      }
      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }
      return new Response("SuperNote Sync Worker is running. Build the frontend to serve PWA assets.", {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ message: "unhandled worker error", path: url.pathname, method: request.method, error: message }));
      return jsonResponse(request, { error: "Internal server error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
