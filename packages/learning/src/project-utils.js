import path from 'node:path';
import fs from 'node:fs/promises';

export async function insideProject(root, relative, { existing = false } = {}) {
  if (!root) throw new Error('请先打开项目文件夹。');
  if (!relative || path.isAbsolute(relative) || /^[a-z]:/i.test(relative) || relative.includes('\0')) {
    throw new Error('请输入项目内的相对文件路径。');
  }
  const base = await fs.realpath(root);
  const target = path.resolve(base, relative);
  const contains = value => value === base || (!path.relative(base, value).startsWith('..' + path.sep) && path.relative(base, value) !== '..' && !path.isAbsolute(path.relative(base, value)));
  if (!contains(target) || target === base) throw new Error('文件必须位于当前项目内。');
  let ancestor = target;
  while (true) {
    try {
      const actual = await fs.realpath(ancestor);
      if (!contains(actual)) throw new Error('文件或目录链接指向了项目之外。');
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (existing) throw new Error('文件尚未创建，请先完成文件和代码。');
      ancestor = path.dirname(ancestor);
    }
  }
  return target;
}

export function instrumentHtml(text, filename) {
  const sourceName = String(filename).replace(/\\/g, '/');
  const raw = /<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>/ig;
  const tag = /<!--(?:[\s\S]*?)-->|<![^>]*>|<\/?[A-Za-z][^>]*>/g;
  let output = '';
  let cursor = 0;
  let rawMatch;
  while ((rawMatch = raw.exec(text))) {
    output += instrumentTags(text.slice(cursor, rawMatch.index), text.slice(0, cursor).split('\n').length - 1, sourceName, tag);
    const openingEnd = rawMatch[0].indexOf('>') + 1;
    const closingStart = rawMatch[0].lastIndexOf('<');
    output += instrumentTags(rawMatch[0].slice(0, openingEnd), text.slice(0, rawMatch.index).split('\n').length - 1, sourceName, tag);
    output += rawMatch[0].slice(openingEnd, closingStart) + rawMatch[0].slice(closingStart);
    cursor = raw.lastIndex;
  }
  output += instrumentTags(text.slice(cursor), text.slice(0, cursor).split('\n').length - 1, sourceName, tag);
  return output;
}

function instrumentTags(text, precedingLines, filename, tagPattern) {
  tagPattern.lastIndex = 0;
  return text.replace(tagPattern, (value, localOffset) => {
    if (value.startsWith('<!--') || value.startsWith('<!') || /^<\//.test(value)) return value;
    if (/\sdata-qzy-source\s*=/.test(value)) return value;
    const line = text.slice(0, localOffset).split('\n').length;
    const encoded = encodeURIComponent(JSON.stringify({ filename, line: line + precedingLines }));
    return value.replace(/\s*\/?>$/, ending => ` data-qzy-source="${encoded}"${ending}`);
  });
}

export { extractFencedCode, buildContext, buildPrompt } from './text-utils.js';

