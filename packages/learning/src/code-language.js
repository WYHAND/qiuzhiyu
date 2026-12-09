export const CODE_LANGUAGES = {
  html: { label: 'HTML 网页', extension: 'html', editor: 'html' },
  'browser-javascript': { label: 'JavaScript 网页交互', extension: 'js', editor: 'javascript' },
  javascript: { label: 'JavaScript / Node.js', extension: 'js', editor: 'javascript' },
  python: { label: 'Python', extension: 'py', editor: 'python' },
  c: { label: 'C', extension: 'c', editor: 'c' },
  cpp: { label: 'C++', extension: 'cpp', editor: 'cpp' },
  java: { label: 'Java', extension: 'java', editor: 'java' },
  css: { label: 'CSS 样式', extension: 'css', editor: 'css' },
  typescript: { label: 'TypeScript', extension: 'ts', editor: 'typescript' },
  jsx: { label: 'React / JSX', extension: 'jsx', editor: 'javascript' },
  csharp: { label: 'C#', extension: 'cs', editor: 'csharp' },
  json: { label: 'JSON 数据', extension: 'json', editor: 'json' }
};

// Deliberately conservative: short/ambiguous snippets must not choose a toolchain at random.
function syntaxOnly(code) {
  // Preserve line boundaries, but do not interpret examples inside literals or
  // comments as language evidence. Preprocessor directives remain executable syntax.
  return code.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|^[ \t]*#(?![ \t]*(?:include|define|if|ifdef|ifndef|endif|else|elif|pragma|undef|error|line)\b)[^\r\n]*/gm, text => text.replace(/[^\r\n]/g, ' '));
}

