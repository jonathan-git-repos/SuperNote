import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties } from "react";

interface EditableProps {
  value: string;
  onCommit: (value: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onEnter?: () => void;
  singleLine?: boolean;
  className?: string;
  placeholder?: string;
  style?: CSSProperties;
  ariaLabel?: string;
  spellCheck?: boolean;
  editable?: boolean;
  onDoubleClick?: () => void;
}

export function readEditableText(el: HTMLElement): string {
  return (el.innerText ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/\n+$/g, "");
}

export function placeCaretAtEnd(el: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function insertPlainText(el: HTMLElement, text: string): void {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !el.contains(selection.anchorNode)) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Uncontrolled contenteditable field. The DOM owns the caret while typing; the store is only
 * updated on blur, which keeps typing smooth and makes each edit one undo step.
 */
export const Editable = forwardRef<HTMLDivElement, EditableProps>(function Editable(
  { value, onCommit, onFocus, onBlur, onEnter, singleLine, className = "", placeholder, style, ariaLabel, spellCheck = false, editable = true, onDoubleClick },
  ref,
) {
  const innerRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => innerRef.current as HTMLDivElement);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    if (document.activeElement === el) return;
    if (el.textContent !== value) el.textContent = value;
  }, [value]);

  useEffect(() => {
    const el = innerRef.current;
    if (el && el.textContent === null) el.textContent = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={innerRef}
      className={`editable ${className}`.trim()}
      contentEditable={editable}
      onDoubleClick={onDoubleClick}
      suppressContentEditableWarning
      spellCheck={spellCheck}
      role="textbox"
      aria-label={ariaLabel}
      data-placeholder={placeholder}
      style={style}
      onFocus={() => onFocus?.()}
      onPaste={(event) => {
        event.preventDefault();
        const text = event.clipboardData.getData("text/plain");
        if (!text) return;
        insertPlainText(event.currentTarget, singleLine ? text.replace(/\s*\n+\s*/g, " ") : text.replace(/\r\n?/g, "\n"));
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.textContent = value;
          event.currentTarget.blur();
          return;
        }
        if (event.key === "Enter" && singleLine) {
          event.preventDefault();
          if (onEnter) onEnter();
          else event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const el = event.currentTarget;
        const text = readEditableText(el);
        const finalValue = singleLine ? text.replace(/\s*\n+\s*/g, " ") : text;
        if (finalValue !== value) {
          // Commit the final text; the parent may re-render with the normalized value.
          onCommit(finalValue);
        }
        onBlur?.();
        // If the store rejected/normalized the value, sync after blur on the next tick.
        window.setTimeout(() => {
          if (document.activeElement !== el) {
            const latest = el.textContent ?? "";
            if (latest === "" && el.innerHTML !== "") el.textContent = "";
          }
        }, 0);
      }}
    />
  );
});
