"use strict";
/**
 * Lightweight, zero-dependency EPUB 2 & EPUB 3 parser for Electron main process.
 * Extracts metadata, ordered spine chapters (with inline data-URI images & sanitized HTML),
 * and Table of Contents (EPUB 3 nav.xhtml or EPUB 2 toc.ncx).
 */

const zlib = require("node:zlib");
const path = require("node:path");

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

/* ------------------------------------------------------------------ */
/* Minimal ZIP reader (handles stored=0 and deflate=8 entries)         */
/* ------------------------------------------------------------------ */

function openZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error("Invalid EPUB archive");
  }
  const minPos = Math.max(0, buf.length - 65557);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= minPos; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error("EPUB central directory not found");

  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  if (cdOffset + cdSize > buf.length) throw new Error("Corrupted EPUB archive");

  const entries = new Map();
  let pos = cdOffset;
  for (let idx = 0; idx < totalEntries && pos + 46 <= buf.length; idx += 1) {
    if (buf.readUInt32LE(pos) !== CD_SIG) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    const normName = normalizeZipPath(rawName);
    entries.set(normName, { name: normName, method, compSize, uncompSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  function findEntry(targetPath) {
    const norm = normalizeZipPath(targetPath);
    if (entries.has(norm)) return entries.get(norm);
    const lower = norm.toLowerCase();
    for (const [key, entry] of entries.entries()) {
      if (key.toLowerCase() === lower) return entry;
    }
    return null;
  }

  function readBuffer(targetPath) {
    const entry = findEntry(targetPath);
    if (!entry) return null;
    const o = entry.localOffset;
    if (o + 30 > buf.length || buf.readUInt32LE(o) !== LFH_SIG) return null;
    const nameLen = buf.readUInt16LE(o + 26);
    const extraLen = buf.readUInt16LE(o + 28);
    const dataStart = o + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compSize;
    if (dataEnd > buf.length) return null;
    const raw = buf.subarray(dataStart, dataEnd);
    if (entry.method === 0) return raw;
    if (entry.method === 8) return zlib.inflateRawSync(raw);
    return null;
  }

  function readText(targetPath) {
    const data = readBuffer(targetPath);
    return data ? data.toString("utf8") : null;
  }

  return { entries, readBuffer, readText };
}

function normalizeZipPath(p) {
  let clean = String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
  try {
    clean = decodeURIComponent(clean);
  } catch {
    /* keep raw when not valid percent-encoding */
  }
  return path.posix.normalize(clean).replace(/^\/+/, "");
}

function resolveRelative(baseFile, relHref) {
  const cleanRel = String(relHref || "").split("#")[0].split("?")[0].trim();
  if (!cleanRel) return "";
  const dir = path.posix.dirname(normalizeZipPath(baseFile));
  const joined = dir && dir !== "." ? path.posix.join(dir, cleanRel) : cleanRel;
  return normalizeZipPath(joined);
}

/* ------------------------------------------------------------------ */
/* XML / HTML helpers                                                  */
/* ------------------------------------------------------------------ */

function decodeEntities(text) {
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

function stripTags(html) {
  return decodeEntities(String(html || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttrs(tagText) {
  const attrs = {};
  const re = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(tagText))) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

function extractTagText(xml, tagName) {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, "i");
  const m = re.exec(xml);
  return m ? stripTags(m[1]) : "";
}

/* ------------------------------------------------------------------ */
/* TOC parsing (EPUB 3 nav.xhtml & EPUB 2 toc.ncx)                     */
/* ------------------------------------------------------------------ */

function parseNavToc(navHtml, navPath, hrefToChapterIndex) {
  const toc = [];
  // Locate the <nav ... epub:type="toc"> block (or fall back to the first <nav>).
  const navMatch =
    /<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(navHtml) ||
    /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(navHtml);
  if (!navMatch) return toc;
  const body = navMatch[1];

  // Track nesting depth of <ol> elements while visiting <a> links in order.
  const tokenRe = /<(\/?)(ol|a)\b([^>]*)>([\s\S]*?)?(?=<|$)/gi;
  // Walk tags cleanly with a simple scanner for <ol>, </ol>, and <a ...>...</a>.
  let depth = -1;
  let idx = 0;
  const tagRe = /<(\/?)ol\b[^>]*>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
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
  void tokenRe;
  return toc;
}

function parseNcxToc(ncxXml, ncxPath, hrefToChapterIndex) {
  const toc = [];
  let depth = -1;
  let idx = 0;
  const re = /<(\/?)navPoint\b[^>]*>|<navLabel\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>|<content\b([^>]*)\/?>/gi;
  let pendingTitle = "";
  let m;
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

/* ------------------------------------------------------------------ */
/* Chapter HTML sanitization & asset inlining                          */
/* ------------------------------------------------------------------ */

function sanitizeChapterHtml(rawHtml, chapterPath, zip, hrefToChapterIndex, dataUriCache) {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(rawHtml);
  let html = bodyMatch ? bodyMatch[1] : rawHtml;

  // Strip executable or external-loading elements for security & clean theme integration.
  html = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/<(?:object|embed|applet|link|meta|base)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

  // Inline local image references (<img src="..."> and SVG <image href="..." / xlink:href="...">).
  const inlineImage = (src) => {
    if (!src || /^(?:data:|https?:|mailto:)/i.test(src.trim())) return src;
    const resolved = resolveRelative(chapterPath, src);
    if (!resolved) return src;
    if (dataUriCache.has(resolved)) return dataUriCache.get(resolved);
    const ext = path.posix.extname(resolved).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    const data = mime ? zip.readBuffer(resolved) : null;
    if (!data || data.length > 12 * 1024 * 1024) {
      dataUriCache.set(resolved, "");
      return "";
    }
    const uri = `data:${mime};base64,${data.toString("base64")}`;
    dataUriCache.set(resolved, uri);
    return uri;
  };

  html = html.replace(/<img\b([^>]*)>/gi, (full, attrsText) => {
    const attrs = parseAttrs(attrsText);
    const src = attrs.src;
    if (!src) return full;
    const inlined = inlineImage(src);
    if (!inlined) return full;
    return full.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i, `src="${inlined}"`);
  });

  html = html.replace(/<image\b([^>]*)>/gi, (full, attrsText) => {
    const attrs = parseAttrs(attrsText);
    const src = attrs["xlink:href"] || attrs.href;
    if (!src) return full;
    const inlined = inlineImage(src);
    if (!inlined) return full;
    return full.replace(/\b(?:xlink:)?href\s*=\s*(?:"[^"]*"|'[^']*')/i, `href="${inlined}"`);
  });

  // Rewrite internal chapter links to data attributes so the reader navigates cleanly inside the book.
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

  // Remove inline font-size/color/background styles that fight Light/Dark themes.
  html = html.replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");

  return html.trim();
}

/* ------------------------------------------------------------------ */
/* Main entry: parse an EPUB Buffer into a structured book payload     */
/* ------------------------------------------------------------------ */

function parseEpubBuffer(buf) {
  const zip = openZip(buf);

  // 1) Find OPF path via META-INF/container.xml (or fall back to first .opf in archive).
  const containerXml = zip.readText("META-INF/container.xml") || "";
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

  const opfXml = zip.readText(opfPath);
  if (!opfXml) throw new Error("Could not read EPUB package file");

  const title = extractTagText(opfXml, "title");
  const author = extractTagText(opfXml, "creator");

  // 2) Parse <manifest> items.
  const manifest = new Map();
  let navItemPath = null;
  let ncxItemPath = null;
  const itemRe = /<item\b([^>]*)\/?>/gi;
  let m;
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

  // 3) Parse <spine> reading order.
  const spineMatch = /<spine\b([^>]*)>([\s\S]*?)<\/spine>/i.exec(opfXml);
  if (spineMatch) {
    const spineAttrs = parseAttrs(spineMatch[1]);
    if (spineAttrs.toc && manifest.has(spineAttrs.toc) && !ncxItemPath) {
      ncxItemPath = manifest.get(spineAttrs.toc).href;
    }
  }
  const spineBody = spineMatch ? spineMatch[2] : opfXml;
  const spineItems = [];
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
    // Fallback: include all XHTML/HTML items in manifest order.
    for (const item of manifest.values()) {
      if (item.mediaType.includes("xhtml") || /\.(?:xhtml|html|htm)$/i.test(item.href)) {
        spineItems.push(item);
      }
    }
  }
  if (spineItems.length === 0) throw new Error("No readable chapters found in EPUB");

  const hrefToChapterIndex = new Map();
  spineItems.forEach((item, index) => {
    hrefToChapterIndex.set(item.href, index);
    hrefToChapterIndex.set(item.href.toLowerCase(), index);
  });

  // 4) Parse Table of Contents (prefer EPUB 3 nav, fall back to EPUB 2 NCX).
  let toc = [];
  if (navItemPath) {
    const navHtml = zip.readText(navItemPath);
    if (navHtml) toc = parseNavToc(navHtml, navItemPath, hrefToChapterIndex);
  }
  if (toc.length === 0 && ncxItemPath) {
    const ncxXml = zip.readText(ncxItemPath);
    if (ncxXml) toc = parseNcxToc(ncxXml, ncxItemPath, hrefToChapterIndex);
  }

  const tocTitleByChapter = new Map();
  for (const entry of toc) {
    if (entry.chapterIndex !== null && !tocTitleByChapter.has(entry.chapterIndex)) {
      tocTitleByChapter.set(entry.chapterIndex, entry.title);
    }
  }

  // 5) Extract & sanitize chapters with inline images.
  const dataUriCache = new Map();
  const chapters = spineItems.map((item, index) => {
    const rawHtml = zip.readText(item.href) || "";
    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(rawHtml);
    const docTitle = extractTagText(rawHtml, "title");
    const chapterTitle =
      tocTitleByChapter.get(index) ||
      (headingMatch ? stripTags(headingMatch[1]) : "") ||
      docTitle ||
      `Chapter ${index + 1}`;
    const html = sanitizeChapterHtml(rawHtml, item.href, zip, hrefToChapterIndex, dataUriCache);
    return {
      id: item.id,
      index,
      href: item.href,
      title: chapterTitle.slice(0, 120),
      html,
    };
  });

  return {
    title: title || "",
    author: author || "",
    chapters,
    toc,
  };
}

module.exports = { parseEpubBuffer };
