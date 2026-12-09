import test from 'node:test';
import assert from 'node:assert/strict';
import { TerminalOutput } from '../src/terminal-output.js';

test('terminal output renders split controls, Chinese prompt and typed results as clean text', async () => {
  const output = new TerminalOutput();
  try {
    await output.write('\x1b]0;C:\\Windows\\system32');
    await output.write('\\cmd.exe\x07\x1b[2J\x1b[H请输入两个整数：');
    assert.equal(output.text(), '请输入两个整数：');
    await output.write('17 25\r\n17 + 25 = 42\r\n');
    assert.equal(output.text(), '请输入两个整数：17 25\n17 + 25 = 42');
    assert(!output.text().includes('\x1b'));
  } finally { output.dispose(); }
});
