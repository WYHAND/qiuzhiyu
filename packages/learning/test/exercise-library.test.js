import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { ExerciseLibrary, conversationUrl } from '../src/exercise-library.js';
import { scratchRunPlan } from '../src/code-language.js';
import { insideProject } from '../src/project-utils.js';
import { renderExercisePanel } from '../src/exercise-panel.js';

async function fixture(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'qzy-library-test-'));
  try { await fn(root); }
  finally {
    const relative = path.relative(path.resolve(os.tmpdir()), path.resolve(root));
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) await fs.rm(root, { recursive: true, force: true });
  }
}

test('language exercises keep independent real source/data, chat associations and active exercise across restart', () => fixture(async root => {
  const library = new ExerciseLibrary(root); await library.initialize();
  const c = library.describe(library.get());
  const cpp = await library.create('cpp');
  const c2 = await library.create('c');
  assert.equal(c2.name, '练习2'); assert.equal(cpp.name, '练习1');
  await fs.writeFile(path.join(c.root, c.relative), '#include <stdio.h>\nint main(){return 0;}');
  await fs.writeFile(path.join(c.root, 'data.txt'), 'saved input');
  await fs.writeFile(path.join(cpp.root, cpp.relative), '#include <iostream>');
  const chat = 'https://chat.deepseek.com/a/chat/s/c-learning-123';
  await library.bind(c.id, chat);
  await library.activate(cpp.id);
  await library.rename(c.id, '输入与输出');
  const restarted = new ExerciseLibrary(root); await restarted.initialize();
  assert.equal(restarted.get().id, cpp.id);
  const resumed = await restarted.activate(c.id);
  assert.equal(resumed.chatUrl, chat); assert.equal(resumed.title, 'C · 输入与输出');
  assert.equal(await fs.readFile(path.join(resumed.root, 'data.txt'), 'utf8'), 'saved input');
  assert.match(await fs.readFile(path.join(resumed.root, resumed.relative), 'utf8'), /stdio/);
  assert.match(await fs.readFile(path.join(cpp.root, cpp.relative), 'utf8'), /iostream/);
}));

test('old draft is migrated once without overwriting or deleting original code', () => fixture(async root => {
  const old = path.join(root, 'learning-scratch', '自由代码.txt');
  await fs.mkdir(path.dirname(old), { recursive: true }); await fs.writeFile(old, 'print("original")');
  const library = new ExerciseLibrary(root); await library.initialize();
  const item = library.describe(library.get());
  assert.equal(item.language, 'python'); assert.equal(item.name, '原有草稿');
  assert.equal(await fs.readFile(path.join(item.root, item.relative), 'utf8'), 'print("original")');
  await fs.writeFile(old, 'another old value');
  const restarted = new ExerciseLibrary(root); await restarted.initialize();
  assert.equal(restarted.snapshot().exercises.length, 1);
  assert.equal(await fs.readFile(path.join(item.root, item.relative), 'utf8'), 'print("original")');
  assert.equal(await fs.readFile(old, 'utf8'), 'another old value');
}));

test('manual running language survives switching and restart independently per exercise', () => fixture(async root => {
  const library = new ExerciseLibrary(root); await library.initialize();
  const first = library.describe(library.get()), second = await library.create('python');
  await library.setRuntimeLanguage(first.id, 'cpp');
  await library.activate(second.id);
  assert.equal(library.describe(library.get()).runtimeLanguage, 'auto');
  const restarted = new ExerciseLibrary(root); await restarted.initialize();
  assert.equal((await restarted.activate(first.id)).runtimeLanguage, 'cpp');
  await restarted.setRuntimeLanguage(first.id, 'auto');
  const again = new ExerciseLibrary(root); await again.initialize();
  assert.equal(again.describe(again.get()).runtimeLanguage, 'auto');
  await assert.rejects(again.setRuntimeLanguage(first.id, '__proto__'), /有效/);
}));

