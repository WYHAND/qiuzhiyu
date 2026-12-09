import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { insideProject, instrumentHtml } from '../src/project-utils.js';
import { extractFencedCode, buildContext, buildPrompt } from '../src/text-utils.js';

async function fixture(fn) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'qzy-test-'));
  const root = path.join(parent, 'project');
  await fs.mkdir(root);
  try { await fn({ parent, root }); } finally { await fs.rm(parent, { recursive: true, force: true }); }
}

test('insideProject permits existing and new nested paths within canonical root', async () => fixture(async ({ root }) => {
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'src', 'main.js'), 'ok');
  assert.equal(await insideProject(root, 'src/main.js', { existing: true }), path.join(root, 'src', 'main.js'));
  assert.equal(await insideProject(root, 'new/deep/file.js'), path.join(root, 'new', 'deep', 'file.js'));
}));

test('insideProject rejects traversal, absolute paths, root itself and missing existing files', async () => fixture(async ({ root, parent }) => {
  for (const rel of ['../outside', path.join(parent, 'outside'), '.', '']) {
    await assert.rejects(insideProject(root, rel));
  }
  await assert.rejects(insideProject(root, 'missing.js', { existing: true }), /尚未创建/);
}));

test('insideProject blocks file symlinks and directory symlinks escaping the project', async () => fixture(async ({ root, parent }) => {
  const outside = path.join(parent, 'secret.txt');
  await fs.writeFile(outside, 'secret');
  await fs.symlink(outside, path.join(root, 'secret-link.txt'));
  await fs.symlink(parent, path.join(root, 'outside-dir'), 'junction');
  await assert.rejects(insideProject(root, 'secret-link.txt', { existing: true }), /链接指向/);
  await assert.rejects(insideProject(root, 'outside-dir/secret.txt', { existing: true }), /链接指向/);
}));

test('instrumentHtml annotates markup in a served copy without changing raw text or comments', () => {
  const source = '<!doctype html>\n<!-- <b>comment</b> -->\n<div id="x">Hi</div>\n<script>const s = "<b>";</script>\n<style>.x { content: "<i>" }</style>';
  const result = instrumentHtml(source, 'pages\\index.html');
  assert.match(result, /<div id="x" data-qzy-source=/);
  assert.match(result, /<script data-qzy-source=/);
  assert.match(result, /<style data-qzy-source=/);
  assert.match(result, /<!-- <b>comment<\/b> -->/);
  assert.match(result, /const s = "<b>"/);
  assert.match(result, /content: "<i>"/);
  assert.equal(source.includes('data-qzy-source'), false);
  const encoded = result.match(/data-qzy-source="([^"]+)"/)[1];
  assert.deepEqual(JSON.parse(decodeURIComponent(encoded)), { filename: 'pages/index.html', line: 3 });
});

test('extractFencedCode extracts multiple labeled and unlabeled fences', () => {
  assert.deepEqual(extractFencedCode('Intro\n```js title\nconsole.log(1);\n```\n```\nplain\n```'), [
    { language: 'js', code: 'console.log(1);' }, { language: 'text', code: 'plain' }
  ]);
});

test('source locations remain accurate after multiline scripts, styles and textarea content', () => {
  const source = '<!doctype html>\n<html>\n<head>\n<style>\nbody { color: blue; }\n</style>\n<script>\nconst fake = "<button>";\n</script>\n</head>\n<body>\n<button id="counter">0</button>\n<textarea>\n<i>text only</i>\n</textarea>\n<p>End</p>\n</body>\n</html>';
  const result = instrumentHtml(source, 'index.html');
  const locations = [...result.matchAll(/data-qzy-source="([^"]+)"/g)].map(m => JSON.parse(decodeURIComponent(m[1])).line);
  assert.deepEqual(locations, [2, 3, 4, 7, 11, 12, 13, 16]);
});

test('buildContext clips source and logs while retaining real output framing', () => {
  const context = buildContext({ filename: 'src/app.js', code: 'c'.repeat(25000), logs: 'old'.repeat(5000) });
  assert.ok(context.includes('文件：src/app.js'));
  assert.ok(context.includes('c'.repeat(24000)));
  assert.ok(!context.includes('c'.repeat(24001)));
  assert.ok(context.includes('old'.repeat(4000)));
  assert.ok(!context.includes('old'.repeat(4001)));
  assert.ok(context.includes('我的问题：'));
  assert.ok(buildContext({ filename: 'a', code: '', logs: '' }).includes('尚未运行'));
});

test('buildPrompt inserts the learning goal and supports optional background fields', () => {
  const prompt = buildPrompt('网页', '初学者', '个人主页');
  assert.ok(prompt.includes('主题：网页'));
  assert.ok(prompt.includes('已有基础：初学者'));
  assert.ok(prompt.includes('希望做出的成果：个人主页'));
  assert.ok(!buildPrompt('  C 语言  ', '', '').includes('undefined'));
  assert.ok(buildPrompt('  C 语言  ', '', '').includes('主题：C 语言\n'));
  assert.ok(buildPrompt('', '', '').includes('主题：尚未填写'));
});


