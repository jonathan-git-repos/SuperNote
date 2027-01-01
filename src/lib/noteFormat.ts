/**
 * Lightweight rich-text helpers for canvas Note cards.
 *
 * Storage format in `NoteCard.body`:
 * - Plain text with `\n` line breaks, `\t` tab indentation, and inline `**bold**` markers.
 * - Backward-compatible with existing plain-text notes, JSON sync, and `noteText()`.
 */

export const NOTE_TAB = "\t";

interface TextRun {
  text: string;
  bold: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Parse a single line of note text into alternating plain and `**bold**` runs. */
export function parseNoteLine(line: string): TextRun[] {
  const runs: TextRun[] = [];
  let i = 0;
  let plainStart = 0;

  while (i < line.length) {
    if (line[i] === "*" && line[i + 1] === "*") {
      const closeIdx = line.indexOf("**", i + 2);
      if (closeIdx > i + 2) {
        const inner = line.slice(i + 2, closeIdx);
        // Require non-whitespace flanking and at least one non-asterisk character (CommonMark-style).
        if (!/^\s/.test(inner) && !/\s$/.test(inner) && inner.replace(/\*/g, "").length > 0) {
          if (i > plainStart) runs.push({ text: line.slice(plainStart, i), bold: false });
          runs.push({ text: inner, bold: true });
          i = closeIdx + 2;
          plainStart = i;
          continue;
        }
      }
    }
    i += 1;
  }

  if (plainStart < line.length) {
    runs.push({ text: line.slice(plainStart), bold: false });
  }
  return runs;
}

/** Convert canonical note text (`**bold**`, `\t`, `\n`) into safe WYSIWYG HTML. */
export function noteTextToHtml(text: string): string {
  if (!text) return "";
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return lines
    .map((line) =>
      parseNoteLine(line)
        .map((run) => (run.bold ? `<strong>${escapeHtml(run.text)}</strong>` : escapeHtml(run.text)))
        .join(""),
    )
    .join("\n");
}

const BLOCK_TAGS = new Set(["DIV", "P", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE"]);

function isBoldElement(el: HTMLElement): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === "B" || tag === "STRONG") return true;
  const weight = el.style?.fontWeight?.trim().toLowerCase();
  if (!weight) return false;
  if (weight === "bold" || weight === "bolder") return true;
  const num = Number(weight);
  return Number.isFinite(num) && num >= 600;
}

function isPlaceholderBrBlock(el: HTMLElement): boolean {
  if (el.childNodes.length !== 1) return false;
  const only = el.firstChild;
  return Boolean(only && only.nodeType === 1 && (only as HTMLElement).tagName.toUpperCase() === "BR");
}

/** Format a single line's runs back into canonical `**bold**` text (keeping leading/trailing tabs outside `**`). */
function serializeRuns(runs: TextRun[]): string {
  if (runs.length === 0) return "";
  const merged: TextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.bold === run.bold) prev.text += run.text;
    else merged.push({ text: run.text, bold: run.bold });
  }
  return merged
    .map((run) => {
      if (!run.bold) return run.text;
      // Do not wrap pure whitespace in `**...**`.
      if (run.text.trim().length === 0) return run.text;
      // Keep leading/trailing whitespace (including tabs) outside bold markers so `**core**`
      // always obeys non-whitespace flanking and `\t**title**` stays clean.
      const leadMatch = run.text.match(/^(\s+)/);
      const trailMatch = run.text.match(/(\s+)$/);
      const lead = leadMatch ? leadMatch[1] : "";
      const trail = trailMatch ? trailMatch[1] : "";
      const core = run.text.slice(lead.length, run.text.length - trail.length);
      if (!core) return run.text;
      return `${lead}**${core}**${trail}`;
    })
    .join("");
}

/**
 * Serialize a rich `contentEditable` Note DOM tree back into canonical note text (`**bold**`, `\t`, `\n`).
 */
