import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { TutorService } from '../src/tutor-service.js';

async function withDir(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qzy-tutor-'));
  try { await run(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
const jsonReply = data => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(data) } }] }) });

test('key storage is encrypted and settings never return the secret', async () => withDir(async userDataPath => {
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(`encrypted:${s}`), decryptString: b => b.toString().replace('encrypted:', '') };
  const service = new TutorService({ userDataPath, safeStorage, env: {} });
  assert.deepEqual(await service.getTutorSettings(), { configured: false, keySource: null, model: 'deepseek-flash' });
  const settings = await service.saveTutorKey('sk-test-secret');
  assert.deepEqual(settings, { configured: true, keySource: 'local', model: 'deepseek-flash' });
  const saved = await fs.readFile(path.join(userDataPath, 'tutor-key.bin'), 'utf8');
  assert.ok(saved.includes('encrypted:'));
  assert.ok(!JSON.stringify(settings).includes('sk-test-secret'));
  await service.saveTutorKey('');
  assert.equal((await service.getTutorSettings()).configured, false);
}));

test('sends only user-attached code, enables high-effort thinking, validates references and persists exercise history', async () => withDir(async userDataPath => {
  const requests = [];
  const service = new TutorService({ userDataPath, env: { DEEPSEEK_API_KEY: 'sk-env' }, fetchImpl: async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
  return jsonReply({ lesson: '说明', concept: '变量', explanation: '保存数据', task: '声明变量', expected: '获得变量值', answer: '答复', references: [
      { line: 2, text: 'const x = 1;', explanation: '真实行' },
      { line: 40, text: 'invented', explanation: '假行' },
      { line: 1, text: 'wrong text', explanation: '不匹配' }
    ] });
  } });
  const result = await service.sendTutorMessage({ exerciseId: 'exercise_1', message: '这行做什么？', action: 'start', topic: '变量', snapshot: 'let y = 0;\nconst x = 1;', attachCode: true });
  assert.equal(requests[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(requests[0].body.model, 'deepseek-flash');
  assert.equal(requests[0].body.messages[0].content.includes('不要给学习路线'), true);
  assert.deepEqual(requests[0].body.thinking, { type: 'enabled' });
  assert.equal(requests[0].body.reasoning_effort, 'high');
  assert.equal(requests[0].body.max_tokens, 8192);
  assert.match(requests[0].options.headers.Authorization, /^Bearer sk-env$/);
  assert.match(requests[0].body.messages.at(-1).content, /const x = 1/);
  assert.deepEqual(result.references.map(x => x.line), [2]);
  assert.equal(result.concept, '变量');
  assert.equal(result.references[0].snapshotHash, crypto.createHash('sha256').update('let y = 0;\nconst x = 1;').digest('hex'));
  const state = await service.getTutorState('exercise_1');
  assert.equal(state.messages.length, 2);
  assert.equal(state.messages[0].content, '这行做什么？');
  assert.equal(state.messages[1].role, 'assistant');
}));

test('does not transmit a snapshot unless explicitly attached and maps API errors to Chinese', async () => withDir(async userDataPath => {
  let captured;
  const service = new TutorService({ userDataPath, env: { DEEPSEEK_API_KEY: 'key' }, fetchImpl: async (_url, options) => { captured = JSON.parse(options.body); return jsonReply({ lesson: '讲解', answer: '答案', references: [{ line: 1, text: 'secret source', explanation: '' }] }); } });
  const result = await service.sendTutorMessage({ exerciseId: 'e1', message: '解释一下', snapshot: { filename: 'a.js', code: 'secret source', output: 'hidden output', input: 'hidden input', exitCode: 0, running: false } });
  assert.ok(!JSON.stringify(captured).includes('secret source'));
  assert.ok(!JSON.stringify(captured).includes('hidden output'));
  assert.deepEqual(result.references, []);
  service.fetch = async () => ({ ok: false, status: 401 });
  await assert.rejects(service.sendTutorMessage({ exerciseId: 'e2', message: '再试试' }), /密钥无效/);
}));

test('rejects invalid exercise identifiers and duplicate concurrent requests without orphaned history', async () => withDir(async userDataPath => {
  await assert.rejects(new TutorService({ userDataPath }).getTutorState('../escape'), /编号格式/);
  let releaseFirst;
  let count = 0;
  const service = new TutorService({ userDataPath, env: { DEEPSEEK_API_KEY: 'key' }, fetchImpl: async () => {
    const n = ++count;
    if (n === 1) await new Promise(resolve => { releaseFirst = resolve; });
    return jsonReply({ lesson: `lesson${n}`, answer: 'ok', references: [] });
  } });
  const first = service.sendTutorMessage({ exerciseId: 'parallel', message: 'first' });
  while (!releaseFirst) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(service.sendTutorMessage({ exerciseId: 'parallel', message: 'second' }), /正在处理中/);
  releaseFirst();
  await first;
  assert.equal((await service.getTutorState('parallel')).messages.filter(m => m.role === 'assistant').length, 1);
  assert.equal((await service.getTutorState('parallel')).messages.filter(m => m.role === 'user').length, 1);
}));

test('structured attached snapshot sends delimited code, runtime output and input, and references hash full snapshot', async () => withDir(async userDataPath => {
  let sent;
  const service = new TutorService({ userDataPath, env: { DEEPSEEK_API_KEY: 'key' }, fetchImpl: async (_url, options) => { sent = JSON.parse(options.body); return jsonReply({ concept: '循环', explanation: '重复执行', task: '试写循环', expected: '打印三次', answer: '', references: [{ line: 2, text: 'print(x)', explanation: '' }] }); } });
  const snapshot = { filename: 'main.py', language: 'python', code: 'x = 1\nprint(x)', output: 'actual output', input: 'input value', exitCode: 0, running: false, line: 2 };
  const result = await service.sendTutorMessage({ exerciseId: 'structured', message: '解释结果', action: 'ask', snapshot, attachCode: true, exercise: { name: '循环练习', language: 'Python' } });
  const prompt = sent.messages.at(-1).content;
  for (const value of ['actual output', 'input value', '"selectedLine":2', 'main.py']) assert.ok(prompt.includes(value));
  assert.ok(sent.messages[0].content.includes('循环练习'));
  assert.equal(result.references[0].snapshotHash, crypto.createHash('sha256').update(snapshot.code).digest('hex'));
}));

test('failed requests do not persist orphan user messages and HTTP 402 has a clear error', async () => {
  const service = new TutorService({ userDataPath: await fs.mkdtemp(path.join(os.tmpdir(), 'qzy-tutor-fail-')), env: { DEEPSEEK_API_KEY: 'key' }, fetchImpl: async () => ({ ok: false, status: 402 }) });
  try {
    await assert.rejects(service.sendTutorMessage({ exerciseId: 'balance', message: 'hello' }), /余额不足/);
    assert.deepEqual((await service.getTutorState('balance')).messages, []);
  } finally { await fs.rm(service.userDataPath, { recursive: true, force: true }); }
});
