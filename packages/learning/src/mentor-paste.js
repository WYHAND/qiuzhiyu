import { normalizeFocusMarker, FOCUS_LANGUAGE } from './mentor-focus.js';

// Only the reserved fenced block is removed. Ordinary source comments, strings,
// JSON and other Markdown fences are preserved byte-for-byte.
export function cleanMentorPaste(value) {
  const text = String(value), lines = [...text.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/g)].filter(line => line[0]);
  const removals = [], markers = [];
  const protectedRanges = [...text.matchAll(/R"([^\s()\\]{0,16})\([\s\S]*?\)\1"|"""[\s\S]*?"""|'''[\s\S]*?'''|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/g)].map(match => [match.index, match.index + match[0].length]);
  let invalid = 0;
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i], opening = start[0].replace(/[\r\n]+$/, '').match(/^ {0,3}(`{3,}|~{3,})([^`]*)$/);
    if (!opening) continue;
    if (protectedRanges.some(([a,b]) => start.index >= a && start.index < b)) continue;
    const fence = opening[1], header = opening[2].trim().split(/\s+/)[0];
    let end = i + 1;
    for (; end < lines.length; end++) {
      const closing = lines[end][0].replace(/[\r\n]+$/, '').match(/^ {0,3}(`+|~+)\s*$/);
      if (closing && closing[1][0] === fence[0] && closing[1].length >= fence.length) break;
    }
    if (header === FOCUS_LANGUAGE) {
      const last = end < lines.length ? lines[end].index + lines[end][0].length : text.length;
      removals.push([start.index, last]);
      const body = lines.slice(i + 1, end).map(line => line[0]).join('');
      try {
        const marker = normalizeFocusMarker(JSON.parse(body));
        if (marker) markers.push(marker); else invalid++;
      } catch { invalid++; }
    }
    // Do not treat literal examples nested in a normal Markdown fence as metadata.
    i = end;
  }
  let code = '', offset = 0;
  for (const [start, end] of removals) { code += text.slice(offset, start); offset = end; }
  code += text.slice(offset);
  return { code, markers, removed: removals.length, invalid };
}

export function pasteWithoutMentorNotes(event, control, onNotes) {
  const text = event.clipboardData?.getData('text/plain');
  if (!text) return false;
  const result = cleanMentorPaste(text);
  if (!result.removed) return false;
  const selection = control.getSelection();
  if (!selection) return false;
  event.preventDefault(); event.stopImmediatePropagation();
  // Pasting metadata alone should never erase a selected portion of source.
  if (result.code.trim()) {
    control.pushUndoStop();
    control.executeEdits('qzy-clean-paste', [{ range: selection, text: result.code, forceMoveMarkers: true }]);
    control.pushUndoStop();
  }
  onNotes(result);
  return true;
}