export function detectCodeLanguage(source) {
  const code = String(source).trim();
  if (!code) return { language: 'unknown', label: '等待输入代码' };
  const lines=code.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  if(lines.every(line=>/^(?:\$\s+)?(?:(?:npm|npx|pnpm|yarn|bun|pip3?|git|cd|mkdir)\s+(?![=({])\S|(?:node|python3?)(?:\.exe)?\s+(?:--?[\w-]+|[^\s]+\.(?:[cm]?js|py)\b))/i.test(line)))return {language:'shell',label:'这是命令，需要在文件夹中打开 CMD 执行'};
  const result = language => ({ language, label: CODE_LANGUAGES[language].label });
  if (/^(?:<!doctype\s+html\b|<!--|<\/?[a-z][\w-]*(?:\s[^>]*|\s*\/?)>)/i.test(code)) return result('html');
  try { JSON.parse(code); if (/^[\[{]/.test(code)) return result('json'); } catch { /* Not JSON. */ }
  const syntax = syntaxOnly(code);
  if (/\busing\s+System\b|\bConsole\.(?:Write|Read)/.test(syntax)) return result('csharp');
  if (/\bSystem\.out\.|\bpublic\s+static\s+void\s+main\s*\(/.test(syntax)) return result('java');
  // Ignore teaching comments and quoted examples when choosing a C toolchain.
  // Keep newlines so preprocessor directives retain their line boundaries.
  const cSyntax = syntax;
  if (/\b(?:public|private|protected)\s*:/.test(cSyntax) || (/\bclass\s+\w+\s*(?:final\s*)?(?::[^{};]+)?\s*\{/.test(cSyntax) && /#\s*include\b|\bint\s+main\s*\(/.test(cSyntax))) return result('cpp');
  if (/^\s*#\s*include\s*<(?:iostream|vector|string|string_view|array|map|unordered_map|set|unordered_set|algorithm|memory|utility|functional|tuple|queue|stack|deque|list|iterator|numeric|limits|fstream|sstream|iomanip|cstdio|cstdlib|cstring|cmath|thread|mutex|chrono|optional|variant|concepts|ranges|format|span|bits\/stdc\+\+\.h)>|\bstd\s*::|\busing\s+namespace\s+\w+\s*;|\b(?:cout|cin|cerr)\s*(?:<<|>>)|\btemplate\s*</m.test(cSyntax)) return result('cpp');
  if (/^\s*#\s*include\b|\bint\s+main\s*\(/m.test(cSyntax)) return result('c');
  if (/^\s*(?:from\s+[\w.]+\s+import\s|(?:async\s+)?def\s+\w+\s*\(|class\s+\w+(?:\([^)]*\))?\s*:|import\s+[\w.]+\s*$)|\bprint\s*\(|^\s*for\s+.+\s+in\s+.+:\s*$/m.test(syntax)) return result('python');
  if (/\b(?:ReactDOM|createRoot|useState|useEffect)\b|\breturn\s*\(?\s*<[A-Za-z]/.test(syntax) || (/\bimport\b/.test(syntax) && /\bimport\b[^\n]*['"]react(?:-dom[^'"]*)?['"]/.test(code))) return result('jsx');
  if (/^\s*(?:export\s+)?(?:interface\s+\w+|type\s+\w+\s*=)|\b(?:const|let)\s+\w+\s*:\s*(?:string|number|boolean)\b/m.test(syntax)) return result('typescript');
  if (/(?:^|[;}])\s*[^{}]+\{\s*(?:--[\w-]+|[a-z-]+)\s*:[^{}]+[;}]/i.test(syntax) && !/\b(?:const|let|function|return)\b/.test(syntax)) return result('css');
  if (/\b(?:document\.(?:body|head|querySelector|querySelectorAll|getElementById|createElement)|window\.|HTMLElement|addEventListener\s*\()/.test(syntax)) return result('browser-javascript');
  if (/\b(?:console\.(?:log|error|warn)|(?:const|let|var)\s+\w+|function\s+\w+|require\s*\(|module\.exports)|=>|^\s*(?:export\s|import\s.+from\b)/m.test(syntax)) return result('javascript');
  return { language: 'unknown', label: '无法确定语言，请在右侧选择' };
}

export function codeLanguageState(code, requested = 'auto', fallback = '') {
  const detection = detectCodeLanguage(code);
  const useFallback = requested === 'auto' && detection.language === 'unknown' && !!CODE_LANGUAGES[fallback];
  const language = requested === 'auto' ? (useFallback ? fallback : detection.language) : requested;
  const label = requested !== 'auto' ? `${CODE_LANGUAGES[language]?.label || '未知语言'} · 手动指定`
    : useFallback && String(code).trim() ? `暂未确定 · 按${CODE_LANGUAGES[fallback].label}练习运行` : detection.label;
  return { language, label, detection, useFallback };
}

export function resolveCodeLanguage(code, requested = 'auto', fallback = '') {
  if (typeof code !== 'string' || code.length > 1_000_000) throw new Error('代码需要是文本，且不能超过一百万字符。');
  if (!code.trim()) throw new Error('先在下方写入或粘贴代码，再点击运行。');
  const { language } = codeLanguageState(code, requested, fallback);
  if(detectCodeLanguage(code).language==='shell')throw new Error('这是一段命令，不是程序代码。\n请在电脑上打开准备存放项目的文件夹，点击文件夹上方的地址栏，输入 cmd 并按回车，再把命令粘贴到弹出的窗口中执行。\n求知玉的编辑区只运行单文件练习。');
  if (!CODE_LANGUAGES[language]) throw new Error('暂时无法判断这段代码的语言，请在代码栏选择正确语言。');
  return language;
}

export function scratchRunPlan(code, requested = 'auto', fallback = '') {
  const language = resolveCodeLanguage(code, requested, fallback);
  const instructions = {
    css: '这段是 CSS 样式，需要配合 HTML 元素才能看到效果。请将样式放进一个 HTML 文件的 <style> 中。',
    typescript: '已识别为 TypeScript，当前不支持单文件 TypeScript 运行，可用 JavaScript 练习同一概念。',
    jsx: '已识别为 React / JSX 组件，需要项目入口和依赖。求知玉只运行单文件练习，可用单个 HTML 文件练习网页交互。',
    csharp: '已识别为 C#。当前单文件代码页尚未提供 C# 构建。',
    json: '这段是 JSON 数据，本身不会执行。可以在单文件练习中读取和使用它。'
  };
  if (instructions[language]) throw new Error(instructions[language]);
  const className = language === 'java' ? code.match(/\bpublic\s+(?:(?:final|abstract)\s+)?class\s+([A-Za-z_$][\w$]*)/)?.[1] : null;
  // An ASCII name keeps the compiler's own messages readable: gcc converts the
  // file name to the system code page (GBK) but echoes source lines as UTF-8, so a
  // Chinese file name mixes two encodings in one stream.
  return { language, filename: (className || 'main') + '.' + CODE_LANGUAGES[language].extension, browser: language === 'html' || language === 'browser-javascript' };
}
