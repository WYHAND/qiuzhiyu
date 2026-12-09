export function runFeedback(status, error, terminalId, rawOutputOpen) {
  const diagnostic = !error && !terminalId ? status.diagnostic : null;
  return {
    diagnostic,
    showTerminal: Boolean(terminalId && !error),
    showLog: !(terminalId && !error) && (!diagnostic || rawOutputOpen),
    output: error || status.logs || '尚无实际运行输出'
  };
}

export function canLocateDiagnostic(snapshot, editor, line) {
  if (!editor || !snapshot || !Number.isInteger(line) || line < 1) return false;
  const model = editor.getControl().getModel();
  return model === snapshot.model && model.getVersionId() === snapshot.version && line <= model.getLineCount();
}
