export const FOCUS_LANGUAGE = 'qzy-focus';

export function normalizeFocusMarker(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.code !== 'string' || !value.code.trim() || value.code.length > 4000) return null;
  const file = value.file == null ? '' : value.file;
  if (typeof file !== 'string' || file.length > 500 || /[\0\r\n]/.test(file)) return null;
  const normalized = file.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (/^(?:\/|[a-z]:|[a-z]+:\/\/)/i.test(normalized) || normalized.split('/').includes('..')) return null;
  if (value.context != null && (typeof value.context !== 'string' || value.context.length > 8000)) return null;
  return { file: normalized, code: value.code.replace(/\r\n?/g, '\n').trim(), context: (value.context || '').replace(/\r\n?/g, '\n').trim() };
}

function occurrences(source, needle) {
  const found = [];
  for (let offset = 0; (offset = source.indexOf(needle, offset)) !== -1; offset++) {
    found.push({ start: offset, end: offset + needle.length });
    if (found.length > 200) break;
  }
  if (found.length) return found;
  // Permit indentation differences, while preserving the actual code on each line.
  const lines = source.split('\n'), wanted = needle.split('\n');
  let offset = 0;
  for (let i = 0; i <= lines.length - wanted.length; i++) {
    if (wanted.every((line, n) => line.trim() === lines[i + n].trim())) {
      const start = offset + lines[i].indexOf(wanted[0].trim());
      const last = i + wanted.length - 1;
      const end = offset + lines.slice(i, last).reduce((n, line) => n + line.length + 1, 0) + lines[last].trimEnd().length;
      found.push({ start, end });
    }
    offset += lines[i].length + 1;
  }
  return found;
}

export function resolveFocusRange(text, value) {
  const marker = normalizeFocusMarker(value);
  if (!marker) return { status: 'invalid' };
  const source = String(text).replace(/\r\n?/g, '\n');
  let matches = occurrences(source, marker.code);
  if (marker.context) {
    const contexts = occurrences(source, marker.context);
    matches = matches.filter(match => contexts.some(context => match.start >= context.start && match.end <= context.end));
  }
  if (!matches.length) return { status: 'missing' };
  if (matches.length !== 1) return { status: 'ambiguous' };
  const position = offset => {
    const before = source.slice(0, offset).split('\n');
    return { line: before.length, column: before.at(-1).length + 1 };
  };
  const start = position(matches[0].start), end = position(matches[0].end);
  return { status: 'matched', range: { startLineNumber: start.line, startColumn: start.column, endLineNumber: end.line, endColumn: end.column } };
}

export function focusInstructions() {
  return `【软件内部的讲解定位约定】
当你讲到一段关键代码，用正常正文把代码和作用讲清楚。先完整写完本轮代码、讲解和问题；在整条回答最末尾，与正文空两行，再附上一个独立的 qzy-focus 代码块，内容为 JSON。标注必须放在回答末尾，不夹在代码和讲解中间，不占用正常代码块。求知玉读取后高亮对应代码，粘贴或导入代码时会移除这个专用备注块；网页适配可用时也会隐藏它。正常示例代码仍用真实语言代码块。
file 填我提供的当前练习文件名；尚不知道实际文件名时填空字符串，表示当前文件。code 必须是本次解释的关键语句或连续几行真实代码，逐字引用，不能写省略号、行号或描述。优先引用我提供的当前代码；新教的代码可引用本轮给出的内容，软件等我写入后再定位。同一句有多处时，加 context 字段，引用含该句的真实上下文来区分。每轮通常只标记一处最核心的代码。
下面仅演示格式，不能把示例标记原样当作本轮定位：
\`\`\`qzy-focus
{"file":"","code":"background-color: blue;","context":"#myButton {\\n  background-color: blue;\\n}"}
\`\`\`
不要为标注另加“备注”等普通标题或说明，不要把定位块写进普通示例代码、源码注释或字符串，不要求我手工输入标记，不解释标记本身，也不声称已经找到/修改/运行了我的文件。需要提及高亮时可称为“蓝色高亮的这行”，颜色是软件讲解高亮，不是源码字符的语法颜色。没有具体代码时不用标记。`;
}

