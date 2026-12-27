import MarkdownIt from "markdown-it";

export const WEEK = ["一", "二", "三", "四", "五", "六", "日"];

const pad = (n: number) => String(n).padStart(2, "0");

// Calendar days are local dates. Avoid UTC conversions and fixed 24-hour steps across DST.
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shiftDay(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount, 12);
}

export function monthGrid(date: Date): Date[] {
  const first = new Date(date.getFullYear(), date.getMonth(), 1, 12);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => shiftDay(first, i - offset));
}

/** Continue a list at the end of a line. An empty bullet ends the list. */
export function nextListItem(line: string): string | null {
  const match = /^(\s*[-*+] +)(\[[ xX]\] +)?(.*)$/.exec(line);
  if (!match) return null;
  if (!match[3].trim()) return "";
  return "\n" + match[1] + (match[2] ? "[ ] " : "");
}

const md = new MarkdownIt({ html: false, breaks: true }).disable("image");
md.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
  tokens[i].attrSet("target", "_blank");
  tokens[i].attrSet("rel", "noopener noreferrer");
  return renderer.renderToken(tokens, i, options);
};

// Only decorate actual Markdown list items. Source line numbers let the preview
// change a single checkbox without reserializing the user's other Markdown.
const task = /^(\s*[-+*]\s+\[)([ xX])(\](?:\s|$))/;
md.core.ruler.after("inline", "plan_tasks", (state) => {
  const lines = state.src.split("\n");
  state.tokens.forEach((token, i) => {
    if (token.type !== "list_item_open" || !token.map) return;
    const line = token.map[0];
    const match = task.exec(lines[line]);
    const inline = state.tokens[i + 2];
    const start = inline?.children?.[0];
    if (!match || inline.type !== "inline" || start?.type !== "text") return;
    const checked = match[2] !== " ";
    token.attrSet("class", checked ? "plan-task done" : "plan-task");
    start.content = start.content.replace(/^\[[ xX]\]\s*/, "");
    const box = new state.Token("html_inline", "", 0);
    box.content = `<input type="checkbox" aria-label="完成待办" data-line="${line}"${checked ? " checked" : ""}>`;
    inline.children?.unshift(box);
  });
});

export function renderPlan(text: string): string {
  return md.render(text);
}

export function toggleTask(text: string, line: number): string {
  const lines = text.split("\n");
  if (!Number.isInteger(line) || line < 0 || line >= lines.length) return text;
  lines[line] = lines[line].replace(task, (_, before, mark, after) => before + (mark === " " ? "x" : " ") + after);
  return lines.join("\n");
}
