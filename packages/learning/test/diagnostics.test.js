import test from 'node:test';
import assert from 'node:assert/strict';
import { detectEncoding, ProcessText } from '../src/process-output.js';
import { describeFailure, explainFailure, explainRuntimeFailure, parseDiagnostics, unclosedBraces, unclosedPairs } from '../src/diagnostics.js';

// The bytes gcc actually wrote on the user's machine for the file name 草稿.c.
const gbkHead = Buffer.from([0xB2, 0xDD, 0xB8, 0xE5]);
const gbkOutput = () => Buffer.concat([
  gbkHead,
  Buffer.from(".c: In function 'main':\r\n", 'ascii'),
  gbkHead,
  Buffer.from(".c:6:5: error: expected declaration or statement at end of input\r\n     return 0;\r\n     ^\r\n", 'ascii'),
]);
const decoded = (() => {
  const stream = new ProcessText();
  const bytes = gbkOutput();
  return stream.push(bytes.subarray(0, 3)) + stream.push(bytes.subarray(3)) + stream.flush();
})();

test('compiler output in the Windows code page decodes back to Chinese', () => {
  assert.equal(detectEncoding(gbkHead), 'gbk');
  assert.equal(detectEncoding(Buffer.from('plain ascii', 'ascii')), 'utf-8');
  assert.equal(detectEncoding(Buffer.from('中文 UTF-8 输出', 'utf8')), 'utf-8');
  assert.ok(decoded.includes('草稿.c: In function'), decoded);
  assert.ok(!decoded.includes('\uFFFD'), 'no replacement characters: ' + decoded);
});

test('C: missing closing brace names the line that opened it', () => {
  const source = '#include <stdio.h>\n\nint main(void) {\n    printf("hi");\n    return 0;\n';
  const text = explainFailure({ language: 'c', output: decoded, source });
  assert.match(text, /没有写完/);
  assert.match(text, /第 3 行/);
  assert.match(text, /int main\(void\) \{/);
});

test('C: a parameter without a type is explained as a typo and names void', () => {
  const source = '#include <stdio.h>\n\nint main(voi) {\n    return 0;\n}\n';
  const output = "main.c:3:5: error: type of 'voi' defaults to 'int'\n";
  const text = explainFailure({ language: 'c', output, source });
  assert.match(text, /voi/);
  assert.match(text, /void/);
  assert.match(text, /第 3 行/);
});

test('C: void main is explained as a wrong return type', () => {
  const text = explainFailure({ language: 'c', output: "main.c:2:6: error: return type of 'main' is not 'int' [-Wmain]\n", source: '#include <stdio.h>\nvoid main() { return; }\n' });
  assert.match(text, /int main\(void\)/);
});

test('C: missing semicolon points at the line before the reported one', () => {
  const source = 'int main(void) {\n    int a = 1\n    return 0;\n}\n';
  const text = explainFailure({ language: 'c', output: "main.c:3:5: error: expected ';' before 'return'\n", source });
  assert.match(text, /第 2 行/);
  assert.match(text, /分号/);
});

test('diagnostic location uses the source line and does not jump from another file', () => {
  const filename = 'D:/exercise/main.c';
  const source = 'int main(void) {\n    int a = 1\n    return 0;\n}';
  const output = "D:\\exercise\\main.c:3:5: error: expected ';' before 'return'";
  assert.equal(describeFailure({ output, source, filename }).line, 2);
  assert.equal(describeFailure({ output, source, filename: 'D:/other/main.c' }).line, null);
  const inline = "D:/exercise/main.c:2:8: error: expected ';' before '}'";
  assert.equal(describeFailure({ output: inline, source, filename }).line, 2);
});

test('C: unrecognised errors still quote the compiler and give a location', () => {
  const source = 'int main(void) {\n    int a = (1 + );\n    return 0;\n}\n';
  const text = explainFailure({ language: 'c', output: "main.c:2:17: error: expected expression before ')' token\n", source });
  assert.match(text, /第 2 行第 17 列/);
  assert.match(text, /expected expression before/);
});

test('C: braces inside strings and comments are not counted', () => {
  assert.deepEqual(unclosedBraces('int main() { printf("}"); }\n'), []);
  assert.deepEqual(unclosedBraces('int main() { printf("}");\n'), [1]);
  assert.deepEqual(unclosedBraces('// {\nint main() { /* } */ }\n'), []);
  assert.deepEqual(unclosedPairs('int f(int a { return a;\n').open.map(item => item.character), ['(', '{']);
});

test('Java: cannot find symbol is explained as an undefined name', () => {
  const source = 'public class Main {\n  public static void main(String[] a) {\n    System.out.println(x);\n  }\n}\n';
  const output = 'Main.java:4: error: cannot find symbol\n        System.out.println(x);\n                           ^\n  symbol:   variable x\n1 error\n';
  const text = explainFailure({ language: 'java', output, source });
  assert.match(text, /第 4 行/);
  assert.match(text, /还没定义|没声明/);
  assert.deepEqual(parseDiagnostics('java', output), parseDiagnostics('java', output));
  assert.equal(parseDiagnostics('java', output).line, 4);
});

test('Python: an unclosed bracket is named on the line that opened it', () => {
  const source = 'print(1\n';
  const output = 'Traceback (most recent call last):\n  File "<string>", line 1, in <module>\n  File "C:\\\\x\\\\main.py", line 1\n    print(1\n          ^\nSyntaxError: \'(\' was never closed\n';
  const text = explainFailure({ language: 'python', output, source });
  assert.match(text, /没有写完/);
  assert.match(text, /第 1 行/);
});

test('Python: indentation errors are explained', () => {
  const source = 'if True:\nprint("hi")\n';
  const output = '  File "C:\\\\x\\\\main.py", line 2\n    print("hi")\n    ^\nIndentationError: expected an indented block after \'if\' statement on line 1\n';
  const text = explainFailure({ language: 'python', output, source });
  assert.match(text, /缩进/);
  assert.match(text, /第 2 行/);
});

test('JavaScript: a syntax error still gives line and quoted message', () => {
  const source = 'console.log(;\n';
  const output = 'C:\\x\\main.js:1\nconsole.log(;\n            ^\n\nSyntaxError: Unexpected token \';\'\n';
  const text = explainFailure({ language: 'javascript', output, source });
  assert.match(text, /第 1 行/);
  assert.match(text, /Unexpected token/);
});

test('runtime failures are explained by exception type', () => {
  const python = 'Traceback (most recent call last):\n  File "C:\\\\x\\\\main.py", line 2, in <module>\n    n = int("abc")\nValueError: invalid literal for int() with base 10: \'abc\'\n';
  assert.match(explainRuntimeFailure({ language: 'python', output: python }), /值的格式不对/);

  const js = 'C:\\x\\main.js:2\nconsole.log(a.b);\n                ^\n\nTypeError: Cannot read properties of undefined (reading \'b\')\n';
  assert.match(explainRuntimeFailure({ language: 'javascript', output: js }), /类型对不上/);

  assert.equal(explainRuntimeFailure({ language: 'c', output: 'boom' }), '');
});
