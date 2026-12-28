import { tr, isChinese } from "../lib/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { dayKey, monthGrid, shiftDay, WEEK } from "../lib/calendar";
import { PlanEditor } from "./PlanEditor";
import { docExcerpt } from "../lib/markdown";
import { useWorkspace } from "../store/useWorkspace";
import type { CalendarCard } from "../types";
import { Editable } from "./Editable";
import "./calendar.css";

const st = useWorkspace.getState;
const dateLabel = (d: Date) => d.toLocaleDateString(isChinese() ? "zh-CN" : "en-US", {
  year: "numeric", month: "long", day: "numeric", weekday: "long",
});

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
        <Editable className="card-title" value={card.title} placeholder={tr("Work calendar", "工作日历")} ariaLabel={tr("Calendar name", "日历名称")}
          singleLine onFocus={() => st().beginEdit()} onBlur={() => st().endEdit()}
          onCommit={(text) => st().updateCard(card.id, columnId, (c) => {
            if (c.type === "calendar") c.title = text;
          }, true)} />
        <button className="cal-today" onClick={() => setSelected(null)}>{tr("Today", "今天")}</button>
      </div>
      <div className="cal-month">
        <strong aria-live="polite">{active.toLocaleDateString(isChinese() ? "zh-CN" : "en-US", { month: "long", year: "numeric" })}</strong>
        <button aria-label={tr("Previous month", "上个月")} onClick={() => changeMonth(-1)}><ChevronLeft size={16} /></button>
        <button aria-label={tr("Next month", "下个月")} onClick={() => changeMonth(1)}><ChevronRight size={16} /></button>
      </div>
      <div className="cal-grid">
        {(isChinese() ? WEEK : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]).map((day) => <span key={day}>{day}</span>)}
        {monthGrid(active).map((date) => {
          const day = dayKey(date);
          const plan = card.plans[day]?.trim();
          const label = dateLabel(date);
          return (
            <button key={day} data-date={day} aria-label={label + (plan ? tr(", has a plan", "，已有安排") : "")}
              aria-current={day === now ? "date" : undefined} aria-pressed={key === day}
              className={`cal-day${date.getMonth() === month ? "" : " outside"}${plan ? " planned" : ""}`}
              title={plan ? label + "\n" + docExcerpt(plan, 100) : label + tr(" · Click to add a plan", " · 点击写安排")}
              onClick={() => showDay(date)}>
              <span>{date.getDate()}</span>
            </button>
          );
        })}
      </div>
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

interface EditorProps {
  card: CalendarCard;
  date: Date;
  onDate: (date: Date) => void;
  onClose: () => void;
}

function DayEditor({ card, date, onDate, onClose }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const status = useWorkspace((s) => s.saveStatus);
  const day = dayKey(date);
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

  return (
    <dialog className="day-editor" ref={dialog} aria-label={dateLabel(date) + tr(" plan", "的安排")}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void st().flushSave(); }
        if (mod && e.key === "Enter") { e.preventDefault(); onClose(); }
        if (mod && (e.key === "PageUp" || e.key === "PageDown")) {
          e.preventDefault();
          onDate(shiftDay(date, e.key === "PageUp" ? -1 : 1));
        }
      }}>
      <div className="plan-body">
        <header>
          <div>
            <small><CalendarDays size={14} />{card.title || tr("Work calendar", "工作日历")}</small>
            <h2>{dateLabel(date)}</h2>
          </div>
          <button aria-label={tr("Previous day", "前一天")} title={tr("Previous day (Ctrl + PageUp)", "前一天 (Ctrl + PageUp)")} onClick={() => onDate(shiftDay(date, -1))}><ChevronLeft size={16} /></button>
          <button aria-label={tr("Next day", "后一天")} title={tr("Next day (Ctrl + PageDown)", "后一天 (Ctrl + PageDown)")} onClick={() => onDate(shiftDay(date, 1))}><ChevronRight size={16} /></button>
          <button aria-label={tr("Close daily plan", "关闭日程")} onClick={onClose}><X size={17} /></button>
        </header>
        <PlanEditor key={day} initialValue={card.plans[day] ?? ""} day={day} cardId={card.id} />
        <footer>
          <span role="status" className={status === "error" ? "error" : ""}>
            {status === "error" ? tr("Could not save. Check folder permissions.", "保存失败，请检查文件夹权限") : status === "saving" ? tr("Saving…", "正在保存…") : tr("Saved automatically", "已自动保存")}
          </span>
          <button className="plan-finish" title="Ctrl + Enter" onClick={onClose}>{tr("Done", "完成")}</button>
        </footer>
      </div>
    </dialog>
  );
}