export function serializeNoteElement(root: HTMLElement): string {
  const lines: TextRun[][] = [[]];

  const pushText = (raw: string, bold: boolean): void => {
    const cleaned = raw.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/\u200b/g, "");
    if (!cleaned) return;
    const parts = cleaned.split("\n");
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) lines.push([]);
      const part = parts[i];
      if (!part) continue;
      const line = lines[lines.length - 1];
      const prev = line[line.length - 1];
      if (prev && prev.bold === bold) prev.text += part;
      else line.push({ text: part, bold });
    }
  };

  const walkChildren = (parent: Node, bold: boolean): void => {
    let prevWasBlock = false;
    for (let i = 0; i < parent.childNodes.length; i += 1) {
      const child = parent.childNodes[i];
      if (child.nodeType === 3) {
        if (prevWasBlock && (child.nodeValue ?? "").length > 0) {
          lines.push([]);
          prevWasBlock = false;
        }
        pushText(child.nodeValue ?? "", bold);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (tag === "BR") {
        lines.push([]);
        prevWasBlock = false;
        continue;
      }
      if (BLOCK_TAGS.has(tag)) {
        if (prevWasBlock || lines[lines.length - 1].length > 0) {
          lines.push([]);
        }
        if (!isPlaceholderBrBlock(el)) {
          walkChildren(el, bold || isBoldElement(el));
        }
        prevWasBlock = true;
        continue;
      }
      if (prevWasBlock) {
        lines.push([]);
        prevWasBlock = false;
      }
      walkChildren(el, bold || isBoldElement(el));
    }
  };

  walkChildren(root, false);
  return lines.map(serializeRuns).join("\n").replace(/\n+$/g, "");
}

interface DomPos {
  node: Node;
  offset: number;
}

function compareDomPos(a: DomPos, b: DomPos): number {
  const r1 = document.createRange();
  r1.setStart(a.node, a.offset);
  r1.collapse(true);
  const r2 = document.createRange();
  r2.setStart(b.node, b.offset);
  r2.collapse(true);
  return r1.compareBoundaryPoints(Range.START_TO_START, r2);
}

/** Find the DOM boundary where each visual line inside `root` starts. */
function findLineStarts(root: HTMLElement): DomPos[] {
  const starts: DomPos[] = [];
  let needNewLine = true;
  let endedWithBlock = false;

  const visit = (parent: Node): void => {
    for (let i = 0; i < parent.childNodes.length; i += 1) {
      const child = parent.childNodes[i];
      if (child.nodeType === 3) {
        const text = child.nodeValue ?? "";
        if (needNewLine) {
          starts.push({ node: child, offset: 0 });
          needNewLine = false;
          endedWithBlock = false;
        }
        for (let idx = 0; idx < text.length; idx += 1) {
          if (text[idx] === "\n") {
            if (idx + 1 < text.length) {
              starts.push({ node: child, offset: idx + 1 });
              needNewLine = false;
              endedWithBlock = false;
            } else {
              needNewLine = true;
              endedWithBlock = false;
            }
          }
        }
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (tag === "BR") {
        if (needNewLine) {
          starts.push({ node: parent, offset: i });
        }
        needNewLine = true;
        endedWithBlock = false;
        continue;
      }
      if (BLOCK_TAGS.has(tag)) {
        starts.push({ node: el, offset: 0 });
        if (!isPlaceholderBrBlock(el)) {
          needNewLine = false;
          endedWithBlock = false;
          visit(el);
        }
        needNewLine = true;
        endedWithBlock = true;
        continue;
      }
      if (needNewLine) {
        starts.push({ node: parent, offset: i });
        needNewLine = false;
        endedWithBlock = false;
      }
      visit(el);
    }
  };

  visit(root);
  if (starts.length === 0) {
    starts.push({ node: root, offset: 0 });
  } else if (needNewLine && !endedWithBlock) {
    starts.push({ node: root, offset: root.childNodes.length });
  }
  return starts;
}

/** Find the first non-empty Text node at or after `start` on the same visual line. */
function findFirstTextOnLine(root: HTMLElement, start: DomPos): { node: Text; offset: number } | null {
  if (start.node.nodeType === 3) {
    const text = start.node as Text;
    const val = text.nodeValue ?? "";
    if (start.offset < val.length) {
      if (val[start.offset] === "\n") return null;
      return { node: text, offset: start.offset };
    }
  }

  // Walk forward in document order from `start` until a Text node, `<br>`, or block boundary.
  const startRange = document.createRange();
  startRange.setStart(start.node, start.offset);
  startRange.collapse(true);

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    const nodeRange = document.createRange();
    if (node.nodeType === 3) {
      nodeRange.setStart(node, 0);
      nodeRange.collapse(true);
      if (nodeRange.compareBoundaryPoints(Range.START_TO_START, startRange) >= 0) {
        const val = node.nodeValue ?? "";
        if (val.length > 0) {
          if (val[0] === "\n") return null;
          return { node: node as Text, offset: 0 };
        }
      }
    } else if (node.nodeType === 1) {
      const el = node as HTMLElement;
      const tag = el.tagName.toUpperCase();
      nodeRange.setStartBefore(el);
      nodeRange.collapse(true);
      const cmp = nodeRange.compareBoundaryPoints(Range.START_TO_START, startRange);
      if (cmp >= 0 && tag === "BR") return null;
      if (cmp > 0 && BLOCK_TAGS.has(tag)) return null;
    }
    node = walker.nextNode();
  }
  return null;
}

