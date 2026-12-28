import { tr } from "../lib/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { Bold, CheckSquare, Heading2, List, ListOrdered } from "lucide-react";
import {
  Editor, commandsCtx, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, rootCtx,
} from "@milkdown/kit/core";
import {
  commonmark, toggleBulletListCommand, toggleOrderedListCommand, toggleStrongCommand, wrapInHeadingCommand,
} from "@milkdown/kit/preset/commonmark";
import {
  getGfmFormat, gfm, taskCheckboxPlugin, toggleTaskListCommand, type GfmFormat,
} from "@milkdown/kit/preset/gfm";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { history } from "@milkdown/kit/plugin/history";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { $prose, getMarkdown } from "@milkdown/kit/utils";
import { useWorkspace } from "../store/useWorkspace";

const tools = [
  { id: "heading", get label() { return tr("Heading", "标题"); }, icon: Heading2, shortcut: "Ctrl + 2", code: "Digit2" },
  { id: "bold", get label() { return tr("Bold", "加粗"); }, icon: Bold, shortcut: "Ctrl + B", code: "KeyB" },
  { id: "bullet", get label() { return tr("List", "列表"); }, icon: List, shortcut: "Ctrl + Shift + 8", code: "Digit8" },
  { id: "ordered", get label() { return tr("Numbered list", "编号列表"); }, icon: ListOrdered, shortcut: "Ctrl + Shift + 7", code: "Digit7" },
  { id: "task", get label() { return tr("To-do", "待办"); }, icon: CheckSquare, shortcut: "Ctrl + Shift + 9", code: "Digit9" },
] as const;

type Tool = (typeof tools)[number]["id"];

function applyTool(editor: Editor, tool: Tool) {
  editor.action((ctx) => {
    const commands = ctx.get(commandsCtx);
    switch (tool) {
      case "heading": commands.call(wrapInHeadingCommand.key, getGfmFormat(ctx).headingLevel === 2 ? 0 : 2); break;
      case "bold": commands.call(toggleStrongCommand.key); break;
      case "bullet": commands.call(toggleBulletListCommand.key); break;
      case "ordered": commands.call(toggleOrderedListCommand.key); break;
      case "task": commands.call(toggleTaskListCommand.key); break;
    }
    ctx.get(editorViewCtx).focus();
  });
}

interface PlanProps {
  cardId: string;
  day: string;
  initialValue: string;
}

// The parent keys this editor by date. Keep the live selection and undo history
// in ProseMirror while persisting each document change in the board's existing format.
export function PlanEditor({ cardId, day, initialValue }: PlanProps) {
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<Editor | null>(null);
  const initial = useRef(initialValue);
  const [format, setFormat] = useState<GfmFormat>();
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const host = document.createElement("div");
    root.current!.appendChild(host);
    let disposed = false;
    const editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, host);
        ctx.set(defaultValueCtx, initial.current);
        ctx.set(editorViewOptionsCtx, {
          attributes: { "aria-label": tr("Daily plan", "当天安排"), spellcheck: "false" },
          handleKeyDown: (_, event) => {
            if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return false;
            const tool = tools.find((item) =>
              item.code === event.code && item.shortcut.includes("Shift") === event.shiftKey);
            if (!tool) return false;
            applyTool(editor, tool.id);
            return true;
          },
        });
      })
      .use(commonmark)
      .use(gfm)
      .use(taskCheckboxPlugin)
      .use(history)
      .use(clipboard)
      .use($prose((ctx) => new Plugin({
        view: () => ({
          update(view, previous) {
            if (disposed || current.current !== editor) return;
            setFormat(getGfmFormat(ctx, view.state));
            if (previous.doc.eq(view.state.doc)) return;
            const markdown = getMarkdown()(ctx);
            useWorkspace.getState().updateDayPlan(cardId, day, markdown.trim() ? markdown : "");
          },
        }),
      })));

    void editor.create().then(() => {
      if (disposed) return editor.destroy();
      current.current = editor;
      const view = editor.ctx.get(editorViewCtx);
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
      view.focus();
      setFormat(getGfmFormat(editor.ctx));
    }).catch((error) => {
      if (!disposed) {
        console.error(tr("Could not load the plan", "无法加载当天安排"), error);
        setFailed(true);
      }
    });

    return () => {
      disposed = true;
      host.remove();
      if (current.current === editor) {
        current.current = null;
        void editor.destroy();
      }
    };
  }, [cardId, day]);

  return (
    <>
      <div className="plan-tools" role="group" aria-label={tr("Plan formatting", "日程排版")}>
        {tools.map(({ id, label, shortcut, icon: Icon }) => (
          <button key={id} aria-label={label} title={label + " (" + shortcut + ")"} disabled={!format}
            aria-pressed={id === "heading" ? format?.headingLevel === 2 : id === "bold" ? !!format?.strong : format?.list === id}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => current.current && applyTool(current.current, id)}>
            <Icon size={16} />
          </button>
        ))}
      </div>
      <div className="plan-rich" ref={root}>
        {failed && <div role="alert" className="plan-error">{tr("Could not open the plan. Close it and try again.", "无法打开当天安排，请关闭后重试。")}</div>}
      </div>
    </>
  );
}