test('concurrent creates serialize, duplicate conversations and unsafe inputs are rejected', () => fixture(async root => {
  const library = new ExerciseLibrary(root); await library.initialize();
  const created = await Promise.all([library.create('c'), library.create('c'), library.create('c')]);
  assert.deepEqual(created.map(item => item.name), ['练习2', '练习3', '练习4']);
  await library.bind(created[0].id, 'https://chat.deepseek.com/a/chat/s/abc');
  await assert.rejects(library.bind(created[1].id, 'https://chat.deepseek.com/a/chat/s/abc'), /已经属于/);
  for (const url of ['https://evil.com/a/chat/s/abc', 'javascript:alert(1)', 'https://chat.deepseek.com/', 'https://chat.deepseek.com@evil.com/a/chat/s/abc']) assert.equal(conversationUrl(url), null);
  assert.equal(conversationUrl('https://chat.deepseek.com/a/chat/s/abc/?x=1#test'), 'https://chat.deepseek.com/a/chat/s/abc');
  await assert.rejects(library.create('../outside'), /有效的语言/);
  await assert.rejects(library.rename(created[0].id, '\n'), /名称/);
  const before = await fs.readFile(library.index, 'utf8');
  await assert.rejects(library.rename(created[0].id, created[1].name), /同名/);
  assert.equal(await fs.readFile(library.index, 'utf8'), before);
}));

test('a corrupt catalogue is preserved rather than reset to an empty library', () => fixture(async root => {
  const library = new ExerciseLibrary(root); await library.initialize();
  await fs.writeFile(library.index, '{broken');
  await assert.rejects(new ExerciseLibrary(root).initialize(), /原文件已保留/);
  assert.equal(await fs.readFile(library.index, 'utf8'), '{broken');
}));

async function serviceClass() {
  const source = (await fs.readFile(new URL('../src/learning-service.js', import.meta.url), 'utf8')).replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  return vm.runInNewContext(source + '\nLearningService;', { fs, path, os, process, promisify, execFile, scratchRunPlan, insideProject });
}

test('stopping during syntax preparation prevents a program from starting later', () => fixture(async root => {
  const Service = await serviceClass(), service = new Service();
  service.root = service.scratchRoot = await fs.realpath(root);
  let openCheck, finishCheck;
  const checking = new Promise(resolve => { openCheck = resolve; });
  const paused = new Promise(resolve => { finishCheck = resolve; });
  service.checkSyntax = async () => { openCheck(); await paused; return { ok: true }; };
  service.requireEnvironment = async () => assert.fail('cancelled run must not reach tool startup');
  const run = service.runScratch('print(42)', 'python');
  await checking;
  assert.equal((await service.getStatus()).phase, 'preparing');
  await service.stop();
  finishCheck();
  assert.equal((await run).cancelled, true);
  assert.equal((await service.getStatus()).running, false);
}));

test('overlapping saves both finish and persist their distinct fields', () => fixture(async root => {
  const Service = await serviceClass(), service = new Service();
  service.stateFile = path.join(root, 'settings.json');
  await Promise.all([service.saveState({ topic: 'C' }), service.saveState({ notes: '留存笔记' })]);
  assert.deepEqual(JSON.parse(await fs.readFile(service.stateFile, 'utf8')), { topic: 'C', notes: '留存笔记' });
}));

test('actual scratch method keeps the same working directory and files between runs', () => fixture(async root => {
  const Service = await serviceClass(), service = new Service();
  service.scratchRoot = service.root = await fs.realpath(root);
  service.exercise = { relative: 'main.py' };
  service.runFile = async (relative, { root: directory }) => ({ directory, relative, data: await fs.readFile(path.join(directory, 'data.txt'), 'utf8').catch(() => null) });
  const first = await service.runScratch('print(1)');
  await fs.writeFile(path.join(first.directory, 'data.txt'), 'persisted');
  const second = await service.runScratch('print(2)');
  assert.equal(first.directory, second.directory); assert.equal(second.data, 'persisted');
  assert.equal(await fs.readFile(path.join(second.directory, second.relative), 'utf8'), 'print(2)');
  assert.equal(service.sourceAliases.get(second.relative), 'main.py');
}));

