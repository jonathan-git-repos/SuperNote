import { tr, isChinese } from "./i18n";
import MarkdownIt from "markdown-it";
import type { Env, MarkdownIt as MarkdownItInstance, RendererRule, StateInline, Token } from "markdown-it";
import katex from "katex";

/**
 * Long-form note rendering: Markdown (markdown-it, raw HTML disabled) + KaTeX math + workspace images.
 *
 * Images
 *   ![说明](asset:img_abc123.png)
 * are resolved to the data URL of the file stored in the workspace `assets/` folder. A bare asset
 * filename (`![说明](img_abc123.png)`) also works.
 *
 * Math (rendered by KaTeX, so it works offline and looks like a proper typeset formula)
 *   inline:  $E = mc^2$      or \(a^2 + b^2 = c^2\)
 *   display: $$ \int_0^1 x^2\,dx = \frac{1}{3} $$   or \[ ... \]
 */

export const ASSET_SCHEME = "asset:";

export type DocAssetMap = Record<string, string | null | undefined>;

type DocEnv = Env & { assets?: DocAssetMap };

const IMAGE_FILE_RE = /^img_[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/;
const RELATIVE_ASSET_RE = /^(?:(?:\.\.\/)+|\.\/)?assets\/(img_[A-Za-z0-9_-]+\.[A-Za-z0-9]+)$/i;

/** Extract the workspace asset filename referenced by an image src, or null for normal URLs. */
export function assetNameFromSrc(src: string): string | null {
  let value = String(src || "").trim();
  if (!value) return null;
  try {
    value = decodeURIComponent(value);
  } catch {
    /* keep the raw value when it is not valid percent-encoding */
  }
  if (/^asset:\/\//i.test(value)) return value.slice(8) || null;
  if (/^asset:/i.test(value)) return value.slice(6) || null;
  const relMatch = RELATIVE_ASSET_RE.exec(value.replace(/\\/g, "/"));
  if (relMatch) return relMatch[1];
  if (IMAGE_FILE_RE.test(value)) return value;
  return null;
}

export const assetMarkdown = (asset: string, alt = ""): string => `![${alt.replace(/[[\]]/g, "")}](${ASSET_SCHEME}${asset})`;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function placeholderDataUrl(text: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="220" viewBox="0 0 720 220">` +
    `<rect width="720" height="220" rx="14" fill="#23241e"/>` +
    `<rect x="1.5" y="1.5" width="717" height="217" rx="12.5" fill="none" stroke="#3d3e35" stroke-width="2" stroke-dasharray="7 7"/>` +
    `<text x="360" y="117" text-anchor="middle" font-family="Segoe UI, PingFang SC, Microsoft YaHei, sans-serif" font-size="18" fill="#9a9b93">${escapeXml(text)}</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Inline SVG placeholder shown when a note references an image asset that cannot be loaded. */
export function docAssetPlaceholder(text: string): string {
  return placeholderDataUrl(text);
}

function renderMath(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "htmlAndMathml",
    });
  } catch (error) {
    return `<code class="doc-math-error" title="${escapeXml(error instanceof Error ? error.message : String(error))}">${escapeXml(tex)}</code>`;
  }
}

function isEscaped(src: string, pos: number): boolean {
  let slashes = 0;
  for (let i = pos - 1; i >= 0 && src.charCodeAt(i) === 0x5c; i -= 1) slashes += 1;
  return slashes % 2 === 1;
}

function findClosing(src: string, needle: string, from: number, max: number): number {
  let at = src.indexOf(needle, from);
  while (at >= 0 && at + needle.length <= max) {
    if (!isEscaped(src, at)) return at;
    at = src.indexOf(needle, at + 1);
  }
  return -1;
}

function pushMath(state: StateInline, content: string, display: boolean): void {
  const token = state.push(display ? "math_display_inline" : "math_inline", "span", 0);
  token.content = content;
  token.markup = display ? "$$" : "$";
}

/** Inline rules for `$...$`, `$$...$$`, `\(...\)` and `\[...\]` (runs before emphasis / escapes). */
function mathInlineRule(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const pos = state.pos;
  const max = state.posMax;
  const ch = src.charCodeAt(pos);

  if (ch === 0x24 /* $ */) {
    if (src.charCodeAt(pos + 1) === 0x24) {
      // $$ ... $$ display math (may span lines until the closing $$)
      const close = findClosing(src, "$$", pos + 2, max);
      if (close < 0) return false;
      const content = src.slice(pos + 2, close).trim();
      if (!content) return false;
      if (!silent) pushMath(state, content, true);
      state.pos = close + 2;
      return true;
    }
    // $ ... $ inline math: opening $ must not be followed by whitespace; closing $ must not be
    // preceded by whitespace or followed by a digit (so prices like "$5 and $10" stay plain text).
    if (pos + 1 >= max || /\s/.test(src[pos + 1])) return false;
    let j = pos + 1;
    while (j < max) {
      const c = src[j];
      if (c === "\n" && src[j + 1] === "\n") break; // never cross a blank line
      if (c === "$" && !isEscaped(src, j)) {
        const prev = src[j - 1];
        const next = src[j + 1];
        if (!/\s/.test(prev) && !(next && /\d/.test(next))) {
          const content = src.slice(pos + 1, j);
          if (content.trim()) {
            if (!silent) pushMath(state, content, false);
            state.pos = j + 1;
            return true;
          }
        }
      }
      j += 1;
    }
    return false;
  }

  if (ch === 0x5c /* \ */ && pos + 1 < max) {
    const next = src[pos + 1];
    if (next === "(") {
      const close = findClosing(src, "\\)", pos + 2, max);
      if (close < 0) return false;
      const content = src.slice(pos + 2, close);
      if (!content.trim()) return false;
      if (!silent) pushMath(state, content, false);
      state.pos = close + 2;
      return true;
    }
    if (next === "[") {
      const close = findClosing(src, "\\]", pos + 2, max);
      if (close < 0) return false;
      const content = src.slice(pos + 2, close);
      if (!content.trim()) return false;
      if (!silent) pushMath(state, content, true);
      state.pos = close + 2;
      return true;
    }
  }
  return false;
}

