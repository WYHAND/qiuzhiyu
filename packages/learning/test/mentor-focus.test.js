import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFocusMarker, resolveFocusRange } from '../src/mentor-focus.js';
import { extractFencedCode, buildPrompt, buildContext } from '../src/text-utils.js';

test('mentor markers reject unsafe file paths, descriptions without code and oversized payloads', () => {
  for (const file of ['../outside.js', 'src/../../secret', 'C:\\secret.txt', '/etc/passwd', 'https://example.com/a', 'a\0b']) {
    assert.equal(normalizeFocusMarker({ file, code: 'hello' }), null);
  }
  for (const code of ['', '  ', 'x'.repeat(4001), 10]) assert.equal(normalizeFocusMarker({ code }), null);
  assert.deepEqual(normalizeFocusMarker({ file: '.\\src\\index.html', code: ' hi\r\n there ', context: '' }), { file: 'src/index.html', code: 'hi\n there', context: '' });
});

test('locates the exact key statement without trusting an AI-provided line number', () => {
  const result = resolveFocusRange('button {\n  color: blue;\n}', { code: 'color: blue;', line: 900 });
  assert.equal(result.status, 'matched');
  assert.deepEqual(result.range, { startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 15 });
  assert.equal(resolveFocusRange('color: red;', { code: 'color: blue;' }).status, 'missing');
});

test('duplicate key statements require matching real context, never an arbitrary first occurrence', () => {
  const code = '#first {\n  color: blue;\n}\n#second {\n  color: blue;\n}';
  assert.equal(resolveFocusRange(code, { code: 'color: blue;' }).status, 'ambiguous');
  const result = resolveFocusRange(code, { code: 'color: blue;', context: '#second {\n  color: blue;\n}' });
  assert.equal(result.status, 'matched');
  assert.equal(result.range.startLineNumber, 5);
  assert.equal(resolveFocusRange(code, { code: 'color: blue;', context: '#missing { color: blue; }' }).status, 'missing');
});

test('matches multiline code across indentation and CRLF changes with accurate ranges', () => {
  const result = resolveFocusRange('start\r\n    function test() {\r\n      return 1;\r\n    }\r\nend', { code: 'function test() {\n  return 1;\n}' });
  assert.equal(result.status, 'matched');
  assert.deepEqual(result.range, { startLineNumber: 2, startColumn: 5, endLineNumber: 4, endColumn: 6 });
});

test('internal focus metadata never appears among importable fenced source blocks', () => {
  assert.deepEqual(extractFencedCode('```html\n<button>测试</button>\n```\n```qzy-focus\n{"file":"","code":"测试"}\n```'), [{ language: 'html', code: '<button>测试</button>' }]);
});

test('new learning excludes old source while explicitly sharing code retains source and focus support', () => {
  const workspace = { filename: 'src/index.html', code: '<button id="mine">我的按钮</button>' };
  const prompt = buildPrompt('网页交互', '', '', workspace);
  assert(prompt.includes('qzy-focus'));
  assert(!prompt.includes(workspace.filename));
  assert(!prompt.includes(workspace.code));
  assert(!prompt.includes('【当前实际文件】'));
  const context=buildContext({...workspace,logs:'用户主动提供的运行输出'});
  assert(context.includes('qzy-focus'));
  assert(context.includes(workspace.filename));assert(context.includes(workspace.code));assert(context.includes('用户主动提供的运行输出'));
});
