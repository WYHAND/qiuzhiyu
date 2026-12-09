import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCodeLanguage, scratchRunPlan, codeLanguageState } from '../src/code-language.js';

test('teaching text in comments and literals does not switch languages', () => {
  const samples = [
    ['#include <stdio.h>\nint main(){printf("System.out.println Console.WriteLine std::cout");}', 'c'],
    ['// Java uses System.out.println\n#include <stdio.h>\nint main(){return 0;}', 'c'],
    ['print("System.out.println Console.WriteLine")', 'python'],
    ['# System.out.println\nprint(1)', 'python'],
    ['"""System.out.println"""\nprint(1)', 'python'],
    ['console.log("System.out.println print(1)");', 'javascript'],
    ['const example = `Console.WriteLine System.out.println`; console.log(example);', 'javascript'],
    ['{"example":"System.out.println"}', 'json']
  ];
  for (const [code, expected] of samples) assert.equal(detectCodeLanguage(code).language, expected, code);
});

test('C++ classes are recognised without requiring STL headers', () => {
  for (const code of [
    '#include <stdio.h>\nclass Counter { public: int value; };\nint main(){Counter c;return 0;}',
    'class Counter { int value; };\nint main(){Counter c;return 0;}',
    'class Counter { private: int value; public: int get(){return value;} };'
  ]) assert.equal(scratchRunPlan(code).language, 'cpp');
  assert.equal(detectCodeLanguage('public class Hello { public static void main(String[] args){} }').language, 'java');
  assert.equal(detectCodeLanguage('class Counter:\n    pass').language, 'python');
});

test('automatic C/C++ selection follows current code rather than exercise category', () => {
  const c = '#include <stdio.h>\nint main(){printf("hello");return 0;}';
  const cpp = '#include <iostream>\nint main(){std::cout << "hello";return 0;}';
  for (const category of ['c', 'cpp']) {
    assert.equal(scratchRunPlan(c, 'auto', category).filename, 'main.c');
    assert.equal(scratchRunPlan(cpp, 'auto', category).filename, 'main.cpp');
    assert.equal(codeLanguageState(cpp, 'auto', category).label, 'C++');
    assert.equal(codeLanguageState(c, 'auto', category).label, 'C');
  }
  assert.equal(scratchRunPlan(cpp, 'c', 'cpp').language, 'c', 'Explicit user selection must remain authoritative');
  assert.match(codeLanguageState(cpp, 'c').label, /手动指定/);
  assert.equal(scratchRunPlan('x = 1', 'auto', 'python').language, 'python');
  assert.match(codeLanguageState('x = 1', 'auto', 'python').label, /暂未确定/);
});

test('C++ headers and namespaces are recognised without treating quoted/commented examples as code', () => {
  for (const header of ['algorithm','memory','map','cstdio','array','optional']) {
    assert.equal(detectCodeLanguage(`#include <${header}>\nint main(){return 0;}`).language, 'cpp');
  }
  assert.equal(detectCodeLanguage('#include <stdio.h>\nusing namespace std;\nint main(){return 0;}').language, 'cpp');
  assert.equal(detectCodeLanguage('// #include <iostream>\n/* std::cout */\n#include <stdio.h>\nint main(){printf("std::cout");}').language, 'c');
});

test('detects common learning snippets and separates browser JavaScript from Node', () => {
  const samples = [
    ['<button style="color:blue">点我</button>', 'html'],
    ['<!DOCTYPE html>\n<html></html>', 'html'],
    ['print(6 * 7)', 'python'],
    ['from math import sqrt\nprint(sqrt(9))', 'python'],
    ['console.log(6 * 7)', 'javascript'],
    ['document.body.innerHTML = "<button>点我</button>";', 'browser-javascript'],
    ['#include <stdio.h>\nint main(){printf("42");}', 'c'],
    ['#include <iostream>\nint main(){std::cout << 42;}', 'cpp'],
    ['public class Hello { public static void main(String[] args) { System.out.println(42); } }', 'java'],
    ['button { color: blue; background: white; }', 'css'],
    ['const total: number = 42;', 'typescript'],
    ['import { useState } from "react";\nexport default function App(){return <button>0</button>}', 'jsx'],
    ['using System;\nConsole.WriteLine(42);', 'csharp'],
    ['{"title": "学习"}', 'json']
  ];
  for (const [code, language] of samples) assert.equal(detectCodeLanguage(code).language, language, code);
});

test('ambiguous snippets are not silently executed as a guessed language', () => {
  assert.equal(detectCodeLanguage('x = 1').language, 'unknown');
  assert.throws(() => scratchRunPlan('x = 1'), /无法判断/);
  assert.equal(scratchRunPlan('x = 1', 'python').language, 'python');
  assert.throws(() => scratchRunPlan('', 'python'), /先在下方/);
  assert.throws(() => scratchRunPlan('print(1)', 'shell'), /无法判断/);
});

test('project creation and environment commands point to external CMD rather than asking for a code language', () => {
  for(const command of ['npm create vite@latest my-vue-app -- --template vue','node -v','npx create-vue@latest','cd my-vue-app\nnpm install','git status']){
    assert.equal(detectCodeLanguage(command).language,'shell',command);
    assert.throws(()=>scratchRunPlan(command),/地址栏.*cmd/);
    assert.throws(()=>scratchRunPlan(command,'javascript'),/不是程序代码/);
  }
  for(const code of ['const npm = "create"; console.log(npm);','node = 1','cd = 4','console.log("npm install")'])assert.notEqual(detectCodeLanguage(code).language,'shell');
});

test('Java source uses its public class name; incomplete project languages get guidance', () => {
  assert.equal(scratchRunPlan('public class Hello { public static void main(String[] args){} }').filename, 'Hello.java');
  assert.equal(scratchRunPlan('<button>点我</button>').browser, true);
  assert.equal(scratchRunPlan('document.body.textContent="hi"').browser, true);
  assert.throws(() => scratchRunPlan('button { color: blue; }'), /配合 HTML/);
  assert.throws(() => scratchRunPlan('export default function App(){return <button>0</button>}'), /项目入口和依赖/);
  assert.throws(() => scratchRunPlan('print(1)'.repeat(200000)), /一百万/);
});
