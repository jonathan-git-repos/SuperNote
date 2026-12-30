import type { EpubChapter, EpubTocEntry, ParsedEpub } from "../types";

/**
 * Zero-dependency browser EPUB 2 & EPUB 3 parser (port of electron/epub.cjs).
 * Uses native DecompressionStream("deflate-raw") supported in iOS Safari 16.4+, Chrome, and Electron.
 */

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

interface ZipEntry {
  name: string;
  method: number;
  compSize: number;
  uncompSize: number;
  localOffset: number;
}

const utf8Decoder = new TextDecoder("utf-8");

function posixNormalize(raw: string): string {
  const parts = raw.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join("/");
}

function posixDirname(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx < 0 ? "" : p.slice(0, idx);
}

function posixExtname(p: string): string {
  const slash = p.lastIndexOf("/");
  const dot = p.lastIndexOf(".");
  if (dot <= slash) return "";
  return p.slice(dot);
}

function normalizeZipPath(p: string): string {
  let clean = String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
  try {
    clean = decodeURIComponent(clean);
  } catch {
    /* keep raw */
  }
  return posixNormalize(clean);
}

function resolveRelative(baseFile: string, relHref: string): string {
  const cleanRel = String(relHref || "").split("#")[0].split("?")[0].trim();
  if (!cleanRel) return "";
  const dir = posixDirname(normalizeZipPath(baseFile));
  const joined = dir ? `${dir}/${cleanRel}` : cleanRel;
  return normalizeZipPath(joined);
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser does not support DecompressionStream for EPUB reading");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function openZip(bytes: Uint8Array) {
  if (!bytes || bytes.byteLength < 22) {
    throw new Error("Invalid EPUB archive");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.byteLength;
  const minPos = Math.max(0, len - 65557);
  let eocdPos = -1;
  for (let i = len - 22; i >= minPos; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error("EPUB central directory not found");

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  if (cdOffset + cdSize > len) throw new Error("Corrupted EPUB archive");

  const entries = new Map<string, ZipEntry>();
  let pos = cdOffset;
  for (let idx = 0; idx < totalEntries && pos + 46 <= len; idx += 1) {
    if (view.getUint32(pos, true) !== CD_SIG) break;
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const rawName = utf8Decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    const normName = normalizeZipPath(rawName);
    entries.set(normName, { name: normName, method, compSize, uncompSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  function findEntry(targetPath: string): ZipEntry | null {
    const norm = normalizeZipPath(targetPath);
    if (entries.has(norm)) return entries.get(norm)!;
    const lower = norm.toLowerCase();
    for (const [key, entry] of entries.entries()) {
      if (key.toLowerCase() === lower) return entry;
    }
    return null;
  }

  async function readBuffer(targetPath: string): Promise<Uint8Array | null> {
    const entry = findEntry(targetPath);
    if (!entry) return null;
    const o = entry.localOffset;
    if (o + 30 > len || view.getUint32(o, true) !== LFH_SIG) return null;
    const nameLen = view.getUint16(o + 26, true);
    const extraLen = view.getUint16(o + 28, true);
    const dataStart = o + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compSize;
    if (dataEnd > len) return null;
    const raw = bytes.subarray(dataStart, dataEnd);
    if (entry.method === 0) return raw;
    if (entry.method === 8) return inflateRaw(raw);
    return null;
  }

  async function readText(targetPath: string): Promise<string | null> {
    const data = await readBuffer(targetPath);
    return data ? utf8Decoder.decode(data) : null;
  }

  return { entries, readBuffer, readText };
}

function decodeEntities(text: string): string {
  return String(text || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function stripTags(html: string): string {
  return decodeEntities(String(html || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttrs(tagText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tagText))) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

function extractTagText(xml: string, tagName: string): string {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, "i");
  const m = re.exec(xml);
  return m ? stripTags(m[1]) : "";
}

function parseNavToc(navHtml: string, navPath: string, hrefToChapterIndex: Map<string, number>): EpubTocEntry[] {
  const toc: EpubTocEntry[] = [];
  const navMatch =
    /<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(navHtml) ||
    /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(navHtml);
  if (!navMatch) return toc;
  const body = navMatch[1];
  let depth = -1;
  let idx = 0;
  const tagRe = /<(\/?)ol\b[^>]*>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(body))) {
    if (m[0].toLowerCase().startsWith("<ol")) {
      depth += 1;
    } else if (m[0].toLowerCase().startsWith("</ol")) {
      depth = Math.max(-1, depth - 1);
    } else {
      const attrs = parseAttrs(m[2] || "");
      const title = stripTags(m[3] || "");
      const href = attrs.href || "";
      if (!title || !href) continue;
      const [relPart, frag] = href.split("#");
      const resolved = resolveRelative(navPath, relPart);
      const chapterIndex = hrefToChapterIndex.get(resolved) ?? hrefToChapterIndex.get(resolved.toLowerCase()) ?? null;
      toc.push({
        id: `toc_${idx++}`,
        title,
        chapterIndex,
        fragment: frag ? decodeURIComponent(frag) : undefined,
        level: Math.max(0, Math.min(3, depth)),
      });
    }
  }
  return toc;
}

function parseNcxToc(ncxXml: string, ncxPath: string, hrefToChapterIndex: Map<string, number>): EpubTocEntry[] {
  const toc: EpubTocEntry[] = [];
  let depth = -1;
  let idx = 0;
  const re = /<(\/?)navPoint\b[^>]*>|<navLabel\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>|<content\b([^>]*)\/?>/gi;
  let pendingTitle = "";
  let m: RegExpExecArray | null;
  while ((m = re.exec(ncxXml))) {
    const raw = m[0].toLowerCase();
    if (raw.startsWith("<navpoint")) {
      depth += 1;
      pendingTitle = "";
    } else if (raw.startsWith("</navpoint")) {
      depth = Math.max(-1, depth - 1);
    } else if (m[2] !== undefined) {
      pendingTitle = stripTags(m[2]);
    } else if (m[3] !== undefined && pendingTitle) {
      const attrs = parseAttrs(m[3]);
      const src = attrs.src || "";
      const [relPart, frag] = src.split("#");
      const resolved = resolveRelative(ncxPath, relPart);
      const chapterIndex = hrefToChapterIndex.get(resolved) ?? hrefToChapterIndex.get(resolved.toLowerCase()) ?? null;
      toc.push({
        id: `toc_${idx++}`,
        title: pendingTitle,
        chapterIndex,
        fragment: frag ? decodeURIComponent(frag) : undefined,
        level: Math.max(0, Math.min(3, depth)),
      });
      pendingTitle = "";
    }
  }
  return toc;
}

async function sanitizeChapterHtml(
  rawHtml: string,
  chapterPath: string,
  zip: ReturnType<typeof openZip>,
  hrefToChapterIndex: Map<string, number>,
  dataUriCache: Map<string, string>,
): Promise<string> {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(rawHtml);
  let html = bodyMatch ? bodyMatch[1] : rawHtml;

  html = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/<(?:object|embed|applet|link|meta|base)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

  // Collect all local image references asynchronously before replacing.
  const srcsToInline = new Set<string>();
  const collect = (re: RegExp, attrNames: string[]) => {
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
      const attrs = parseAttrs(m[1]);
      for (const key of attrNames) {
        const src = attrs[key];
        if (src && !/^(?:data:|https?:|mailto:)/i.test(src.trim())) {
          srcsToInline.add(src);
        }
      }
    }
  };
  collect(/<img\b([^>]*)>/gi, ["src"]);
  collect(/<image\b([^>]*)>/gi, ["xlink:href", "href"]);

  for (const src of srcsToInline) {
    const resolved = resolveRelative(chapterPath, src);
    if (!resolved || dataUriCache.has(resolved)) continue;
    const ext = posixExtname(resolved).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    const data = mime ? await zip.readBuffer(resolved) : null;
    if (!data || data.byteLength > 12 * 1024 * 1024) {
      dataUriCache.set(resolved, "");
    } else {
      dataUriCache.set(resolved, `data:${mime};base64,${uint8ToBase64(data)}`);
    }
  }

  const lookupImage = (src: string): string => {
    if (!src || /^(?:data:|https?:|mailto:)/i.test(src.trim())) return src;
    const resolved = resolveRelative(chapterPath, src);
    return resolved ? (dataUriCache.get(resolved) ?? "") : "";
  };

  html = html.replace(/<img\b([^>]*)>/gi, (full, attrsText) => {
    const attrs = parseAttrs(attrsText);
    if (!attrs.src) return full;
    const inlined = lookupImage(attrs.src);
    if (!inlined) return full;
    return full.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i, `src="${inlined}"`);
  });

  html = html.replace(/<image\b([^>]*)>/gi, (full, attrsText) => {
    const attrs = parseAttrs(attrsText);
    const src = attrs["xlink:href"] || attrs.href;
    if (!src) return full;
    const inlined = lookupImage(src);
    if (!inlined) return full;
    return full.replace(/\b(?:xlink:)?href\s*=\s*(?:"[^"]*"|'[^']*')/i, `href="${inlined}"`);
  });

  html = html.replace(/<a\b([^>]*)>/gi, (full, attrsText) => {
    const attrs = parseAttrs(attrsText);
    const href = attrs.href;
    if (!href) return full;
    if (/^(?:https?:|mailto:)/i.test(href)) {
      return full.replace(/^<a\b/i, '<a target="_blank" rel="noopener noreferrer"');
    }
    if (href.startsWith("#")) {
      const frag = href.slice(1);
      return `<a href="${href}" data-epub-fragment="${frag.replace(/"/g, "&quot;")}">`;
    }
    const [relPart, frag] = href.split("#");
    const resolved = resolveRelative(chapterPath, relPart);
    const targetChapter = hrefToChapterIndex.get(resolved) ?? hrefToChapterIndex.get(resolved.toLowerCase());
    if (targetChapter !== undefined) {
      const fragAttr = frag ? ` data-epub-fragment="${frag.replace(/"/g, "&quot;")}"` : "";
      return `<a href="#epub-ch-${targetChapter}" data-epub-chapter="${targetChapter}"${fragAttr}>`;
    }
    return full;
  });

  html = html.replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
  return html.trim();
}

export async function parseEpubBytes(bytes: Uint8Array): Promise<ParsedEpub> {
  const zip = openZip(bytes);

  const containerXml = (await zip.readText("META-INF/container.xml")) || "";
  const rootMatch = /<rootfile\b([^>]*)\/?>/i.exec(containerXml);
  let opfPath = rootMatch ? parseAttrs(rootMatch[1])["full-path"] || "" : "";
  if (!opfPath) {
    for (const name of zip.entries.keys()) {
      if (name.toLowerCase().endsWith(".opf")) {
        opfPath = name;
        break;
      }
    }
  }
  if (!opfPath) throw new Error("EPUB package file (OPF) not found");
  opfPath = normalizeZipPath(opfPath);

  const opfXml = await zip.readText(opfPath);
  if (!opfXml) throw new Error("Could not read EPUB package file");

  const title = extractTagText(opfXml, "title");
  const author = extractTagText(opfXml, "creator");

  interface ManifestItem {
    id: string;
    href: string;
    mediaType: string;
    properties: string[];
  }
  const manifest = new Map<string, ManifestItem>();
  let navItemPath: string | null = null;
  let ncxItemPath: string | null = null;
  const itemRe = /<item\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(opfXml))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.id || !attrs.href) continue;
    const resolved = resolveRelative(opfPath, attrs.href);
    const mediaType = (attrs["media-type"] || "").toLowerCase();
    const properties = (attrs.properties || "").toLowerCase().split(/\s+/);
    manifest.set(attrs.id, { id: attrs.id, href: resolved, mediaType, properties });
    if (properties.includes("nav")) navItemPath = resolved;
    if (mediaType === "application/x-dtbncx+xml") ncxItemPath = resolved;
  }

  const spineMatch = /<spine\b([^>]*)>([\s\S]*?)<\/spine>/i.exec(opfXml);
  if (spineMatch) {
    const spineAttrs = parseAttrs(spineMatch[1]);
    if (spineAttrs.toc && manifest.has(spineAttrs.toc) && !ncxItemPath) {
      ncxItemPath = manifest.get(spineAttrs.toc)!.href;
    }
  }
  const spineBody = spineMatch ? spineMatch[2] : opfXml;
  const spineItems: ManifestItem[] = [];
  const refRe = /<itemref\b([^>]*)\/?>/gi;
  while ((m = refRe.exec(spineBody))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.idref || attrs.linear === "no") continue;
    const item = manifest.get(attrs.idref);
    if (item && /html|xml/i.test(item.mediaType || item.href)) {
      spineItems.push(item);
    }
  }

  if (spineItems.length === 0) {
    for (const item of manifest.values()) {
      if (item.mediaType.includes("xhtml") || /\.(?:xhtml|html|htm)$/i.test(item.href)) {
        spineItems.push(item);
      }
    }
  }
  if (spineItems.length === 0) throw new Error("No readable chapters found in EPUB");

  const hrefToChapterIndex = new Map<string, number>();
  spineItems.forEach((item, index) => {
    hrefToChapterIndex.set(item.href, index);
    hrefToChapterIndex.set(item.href.toLowerCase(), index);
  });

  let toc: EpubTocEntry[] = [];
  if (navItemPath) {
    const navHtml = await zip.readText(navItemPath);
    if (navHtml) toc = parseNavToc(navHtml, navItemPath, hrefToChapterIndex);
  }
  if (toc.length === 0 && ncxItemPath) {
    const ncxXml = await zip.readText(ncxItemPath);
    if (ncxXml) toc = parseNcxToc(ncxXml, ncxItemPath, hrefToChapterIndex);
  }

  const tocTitleByChapter = new Map<number, string>();
  for (const entry of toc) {
    if (entry.chapterIndex !== null && !tocTitleByChapter.has(entry.chapterIndex)) {
      tocTitleByChapter.set(entry.chapterIndex, entry.title);
    }
  }

  const dataUriCache = new Map<string, string>();
  const chapters: EpubChapter[] = [];
  for (let index = 0; index < spineItems.length; index += 1) {
    const item = spineItems[index];
    const rawHtml = (await zip.readText(item.href)) || "";
    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(rawHtml);
    const docTitle = extractTagText(rawHtml, "title");
    const chapterTitle =
      tocTitleByChapter.get(index) ||
      (headingMatch ? stripTags(headingMatch[1]) : "") ||
      docTitle ||
      `Chapter ${index + 1}`;
    const html = await sanitizeChapterHtml(rawHtml, item.href, zip, hrefToChapterIndex, dataUriCache);
    chapters.push({
      id: item.id,
      index,
      href: item.href,
      title: chapterTitle.slice(0, 120),
      html,
    });
  }

  return {
    title: title || "",
    author: author || "",
    chapters,
    toc,
  };
}