function createMarkdown(): MarkdownItInstance {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    typographer: false,
  });

  md.inline.ruler.before("escape", "doc_math_inline", mathInlineRule);

  md.renderer.rules.math_inline = (tokens: Token[], idx: number): string => renderMath(tokens[idx].content, false);
  md.renderer.rules.math_display_inline = (tokens: Token[], idx: number): string =>
    `<span class="doc-math-display">${renderMath(tokens[idx].content, true)}</span>`;

  const defaultImageRule: RendererRule =
    md.renderer.rules.image ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.image = (tokens, idx, options, env, self): string => {
    const token = tokens[idx];
    const rawSrc = token.attrGet("src");
    const src = rawSrc === null ? "" : String(rawSrc);
    const asset = assetNameFromSrc(src);
    if (asset) {
      const assets = (env as DocEnv | undefined)?.assets;
      const value = assets ? assets[asset] : undefined;
      if (typeof value === "string") token.attrSet("src", value);
      else token.attrSet("src", placeholderDataUrl(value === null ? (isChinese() ? `图片找不到：${asset}` : `Image not found: ${asset}`) : tr("Loading image…", "正在载入图片…")));
      token.attrSet("data-asset", asset);
    }
    token.attrSet("loading", "lazy");
    token.attrSet("draggable", "false");
    return defaultImageRule(tokens, idx, options, env, self);
  };

  const defaultLinkOpen: RendererRule =
    md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self): string => {
    const href = String(tokens[idx].attrGet("href") ?? "");
    if (!href.startsWith("#pdf=") && !href.startsWith("#file=")) {
      tokens[idx].attrSet("target", "_blank");
      tokens[idx].attrSet("rel", "noopener noreferrer");
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  return md;
}

const md = createMarkdown();

/** Render Markdown to HTML with KaTeX formulas and resolved workspace images. */
export function renderMarkdown(markdown: string, assets?: DocAssetMap): string {
  const env: DocEnv = { assets };
  return md.render(markdown || "", env);
}

/** All workspace asset filenames referenced by images in this Markdown. */
export function extractDocAssets(markdown: string): string[] {
  const found = new Set<string>();
  if (!markdown) return [];
  try {
    const tokens = md.parse(markdown, {});
    const visit = (list: Token[]): void => {
      for (const token of list) {
        if (token.type === "image") {
          const src = token.attrGet("src");
          const asset = assetNameFromSrc(src === null ? "" : String(src));
          if (asset) found.add(asset);
        }
        if (token.children && token.children.length > 0) visit(token.children);
      }
    };
    visit(tokens);
  } catch {
    /* malformed markdown never blocks the editor: fall back to no assets */
  }
  return Array.from(found);
}

/** Plain-text excerpt of a Markdown document for its card on the canvas. */
export function docExcerpt(markdown: string, maxLength = 200): string {
  const text = String(markdown || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\$\$([\s\S]*?)\$\$/g, " $1 ")
    .replace(/\\\[([\s\S]*?)\\\]/g, " $1 ")
    .replace(/\$([^$\n]+)\$/g, " $1 ")
    .replace(/\\\(([\s\S]*?)\\\)/g, " $1 ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, " ")
    .replace(/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/[*_~#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}…` : text;
}

/** Number of non-whitespace characters in a note (shown in the editor header). */
export function docCharCount(markdown: string): number {
  return String(markdown || "").replace(/\s+/g, "").length;
}

export interface DocHeading {
  level: number;
  text: string;
  /** Zero-based order among all rendered H1-H4 headings in the document. */
  index: number;
}

/**
 * Extract H1–H4 headings from Markdown using markdown-it's tokenizer so `#` inside fenced code
 * blocks is never mistaken for a heading. Used to power the live outline sidebar in DocPage.
 */
export function extractDocHeadings(markdown: string): DocHeading[] {
  if (!markdown) return [];
  const headings: DocHeading[] = [];
  try {
    const tokens = md.parse(markdown, {});
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.type !== "heading_open") continue;
      const level = Number(tok.tag.slice(1));
      if (!Number.isFinite(level) || level < 1 || level > 4) continue;
      const inline = tokens[i + 1];
      const text = inline && inline.type === "inline" ? inline.content.replace(/[*_`~]/g, "").trim() : "";
      if (text) headings.push({ level, text, index: headings.length });
    }
  } catch {
    /* ignore malformed markdown */
  }
  return headings;
}

/** Estimated reading time in minutes (roughly 380 CJK chars / min). */
export function estimateReadMinutes(chars: number): number {
  if (chars <= 0) return 0;
  return Math.max(1, Math.round(chars / 380));
}