/**
 * Handle Tab / Shift+Tab / Indent / Outdent inside a rich Note `contentEditable` element.
 * - `mode === "tab"` with collapsed caret inserts `\t` at the caret.
 * - `mode === "tab"` with a selection, or `mode === "indent"`, indents every touched line with `\t`.
 * - `mode === "outdent"` removes one leading `\t` (or up to 4 leading spaces) from every touched line.
 */
export function applyNoteIndent(root: HTMLElement, mode: "tab" | "indent" | "outdent"): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;

  if (mode === "tab" && range.collapsed) {
    const inserted =
      typeof document.execCommand === "function" && document.execCommand("insertText", false, NOTE_TAB);
    if (!inserted) {
      const tabNode = document.createTextNode(NOTE_TAB);
      range.insertNode(tabNode);
      range.setStartAfter(tabNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return true;
  }

  const starts = findLineStarts(root);
  if (starts.length === 0) return false;

  const selStart: DomPos = { node: range.startContainer, offset: range.startOffset };
  const selEnd: DomPos = { node: range.endContainer, offset: range.endOffset };

  let startLine = 0;
  for (let i = 0; i < starts.length; i += 1) {
    if (compareDomPos(starts[i], selStart) <= 0) startLine = i;
    else break;
  }

  let endLine = startLine;
  for (let i = startLine; i < starts.length; i += 1) {
    const cmp = compareDomPos(starts[i], selEnd);
    if (cmp < 0 || (cmp === 0 && (range.collapsed || i === startLine))) endLine = i;
    else break;
  }

  // Track selection endpoints across bottom-up DOM mutations.
  let nextStartNode = range.startContainer;
  let nextStartOffset = range.startOffset;
  let nextEndNode = range.endContainer;
  let nextEndOffset = range.endOffset;
  let changed = false;

  if (mode === "outdent") {
    for (let i = endLine; i >= startLine; i -= 1) {
      const hit = findFirstTextOnLine(root, starts[i]);
      if (!hit) continue;
      const tail = (hit.node.nodeValue ?? "").slice(hit.offset);
      let removeLen = 0;
      if (tail.startsWith(NOTE_TAB)) removeLen = 1;
      else {
        const spaceMatch = tail.match(/^ {1,4}/);
        if (spaceMatch) removeLen = spaceMatch[0].length;
      }
      if (removeLen === 0) continue;

      hit.node.deleteData(hit.offset, removeLen);
      changed = true;

      if (nextStartNode === hit.node && nextStartOffset > hit.offset) {
        nextStartOffset -= Math.min(removeLen, nextStartOffset - hit.offset);
      }
      if (nextEndNode === hit.node && nextEndOffset > hit.offset) {
        nextEndOffset -= Math.min(removeLen, nextEndOffset - hit.offset);
      }
    }
  } else {
    for (let i = endLine; i >= startLine; i -= 1) {
      const pos = starts[i];
      if (pos.node.nodeType === 3) {
        const textNode = pos.node as Text;
        textNode.insertData(pos.offset, NOTE_TAB);
        changed = true;
        if (nextStartNode === textNode && nextStartOffset >= pos.offset) {
          nextStartOffset += NOTE_TAB.length;
        }
        if (nextEndNode === textNode && nextEndOffset >= pos.offset) {
          nextEndOffset += NOTE_TAB.length;
        }
      } else {
        const tabNode = document.createTextNode(NOTE_TAB);
        const refNode = pos.node.childNodes[pos.offset] ?? null;
        pos.node.insertBefore(tabNode, refNode);
        changed = true;
        if (nextStartNode === pos.node && nextStartOffset >= pos.offset) {
          nextStartOffset += 1;
        }
        if (nextEndNode === pos.node && nextEndOffset >= pos.offset) {
          nextEndOffset += 1;
        }
      }
    }
  }

  try {
    const restored = document.createRange();
    restored.setStart(nextStartNode, nextStartOffset);
    restored.setEnd(nextEndNode, nextEndOffset);
    selection.removeAllRanges();
    selection.addRange(restored);
  } catch {
    /* ignore if selection could not be restored */
  }
  return changed;
}

/** Check whether the current caret/selection inside `root` is bold. */
export function isNoteSelectionBold(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) return false;
  try {
    if (typeof document.queryCommandState === "function" && document.queryCommandState("bold")) {
      return true;
    }
  } catch {
    /* ignore */
  }
  let cur: Node | null = selection.anchorNode;
  while (cur && cur !== root) {
    if (cur.nodeType === 1 && isBoldElement(cur as HTMLElement)) return true;
    cur = cur.parentNode;
  }
  return false;
}
