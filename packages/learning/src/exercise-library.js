import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { CODE_LANGUAGES, detectCodeLanguage } from './code-language.js';
import { EXERCISE_LANGUAGES } from './exercise-library-labels.js';
export { EXERCISE_LANGUAGES } from './exercise-library-labels.js';

export function conversationUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin !== 'https://chat.deepseek.com' || url.username || url.password) return null;
    if (!/^\/a\/chat\/s\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) return null;
    return url.origin + url.pathname.replace(/\/$/, '');
  } catch { return null; }
}

export const exerciseTitle = item => `${EXERCISE_LANGUAGES[item.language]} · ${item.name}`;
const nameOf = value => {
  const name = String(value || '').trim();
  if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) throw new Error('练习名称需要为 1～60 个可见字符。');
  return name;
};

// One serial writer owns the catalogue. Code/data files are ordinary files in
// separate exercise directories; catalogue writes never rewrite learner source.
export class ExerciseLibrary {
  constructor(userData) {
    this.base = path.join(userData, 'learning-library');
    this.index = path.join(this.base, 'library.json');
    this.tail = Promise.resolve();
  }
  async initialize() {
    await fs.mkdir(this.base, { recursive: true });
    try {
      this.data = JSON.parse(await fs.readFile(this.index, 'utf8'));
      if (this.data.version !== 1 || !Array.isArray(this.data.exercises)) throw new Error('目录格式不正确');
      for (const item of this.data.exercises) {
        if (!/^[a-f0-9-]{36}$/.test(item.id) || !EXERCISE_LANGUAGES[item.language] || !/^[a-zA-Z0-9_.-]+$/.test(item.file)) throw new Error('练习记录不正确');
        nameOf(item.name);
        if (item.runtimeLanguage !== undefined && item.runtimeLanguage !== 'auto' && !Object.hasOwn(CODE_LANGUAGES, item.runtimeLanguage)) throw new Error('运行语言不正确');
        if (item.chatUrl && conversationUrl(item.chatUrl) !== item.chatUrl) throw new Error('对话地址不正确');
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('学习目录无法读取，原文件已保留，请先恢复或备份 learning-library/library.json。' + error.message);
      this.data = { version: 1, activeId: null, exercises: [] };
      let old = '';
      try { old = await fs.readFile(path.join(path.dirname(this.base), 'learning-scratch', '自由代码.txt'), 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const detected = detectCodeLanguage(old).language;
      const language = EXERCISE_LANGUAGES[detected] ? detected : old.trim() ? 'other' : 'c';
      const item = await this.add(language, old.trim() ? '原有草稿' : '练习1', old);
      this.data.activeId = item.id;
      await this.persist();
    }
    return this.snapshot();
  }
  enqueue(fn) {
    const job = this.tail.then(fn);
    this.tail = job.catch(() => {});
    return job;
  }
  directory(item) { return path.join(this.base, item.language, item.id); }
  describe(item) { return { ...item, runtimeLanguage: item.runtimeLanguage || 'auto', title: exerciseTitle(item), root: this.directory(item), relative: item.file }; }
  snapshot() { return { activeId: this.data.activeId, exercises: this.data.exercises.map(item => this.describe(item)) }; }
  get(id = this.data.activeId) {
    const item = this.data.exercises.find(item => item.id === id);
    if (!item) throw new Error('这个练习不存在，请刷新学习目录。');
    return item;
  }
  nextName(language) {
    const names = new Set(this.data.exercises.filter(item => item.language === language).map(item => item.name));
    let n = 1; while (names.has('练习' + n)) n++;
    return '练习' + n;
  }
  async persist() {
    const temporary = this.index + '.' + crypto.randomUUID() + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(this.data, null, 2), 'utf8');
    await fs.rename(temporary, this.index);
  }
  async add(language, name, code = '') {
    if (!EXERCISE_LANGUAGES[language]) throw new Error('请选择有效的语言分类。');
    name = nameOf(name || this.nextName(language));
    if (this.data.exercises.some(item => item.language === language && item.name === name)) throw new Error('这个分类里已经有同名练习，请换个名字。');
    const item = { id: crypto.randomUUID(), language, name, file: language === 'html' ? 'index.html' : 'main.' + (CODE_LANGUAGES[language]?.extension || 'txt'), chatUrl: null, createdAt: new Date().toISOString() };
    await fs.mkdir(this.directory(item), { recursive: true });
    await fs.writeFile(path.join(this.directory(item), item.file), code, { encoding: 'utf8', flag: 'wx' });
    this.data.exercises.push(item);
    return item;
  }
  create(language, name, code = '') { return this.enqueue(async () => {
    if (typeof code !== 'string' || code.length > 1_000_000) throw new Error('练习代码过长，无法复制。');
    const before = structuredClone(this.data);
    try { const item = await this.add(language, name, code); await this.persist(); return this.describe(item); }
    catch (error) { this.data = before; throw error; }
  }); }
  change(fn) { return this.enqueue(async () => {
    const before = structuredClone(this.data);
    try { const result = fn(); await this.persist(); return result; }
    catch (error) { this.data = before; throw error; }
  }); }
  activate(id) { return this.change(() => { const item = this.get(id); this.data.activeId = id; return this.describe(item); }); }
  setRuntimeLanguage(id, language) { return this.change(() => {
    if (language !== 'auto' && !Object.hasOwn(CODE_LANGUAGES, language)) throw new Error('请选择有效的运行语言。');
    const item = this.get(id); item.runtimeLanguage = language; return this.describe(item);
  }); }
  rename(id, name) { return this.change(() => {
    const item = this.get(id); name = nameOf(name);
    if (this.data.exercises.some(other => other.id !== id && other.language === item.language && other.name === name)) throw new Error('这个分类里已经有同名练习。');
    item.name = name; return this.describe(item);
  }); }
  bind(id, value) { return this.change(() => {
    const url = conversationUrl(value);
    if (!url) throw new Error('请先在 DeepSeek 中打开一个已经发送过消息的对话。');
    const other = this.data.exercises.find(item => item.id !== id && item.chatUrl === url);
    if (other) throw new Error('这个对话已经属于“' + exerciseTitle(other) + '”，请打开该练习，或换一个对话。');
    const item = this.get(id); item.chatUrl = url; return this.describe(item);
  }); }
}
