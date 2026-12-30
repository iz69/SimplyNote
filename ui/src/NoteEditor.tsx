import { useRef } from "react";
import { List, SquareCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getCheckboxClickEdit, getListButtonEdit, getListEnterEdit, isMarkerHit } from "./listEditing";
import type { Selection, TextEdit } from "./listEditing";

function readSelection(textarea: HTMLTextAreaElement): Selection {
  return {
    start: textarea.selectionStart,
    end: textarea.selectionEnd,
    direction: textarea.selectionDirection,
  };
}

const textLayoutProperties = [
  "direction", "font", "font-kerning", "font-feature-settings", "font-variation-settings",
  "letter-spacing", "line-height", "overflow-wrap", "padding", "tab-size", "text-align",
  "text-indent", "text-transform", "white-space", "word-break", "word-spacing",
];

function getMarkerBounds(textarea: HTMLTextAreaElement, start: number, end: number) {
  // A textarea caret offset alone cannot distinguish the glyph's right half from the following space.
  const styles = getComputedStyle(textarea);
  const mirror = document.createElement("div");
  Object.assign(mirror.style, {
    position: "fixed", top: "0", left: "0", visibility: "hidden", pointerEvents: "none",
    boxSizing: "border-box", width: `${textarea.clientWidth}px`,
  });
  for (const property of textLayoutProperties) {
    mirror.style.setProperty(property, styles.getPropertyValue(property));
  }

  const text = document.createTextNode(textarea.value);
  mirror.append(text);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    const glyph = range.getBoundingClientRect();
    const editor = textarea.getBoundingClientRect();
    const origin = mirror.getBoundingClientRect();
    const x = editor.left + textarea.clientLeft - textarea.scrollLeft - origin.left;
    const y = editor.top + textarea.clientTop - textarea.scrollTop - origin.top;
    return { left: glyph.left + x, right: glyph.right + x, top: glyph.top + y, bottom: glyph.bottom + y };
  } finally {
    mirror.remove();
  }
}

type Props = {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
};

export default function NoteEditor({ value, onChange, disabled }: Props) {
  const { t } = useTranslation();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const pointer = useRef<{ x: number; y: number } | null>(null);

  function applyEdit(textarea: HTMLTextAreaElement, edit: TextEdit) {
    const before = textarea.value;
    if (before.slice(edit.start, edit.end) !== edit.text) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(edit.start, edit.end);
      // Native editing dispatches input and keeps the edit in the browser's undo history.
      document.execCommand?.(edit.text ? "insertText" : "delete", false, edit.text);
      if (textarea.value === before) {
        textarea.setRangeText(edit.text, edit.start, edit.end);
        onChange(textarea.value);
      }
    }
    const { start, end, direction } = edit.selection;
    textarea.setSelectionRange(start, end, direction);
  }

  function handleListButton(button: "checkbox" | "bullet") {
    const textarea = editorRef.current;
    if (!textarea || composing.current) return;
    applyEdit(textarea, getListButtonEdit(textarea.value, readSelection(textarea), button));
  }

  return (
    <div className="group relative flex min-h-0 flex-1 flex-col px-4 py-3">
      <div className="absolute top-3 right-8 flex gap-1 rounded-lg bg-white/75 p-0.5 text-gray-700 shadow-sm
                      opacity-50 transition-opacity hover:opacity-100 group-focus-within:opacity-100">
        {([
          { button: "checkbox", label: t("actions.checkbox"), Icon: SquareCheck },
          { button: "bullet", label: t("actions.bulletList"), Icon: List },
        ] as const).map(({ button, label, Icon }) => (
          <button
            key={button}
            type="button"
            aria-label={label}
            title={label}
            disabled={disabled}
            onMouseDown={(e) => {
              if (e.button === 0 && document.activeElement === editorRef.current) e.preventDefault();
            }}
            onClick={() => handleListButton(button)}
            className="rounded p-1.5 hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40"
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </button>
        ))}
      </div>
      <textarea
        ref={editorRef}
        className="min-h-0 w-full flex-1 rounded p-2 focus:outline-none"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        disabled={disabled}
        placeholder={t("notes.writePlaceholder")}
        autoFocus
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onBlur={() => { composing.current = false; }}
        onKeyDown={(e) => {
          // Some IMEs send key code 229 for the confirmation key, even if isComposing is false.
          if (e.key !== "Enter" || composing.current || e.nativeEvent.isComposing || e.keyCode === 229 ||
              e.ctrlKey || e.metaKey || e.altKey) return;
          const textarea = e.currentTarget;
          const edit = getListEnterEdit(textarea.value, readSelection(textarea));
          if (!edit) return;
          e.preventDefault();
          applyEdit(textarea, edit);
        }}
        onPointerDown={(e) => {
          pointer.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
        }}
        onPointerMove={(e) => {
          const start = pointer.current;
          if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) pointer.current = null;
        }}
        onPointerCancel={() => { pointer.current = null; }}
        onClick={(e) => {
          const start = pointer.current;
          pointer.current = null;
          if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4 || e.detail !== 1 ||
              composing.current || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
          const textarea = e.currentTarget;
          const edit = getCheckboxClickEdit(textarea.value, readSelection(textarea));
          if (!edit) return;
          const bounds = getMarkerBounds(textarea, edit.start, edit.end);
          if (isMarkerHit(e.clientX, e.clientY, bounds)) applyEdit(textarea, edit);
        }}
      />
    </div>
  );
}
