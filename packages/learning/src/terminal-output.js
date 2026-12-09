import headless from '@xterm/headless';

// Interpret terminal control sequences before putting text in the light output panel.
export class TerminalOutput {
  constructor(onChange) {
    this.terminal = new headless.Terminal({ cols: 120, rows: 30, scrollback: 2000, allowProposedApi: true });
    this.onChange = onChange;
  }
  write(data) {
    return new Promise(resolve => this.terminal.write(data, () => {
      if (!this.disposed) this.onChange?.(this.text());
      resolve();
    }));
  }
  text() {
    const buffer = this.terminal.buffer.active, lines = [];
    for (let i = 0; i < buffer.length; i++) lines.push(buffer.getLine(i)?.translateToString(true) || '');
    return lines.join('\n').replace(/^\n+|\n+$/g, '');
  }
  dispose() { this.disposed = true; this.terminal.dispose(); }
}
