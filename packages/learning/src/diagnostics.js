// One place that turns any toolchain's failure text into Chinese.
//
// The goal is not to special-case individual messages from one screenshot: every
// language the app can run goes through the same shape — find the error location,
// classify it, quote the tool's own words, and say what to change. Unknown errors
// still get a location and a checklist, never a bare English dump.

const CLOSERS = new Set(['}', ')', ']']);
const PAIRS = { '{': '}', '(': ')', '[': ']' };
const CLOSING_NAME = { '{': '}', '(': ')', '[': ']' };

function maskLiterals(source) {
  return String(source || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, comment => ' '.repeat(comment.length))
    .replace(/#[^\n]*/g, comment => ' '.repeat(comment.length))
    .replace(/"""[\s\S]*?"""/g, text => text.replace(/[^\n]/g, ' '))
    .replace(/'''[\s\S]*?'''/g, text => text.replace(/[^\n]/g, ' '))
    .replace(/"(?:\\.|[^"\\\n])*"/g, literal => ' '.repeat(literal.length))
    .replace(/'(?:\\.|[^'\\\n])*'/g, literal => ' '.repeat(literal.length))
    .replace(/`(?:\\.|[^`\\])*`/g, literal => literal.replace(/[^\n]/g, ' '));
}

export function unclosedPairs(source) {
  const masked = maskLiterals(source);
  const open = [];
  const extra = [];
  let line = 1;
  for (const character of masked) {
    if (character === '\n') { line++; continue; }
    if (PAIRS[character]) { open.push({ character, line }); continue; }
    if (!CLOSERS.has(character)) continue;
    const top = open[open.length - 1];
    if (top && PAIRS[top.character] === character) open.pop();
    else extra.push({ character, line });
  }
  return { open, extra };
}

export function unclosedBraces(source) {
  return unclosedPairs(source).open.filter(item => item.character === '{').map(item => item.line);
}

const COMPILER_LINE = /^(.*?):(\d+):(?:(\d+):)?\s*(?:fatal error|error|错误)\s*[:：]\s*(.*)$/;
const TRACE_FILE = /File "(.*?)", line (\d+)/g;
const ERROR_NAME = /^([A-Za-z_][\w.]*(?:Error|Exception))\b:?\s*(.*)$/;

// The last line that actually names an error: node appends its version banner and
// a stack trace after the message, so the final line is not reliable.
function lastErrorLine(lines) {
  for (let index = lines.length - 1; index >= 0; index--) {
    const match = ERROR_NAME.exec(lines[index].trim());
    if (match) return `${match[1]}: ${match[2]}`.trim();
  }
  return '';
}

// Returns the first real error as { line, column, message, text } for any toolchain.
export function parseDiagnostics(language, output) {
  const raw = String(output || '').replace(/\r\n?/g, '\n');
  const text = raw.slice(0, 40000);

  if (language === 'java' || language === 'c' || language === 'cpp' || language === 'csharp') {
    for (const line of text.split('\n')) {
      const match = COMPILER_LINE.exec(line);
      if (match) return { file: match[1], line: Number(match[2]), column: Number(match[3] || 0), message: match[4].trim(), text };
    }
    return null;
  }

  if (language === 'python') {
    let line = 0, file;
    for (const match of text.matchAll(TRACE_FILE)) { file = match[1]; line = Number(match[2]); }
    return { file, line, column: 0, message: lastErrorLine(text.split('\n')), text };
  }

  // node --check / node runtime
  let line = 0, file;
  for (const candidate of text.split('\n')) {
    const match = /^(.*?):(\d+)$/.exec(candidate);
    if (match) { file = match[1]; line = Number(match[2]); }
  }
  return { file, line, column: 0, message: lastErrorLine(text.split('\n')), text };
}

function sourceLine(source, number) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  if (!Number.isInteger(number) || number < 1 || number > lines.length) return '';
  const text = lines[number - 1].trim();
  if (!text) return '';
  return text.length > 70 ? text.slice(0, 70) + '…' : text;
}

function previousLine(source, number) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  for (let index = Math.min(number, lines.length) - 2; index >= 0; index--) {
    if (lines[index].trim()) return index + 1;
  }
  return 0;
}

function where(found) {
  if (!found?.line) return '';
  return found.column ? `第 ${found.line} 行第 ${found.column} 列` : `第 ${found.line} 行`;
}

const toolLabel = language => (['c', 'cpp', 'java', 'csharp'].includes(language) ? '编译器' : '检查工具');

function nameAdvice(language) {
  if (language === 'c' || language === 'cpp') return '检查拼写；C 里调用函数前要先声明，printf 需要 #include <stdio.h>。';
  if (language === 'java') return '检查拼写；Java 里变量要先声明类型，类名和方法名要完全一致。';
  return '检查拼写；Python/JS 里名字要先定义再使用，注意大小写。';
}

const UNFINISHED = /at end of input|reached end of file while parsing|was never closed|unexpected EOF|Unexpected end of input|never closed|unexpected character after line continuation/i;
const QUOTE = /missing terminating|unterminated string|EOL while scanning string|unterminated triple-quoted|Invalid or unexpected token/i;
const SEMICOLON = /expected ['`]?;|';' expected|需要 ['`]?;/i;
const IMPLICIT_TYPE = /type of ['`]?([\w$]+)['`]? defaults to ['`]?int/i;
const MAIN_RETURN = /return type of ['`]?main['`]? is not ['`]?int/i;
const NO_MAIN = /undefined reference to [`'"]main|undefined symbol: main/i;
const UNDECLARED = /implicit declaration of function|was not declared|undeclared|cannot find symbol|NameError|is not defined|找不到符号|未声明/i;
const MISSING_UNIT = /No such file or directory|No module named|Cannot find module|package [\w.]* does not exist|程序包 [\w.]* 不存在/i;
const TYPE_MISMATCH = /incompatible types|TypeError|不兼容的类型/i;
const INDENT = /IndentationError|expected an indented block|unexpected indent|inconsistent use of tabs/i;
const DUPLICATE = /redefinition of|already defined|duplicate|已在类|重复定义/i;
const STRAY = /stray ['`]?\\|非法字符|invalid preprocessing directive/i;

export function describeFailure({ language = 'c', output = '', source = '', filename = '' } = {}) {
  const found = parseDiagnostics(language, output);
  const message = found?.message || '';
  const text = found?.text || String(output || '');
  const at = where(found);
  const lineText = found?.line ? sourceLine(source, found.line) : '';
  const { open } = unclosedPairs(source);
  const brackets = open.map(item => item.character);
  const normalizePath = value => value.replaceAll('\\', '/').toLowerCase();
  const belongsToSource = !filename || (found?.file && normalizePath(found.file) === normalizePath(filename));
  const block = (lines, line = found?.line) => ({
    summary: lines[0],
    explanation: lines.slice(1).filter(Boolean).join('\n'),
    line: belongsToSource && sourceLine(source, line) ? line : null
  });

  if (UNFINISHED.test(message) || UNFINISHED.test(text)) {
    if (brackets.length) {
      const outer = open[open.length - 1];
      const closer = CLOSING_NAME[outer.character];
      const opener = sourceLine(source, outer.line);
      return block([
        `代码没有写完：第 ${outer.line} 行打开的 ${outer.character} 一直没有关上。`,
        opener ? `那一行是「${opener}」。` : '',
        '',
        `怎么改：找到对应位置，补上缺少的 ${closer}，再运行。`,
      ], outer.line);
    }
    return block([
      '代码读到结尾还没写完，通常是少了一个右括号或右引号。',
      '',
      '怎么改：从最后一行往上检查括号和引号是否成对。',
    ]);
  }
  if (IMPLICIT_TYPE.test(message)) {
    const name = IMPLICIT_TYPE.exec(message)?.[1];
    return block([
      `${name ? '「' + name + '」' : '这个名称'}没有写类型，编译器不知道它是什么。`,
      lineText ? `第 ${found.line} 行是「${lineText}」。` : '',
      '',
      '旧标准会把它默认当成 int，所以这种代码以前能跑；按标准这是错的。',
      '',
      '怎么改：检查是不是类型名打错了，比如想写 void 却写成 voi；没有参数的 main 要写成 int main(void)。',
    ]);
  }
  if (MAIN_RETURN.test(message)) {
    return block([
      'main 的返回类型写错了：标准要求 main 返回 int。',
      lineText ? `第 ${found.line} 行写的是「${lineText}」。` : '',
      '',
      '怎么改：改成 int main(void) { ... }，并在最后写上 return 0;，不要用 void main。',
    ]);
  }
  if (NO_MAIN.test(text)) {
    return block([
      '链接时找不到 main 函数：程序必须有一个入口 main。',
      '',
      '怎么改：检查 main 的拼写和大小写，名字后面要有 ( )，并且不要被注释或多余的括号包住。',
    ]);
  }
  if (INDENT.test(message)) {
    return block([
      `${at || '有一行'}的缩进不对。`,
      lineText ? `第 ${found.line} 行是「${lineText}」。` : '',
      '',
      'Python 用缩进表示代码层级：冒号后面要缩进，同一层要缩进相同，不能混用空格和 Tab。',
      '怎么改：删掉这一行前面的空格重新按 Tab（或四个空格）对齐，再运行。',
    ]);
  }
  if (SEMICOLON.test(message)) {
    const beforeToken = source.split(/\r?\n/)[(found?.line || 0) - 1]?.slice(0, Math.max(0, found.column - 1));
    const previous = found?.line ? previousLine(source, found.line) : 0;
    const previousCode = sourceLine(source, previous);
    const previousIsCandidate = language !== 'java' && !beforeToken?.trim() && previousCode && !/[;{}:]$/.test(previousCode);
    const target = previousIsCandidate ? previous : found?.line;
    const targetText = target ? sourceLine(source, target) : '';
    return block([
      target ? `第 ${target} 行的语句少了一个分号 ;。` : '有一行的语句少了一个分号 ;。',
      found?.line && target && found.line !== target ? `编译器是读到第 ${found.line} 行才发现的，所以报错位置指向第 ${found.line} 行。` : '',
      targetText ? `第 ${target} 行是「${targetText}」，这一行的最后要有一个英文分号。` : '',
      '',
      '怎么改：检查语句末尾，并在缺失的位置补上英文分号 ;。',
    ], target);
  }
  if (QUOTE.test(message)) {
    return block([
      at ? `${at}的引号没有关上。` : '有一行的引号没有关上。',
      lineText ? `这一行是「${lineText}」。` : '',
      '',
      '怎么改：检查这一行的 " 或 \' 是否成对（字符串用双引号，单个字符用单引号），并确认是英文引号。',
    ]);
  }
  if (UNDECLARED.test(message)) {
    const name = /['`"]([\w$]+)['`"]/.exec(message)?.[1] || /NameError: name ['`"]([\w$]+)['`"]/.exec(message)?.[1];
    return block([
      `用了一个还没定义（或没声明）的名称${name ? '「' + name + '」' : ''}。`,
      at ? `${at}是它第一次出现的位置。` : '',
      lineText ? `这一行是「${lineText}」。` : '',
      '',
      `怎么改：${nameAdvice(language)}`,
    ]);
  }
  if (MISSING_UNIT.test(message)) {
    return block([
      '找不到要引用的头文件、模块或包。',
      lineText ? `第 ${found.line} 行是「${lineText}」。` : '',
      '',
      '怎么改：C 的标准头文件用尖括号 <stdio.h>，自己写的用双引号 "a.h"；Python/Node 检查模块名拼写和是否已安装，Java 检查包名和 import。',
    ]);
  }
  if (STRAY.test(message)) {
    return block([
      '有编译器认不出的字符，最常见的原因是用了中文标点。',
      at ? `出错位置在${at}。` : '',
      '',
      '怎么改：把中文的 ，。：；（）“” 换成英文半角 , . : ; ( ) " "，再运行。',
    ]);
  }
  if (TYPE_MISMATCH.test(message)) {
    return block([
      '类型对不上：两边的东西不是同一种类型。',
      at ? `出错位置在${at}。` : '',
      lineText ? `这一行是「${lineText}」。` : '',
      '',
      '怎么改：把文字和数字放在一起运算前先转换（例如 int("12")），或者检查变量到底装的是什么。',
    ]);
  }
  if (DUPLICATE.test(message)) {
    return block([
      '同一个名字被定义了两次。',
      at ? `${at}附近是其中一处。` : '',
      '',
      '怎么改：删掉重复的一份，或者给其中一个改个名字。',
    ]);
  }

  if (!found || (!found.message && !text.trim())) {
    return block([
      '检查没有通过，但工具没有给出具体位置。',
      '',
      '先看上面第一行报错；注意文件名、行号，以及是不是漏写了结尾的括号或引号。',
    ]);
  }

  return block([
    `${toolLabel(language)}在${at || '某个位置'}附近遇到了它看不懂的写法。`,
    lineText ? `那里是「${lineText}」。` : '',
    '',
    `它的原话是：${message}`,
    '',
    '先看这一行和它上面一行：括号、引号、分号有没有成对，有没有混进中文标点。',
  ]);
}

export function explainFailure(options) {
  const { summary, explanation } = describeFailure(options);
  return formatFailure([summary, explanation]);
}

const formatFailure = lines => ['【这次的报错在说什么】', ...lines].filter(Boolean).join('\n') + '\n';

const PYTHON_RUNTIME = {
  NameError: '用了一个还没定义的变量或函数名。',
  TypeError: '类型对不上，比如把文字和数字直接相加。',
  ValueError: '值的格式不对，比如 int("abc") 转不了。',
  ZeroDivisionError: '除数是 0，不能这样除。',
  IndexError: '下标超出范围：列表没有那么长。',
  KeyError: '字典里没有这个键。',
  AttributeError: '这个对象没有这个属性或方法。',
  ModuleNotFoundError: '找不到这个模块，可能没装或名字拼错。',
  FileNotFoundError: '找不到这个文件，检查路径。',
  RecursionError: '递归太深，忘记写停止条件了。'
};

const JS_RUNTIME = {
  ReferenceError: '用了一个还没定义的变量。',
  TypeError: '类型对不上，比如对 undefined 取属性、把非函数当函数调用。',
  RangeError: '数值超出允许范围。',
  SyntaxError: '语法写错了。'
};

// Explains a program that compiled but failed while running (exit code ≠ 0).
export function explainRuntimeFailure({ language = 'c', output = '' } = {}) {
  const text = String(output || '').replace(/\r\n?/g, '\n').slice(-8000);
  if (/could not find or load main class|找不到或无法加载主类/i.test(text)) {
    return formatFailure([
      '程序里没有可供启动的 main 方法。',
      '',
      '怎么改：确认类里有 public static void main(String[] args)，类名和文件名一致，再运行。',
    ]);
  }
  const lines = text.trimEnd().split('\n');
  const last = lines.at(-1) || '';
  const named = /^([A-Za-z_][\w.]*(?:Error|Exception)):?\s*(.*)$/.exec(last.trim());
  if (!named) return '';
  const type = named[1];
  const detail = named[2];
  let advice = '';
  if (language === 'python') advice = PYTHON_RUNTIME[type] || '程序运行到一半出错了，看上面的报错行。';
  else if (language === 'javascript') advice = JS_RUNTIME[type] || '程序运行到一半出错了，看上面的报错行。';
  else if (language === 'java') advice = 'Java 运行时报错，看上面的异常类型和第一行 at 后面的位置。';
  else return '';

  const location = lines.slice(0, -1).reverse().find(line => /File ".*", line \d+|^\s*at .+\(.+:\d+\)/.test(line)) || '';
  const locationLine = /line (\d+)/.exec(location)?.[1] || /:(\d+)\)?$/.exec(location.trim())?.[1] || '';

  return formatFailure([
    `程序能够编译，但运行到${locationLine ? '第 ' + locationLine + ' 行时' : '一半'}出错了：${type}。`,
    advice,
    detail ? `原话：${detail}` : '',
    '',
    '怎么改：按上面的类型检查对应的那一行；改完再运行一次。',
  ]);
}
