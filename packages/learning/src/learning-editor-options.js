// Learning emphasis comes from the teacher. Disable competing automatic boxes
// and backgrounds, while keeping real diagnostics and the native text selection.
export function learningEditorOptions() {
  return {
    minimap: { enabled: false }, scrollBeyondLastLine: false, padding: { top: 10 },
    unicodeHighlight: { ambiguousCharacters: false, nonBasicASCII: false, invisibleCharacters: false },
    selectionHighlight: false, occurrencesHighlight: 'off', matchBrackets: 'never',
    renderLineHighlight: 'none', renderControlCharacters: false,
    renderValidationDecorations: 'on'
  };
}

function contains(actual, desired) {
  return Object.entries(desired).every(([key, value]) => value && typeof value === 'object'
    ? contains(actual?.[key], value) : actual?.[key] === value);
}

export function configureLearningEditor(control) {
  const desired = learningEditorOptions();
  let applying = false;
  const enforce = () => {
    if (applying || (control.getRawOptions && contains(control.getRawOptions(), desired))) return;
    applying = true;
    try { control.updateOptions(learningEditorOptions()); } finally { applying = false; }
  };
  enforce();
  // Theia can reapply language/workspace preferences after a file is mounted.
  // Reassert this small display policy without touching fonts, themes or source.
  return control.onDidChangeConfiguration?.(enforce) || { dispose() {} };
}
