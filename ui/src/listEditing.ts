type MarkerKind = "unchecked" | "checked" | "bullet" | "legacyCheckedSymbol";

const markerKinds: Record<string, MarkerKind> = {
  "☐": "unchecked",
  "☒": "checked",
  "•": "bullet",
  "- [ ]": "unchecked",
  "- [x]": "checked",
  "- [X]": "checked",
  "-": "bullet",
};

const unchecked = "☐ ";
const checked = "☒ ";
const bullet = "• ";

export type Selection = {
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
};

export type TextEdit = {
  start: number;
  end: number;
  text: string;
  selection: Selection;
};

export function getMarker(line: string) {
  const match = /^([ \t]*)(☐|☒|☑[\uFE0E\uFE0F]?|•|- \[ \]|- \[[xX]\]|-)( |$)/.exec(line);
  if (!match) return null;

  const [prefix, indent, symbol] = match;
  const kind = symbol.startsWith("☑") ? "legacyCheckedSymbol" : markerKinds[symbol];
  return { indent, symbol, kind, prefixLength: prefix.length };
}

function getLine(value: string, position: number) {
  const start = position === 0 ? 0 : value.lastIndexOf("\n", position - 1) + 1;
  const newline = value.indexOf("\n", position);
  const end = newline === -1 ? value.length : newline;
  return { start, end, text: value.slice(start, end) };
}

function collapsed(position: number): Selection {
  return { start: position, end: position, direction: "none" };
}

export function getListButtonEdit(value: string, selection: Selection, button: "checkbox" | "bullet"): TextEdit {
  const caret = selection.direction === "backward" ? selection.start : selection.end;
  const line = getLine(value, caret);
  const marker = getMarker(line.text);
  const indent = marker?.indent ?? /^[ \t]*/.exec(line.text)![0];
  const start = line.start + indent.length;
  const end = marker ? line.start + marker.prefixLength : start;

  let text = unchecked;
  if (button === "bullet") {
    text = marker?.kind === "bullet" ? "" : bullet;
  } else if (marker?.kind === "unchecked" || marker?.kind === "legacyCheckedSymbol") {
    text = checked;
  }

  function adjust(position: number) {
    if (position < start) return position;
    if (position >= end) return position + text.length - (end - start);
    return start + Math.min(position - start, text.length);
  }

  return {
    start, end, text,
    selection: { ...selection, start: adjust(selection.start), end: adjust(selection.end) },
  };
}

export function getListEnterEdit(value: string, selection: Selection): TextEdit | null {
  const line = getLine(value, selection.start);
  const marker = getMarker(line.text);
  if (!marker) return null;

  const prefixEnd = line.start + marker.prefixLength;
  if (line.text.slice(marker.prefixLength).trim() === "" && selection.end <= line.end) {
    return { start: line.start, end: line.end, text: "", selection: collapsed(line.start) };
  }
  if (selection.start < prefixEnd) return null;

  const continuation = "\n" + marker.indent + (marker.kind === "bullet" ? bullet : unchecked);
  let start = selection.start;
  let text = continuation;
  if (marker.kind === "legacyCheckedSymbol") {
    start = line.start + marker.indent.length;
    text = checked + value.slice(prefixEnd, selection.start) + continuation;
  }
  return { start, end: selection.end, text, selection: collapsed(start + text.length) };
}

export function getCheckboxClickEdit(value: string, selection: Selection): TextEdit | null {
  if (selection.start !== selection.end) return null;

  const line = getLine(value, selection.start);
  const marker = getMarker(line.text);
  if (!marker || !/^[☐☒☑]/.test(marker.symbol)) return null;

  const start = line.start + marker.indent.length;
  const end = start + marker.symbol.length;
  if (selection.start !== start && selection.start !== end) return null;

  const text = marker.kind === "checked" ? "☐" : "☒";
  const caret = selection.start === start ? start : start + text.length;
  return { start, end, text, selection: collapsed(caret) };
}

export function isMarkerHit(x: number, y: number, bounds: Pick<DOMRect, "left" | "right" | "top" | "bottom">) {
  return x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom;
}