test('switching exercise isolates tutor state and keeps historical webpage URLs on disk', () => fixture(async root => {
  const library = new ExerciseLibrary(root);
  await library.initialize();
  const first = library.describe(library.get());
  const second = await library.create('python');
  const oldUrl = 'https://chat.deepseek.com/a/chat/s/historical';
  await library.bind(first.id, oldUrl);
  const Service = await serviceClass();
  const service = new Service();
  service.library = library;
  const requests = [];
  service.tutor = {
    getTutorState: exerciseId => ({ exerciseId }),
    sendTutorMessage: request => { requests.push(request); return { answer: '说明' }; },
  };
  await service.openExercise(first.id);
  assert.equal(service.root, await fs.realpath(first.root));
  assert.equal(service.getTutorState(first.id).exerciseId, first.id);
  await service.openExercise(second.id);
  assert.equal(service.root, await fs.realpath(second.root));
  assert.equal(library.get(first.id).chatUrl, oldUrl);
  assert.equal(service.getTutorRunSnapshot(first.id), null);
  assert.throws(() => service.sendTutorMessage({ exerciseId: first.id, message: '旧练习' }), /练习已切换/);
  assert.throws(() => service.sendTutorMessage({ message: '未指定练习' }), /请先打开/);
  service.sendTutorMessage({ exerciseId: second.id, message: '开始', action: 'start', exercise: { language: 'c' } });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].exercise.language, 'python');
}));

test('the tutor receives the local run version, submitted input and output for the active exercise', () => fixture(async root => {
  const library = new ExerciseLibrary(root);
  await library.initialize();
  const first = await library.create('python');
  const second = await library.create('c');
  const Service = await serviceClass();
  const service = new Service();
  service.library = library;
  await service.openExercise(first.id);
  service.runFile = async () => {
    service.trackTutorInput('18\b7\r25\r');
    service.updateTutorRunOutput('42', 0);
    return { kind: 'console' };
  };
  const code = 'print(int(input()) + int(input()))';
  await service.runScratch(code);
  const snapshot = service.getTutorRunSnapshot(first.id);
  assert.equal(snapshot.code, code);
  assert.equal(snapshot.filename, 'main.py');
  assert.equal(snapshot.input, '17\n25\n');
  assert.equal(snapshot.output, '42');
  assert.equal(snapshot.exitCode, 0);
  await fs.writeFile(path.join(first.root, first.relative), 'print(999)');
  assert.equal(service.getTutorRunSnapshot(first.id).code, code);
  await service.openExercise(second.id);
  assert.equal(service.getTutorRunSnapshot(first.id), null);
  assert.equal(service.getTutorRunSnapshot(second.id), null);
}));

test('mismatched code is copied into its real language without stealing the old chat', () => fixture(async root => {
  const library = new ExerciseLibrary(root); await library.initialize();
  const first = library.describe(library.get());
  await library.bind(first.id, 'https://chat.deepseek.com/a/chat/s/c-chat');
  const Service = await serviceClass(), service = new Service();
  service.library = library; service.exercise = library.describe(library.get());
  const copy = await service.copyExerciseCode(first.id, 'python', 'print("你好")');
  assert.equal(copy.language, 'python'); assert.equal(copy.file, 'main.py');
  assert.equal(copy.chatUrl, null);
  assert.equal(await fs.readFile(path.join(copy.root, copy.relative), 'utf8'), 'print("你好")');
  assert.equal(library.get(first.id).chatUrl, 'https://chat.deepseek.com/a/chat/s/c-chat');
  await assert.rejects(service.copyExerciseCode('missing', 'python', 'x'), /练习已切换/);
}));

test('exercise panel escapes names and offers explicit create, continue and rename', () => {
  const html = renderExercisePanel({ activeId: 'a', exercises: [{ id: 'a', name: '<img onerror=evil()>', language: 'c', chatUrl: null }] }, 'c');
  assert(!html.includes('<img onerror')); assert(html.includes('&lt;img'));
  for (const action of ['exercise-open', 'exercise-create-form', 'exercise-rename', 'exercise-folder']) assert(html.includes(action));
});
