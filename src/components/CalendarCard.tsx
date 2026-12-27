import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bold, CalendarDays, CheckSquare, ChevronLeft, ChevronRight, Heading2, List, PencilLine, X } from "lucide-react";
import { dayKey, monthGrid, nextListItem, renderPlan, shiftDay, toggleTask, WEEK } from "../lib/calendar";
import { docExcerpt } from "../lib/markdown";
import { useWorkspace } from "../store/useWorkspace";
import type { CalendarCard } from "../types";
import { Editable } from "./Editable";
import "./calendar.css";

const st = useWorkspace.getState;
const shortDate = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日`;
const dateLabel = (d: Date) => `${d.getFullYear()}年${shortDate(d)} 星期${WEEK[(d.getDay() + 6) % 7]}`;

export function CalendarCardView({ card, columnId }: { card: CalendarCard; columnId?: string }) {
  const [today, setToday] = useState(() => new Date());
  const [selected, setSelected] = useState<Date | null>(null);
  const [open, setOpen] = useState(false);
  const active = selected ?? today;
  const key = dayKey(active);
  const now = dayKey(today);
  const month = active.getMonth();

  useEffect(() => {
    const refresh = () => {
      const date = new Date();
      setToday((prev) => dayKey(prev) === dayKey(date) ? prev : date);
    };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const showDay = (date: Date) => {
    setSelected(date);
    setOpen(true);
  };
  const changeMonth = (step: number) => {
    const date = new Date(active.getFullYear(), month + step, 1, 12);
    setSelected(dayKey(date).slice(0, 7) === now.slice(0, 7) ? null : date);
  };

  return (
    <>
      <div className="cal-head">
        <CalendarDays size={17} />
        <Editable className="card-title" value={card.title} placeholder="工作日历" ariaLabel="日历名称"
          singleLine onFocus={() => st().beginEdit()} onBlur={() => st().endEdit()}
          onCommit={(text) => st().updateCard(card.id, columnId, (c) => {
            if (c.type === "calendar") c.title = text;
          }, true)} />
        <button className="cal-today" onClick={() => setSelected(null)}>今天</button>
      </div>
      <div className="cal-month">
        <strong aria-live="polite">{active.getFullYear()}年 {month + 1}月</strong>
        <button aria-label="上个月" onClick={() => changeMonth(-1)}><ChevronLeft size={16} /></button>
        <button aria-label="下个月" onClick={() => changeMonth(1)}><ChevronRight size={16} /></button>
      </div>
      <div className="cal-grid">
        {WEEK.map((day) => <span key={day}>{day}</span>)}
        {monthGrid(active).map((date) => {
          const day = dayKey(date);
          const plan = card.plans[day]?.trim();
          const label = dateLabel(date);
          return (
            <button key={day} data-date={day} aria-label={label + (plan ? "，已有安排" : "")}
              aria-current={day === now ? "date" : undefined} aria-pressed={key === day}
              className={`cal-day${date.getMonth() === month ? "" : " outside"}${plan ? " planned" : ""}`}
              title={plan ? label + "\n" + docExcerpt(plan, 100) : label + " · 点击写安排"}
              onClick={() => showDay(date)}>
              <span>{date.getDate()}</span>
            </button>
          );
        })}
      </div>
      <button className="cal-summary" onClick={() => showDay(active)}>
        <b>{key === now ? "今天" : shortDate(active)}</b>
        <span>{docExcerpt(card.plans[key] ?? "", 60) || "写下当天安排"}</span>
        <PencilLine size={14} />
      </button>
      {open && createPortal(
        <DayEditor card={card} date={active} onDate={setSelected} onClose={() => {
          setOpen(false);
          if (key === now) setSelected(null);
          void st().flushSave();
        }} />, document.body,
      )}
    </>
  );
}

const tools = [
  { label: "标题", prefix: "## ", icon: Heading2 },
  { label: "加粗", prefix: "**", icon: Bold },
  { label: "列表", prefix: "- ", icon: List },
  { label: "待办", prefix: "- [ ] ", icon: CheckSquare },
];

interface EditorProps {
  card: CalendarCard;
  date: Date;
  onDate: (date: Date) => void;
  onClose: () => void;
}

function DayEditor({ card, date, onDate, onClose }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const status = useWorkspace((s) => s.saveStatus);
  const day = dayKey(date);
  const text = card.plans[day] ?? "";
  const update = (value: string) => st().updateDayPlan(card.id, day, value);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  // The dialog stays open across day changes, but each day is a separate undo step.
  useLayoutEffect(() => {
    st().beginEdit();
    return () => st().endEdit();
  }, [day]);
  useLayoutEffect(() => {
    const el = input.current;
    if (!preview && el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [day, preview]);

  function replaceSelection(el: HTMLTextAreaElement, added: string) {
    // Chromium keeps insertText in the textarea's native undo stack.
    if (!document.execCommand(added ? "insertText" : "delete", false, added)) {
      el.setRangeText(added, el.selectionStart, el.selectionEnd, "end");
      update(el.value);
    }
  }

  function insert(prefix: string) {
    const el = input.current;
    if (!el) return;
    el.focus();
    let start = el.selectionStart;
    const end = el.selectionEnd;
    const bold = prefix === "**";
    if (!bold) start = text.slice(0, start).lastIndexOf("\n") + 1;
    const selected = text.slice(start, end);
    const added = bold ? "**" + selected + "**" : selected.split("\n").map((s) => prefix + s).join("\n");
    el.setSelectionRange(start, end);
    replaceSelection(el, added);
    if (bold) el.setSelectionRange(start + 2, end + 2);
  }

  return (
    <dialog className="day-editor" ref={dialog} aria-label={dateLabel(date) + "的安排"}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.ctrlKey && e.key.toLowerCase() === "s") { e.preventDefault(); void st().flushSave(); }
        if (e.ctrlKey && e.key === "Enter") { e.preventDefault(); onClose(); }
        if (e.ctrlKey && e.key.toLowerCase() === "b" && !preview) { e.preventDefault(); insert("**"); }
      }}>
      <div className="plan-body">
        <header>
          <div>
            <small><CalendarDays size={14} />{card.title || "工作日历"}</small>
            <h2>{dateLabel(date)}</h2>
          </div>
          <button aria-label="前一天" onClick={() => onDate(shiftDay(date, -1))}><ChevronLeft size={16} /></button>
          <button aria-label="后一天" onClick={() => onDate(shiftDay(date, 1))}><ChevronRight size={16} /></button>
          <button aria-label="关闭日程" onClick={onClose}><X size={17} /></button>
        </header>
        <div className="plan-tools">
          {tools.map(({ label, prefix, icon: Icon }) => (
            <button key={label} aria-label={label} title={label} disabled={preview}
              onMouseDown={(e) => e.preventDefault()} onClick={() => insert(prefix)}><Icon size={16} /></button>
          ))}
          <div className="plan-tabs">
            <button aria-pressed={!preview} onClick={() => setPreview(false)}>编辑</button>
            <button aria-pressed={preview} onClick={() => setPreview(true)}>预览</button>
          </div>
        </div>
        <textarea key={day} ref={input} hidden={preview} value={text} spellCheck={false}
          aria-label="当天安排" placeholder="写下今天的工作安排…"
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.ctrlKey || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
            const el = e.currentTarget;
            const pos = el.selectionStart;
            if (pos !== el.selectionEnd || (pos < text.length && text[pos] !== "\n")) return;
            const start = text.slice(0, pos).lastIndexOf("\n") + 1;
            const continuation = nextListItem(text.slice(start, pos));
            if (continuation === null) return;
            e.preventDefault();
            if (!continuation) el.setSelectionRange(start, pos);
            replaceSelection(el, continuation);
          }}
          onChange={(e) => update(e.currentTarget.value)} />
        {preview && (
          <div key={"preview-" + day} className="plan-preview" onClick={(e) => {
            const target = e.target;
            if (target instanceof HTMLInputElement && target.dataset.line) {
              update(toggleTask(text, Number(target.dataset.line)));
            }
          }} dangerouslySetInnerHTML={{ __html: renderPlan(text) || "<p>当天还没有安排</p>" }} />
        )}
        <footer>
          <span role="status" className={status === "error" ? "error" : ""}>
            {status === "error" ? "保存失败，请检查文件夹权限" : status === "saving" ? "正在保存…" : "已自动保存"}
          </span>
          <button className="plan-finish" title="Ctrl + Enter" onClick={onClose}>完成</button>
        </footer>
      </div>
    </dialog>
  );
}
