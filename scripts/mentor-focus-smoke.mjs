// Real Electron/Theia workbench + real website observer + IPC + Monaco decorations.
// The isolated AI webview's network response is mocked: no login or AI messages.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const base = path.resolve('artifacts/mentor-focus-check');
await fs.mkdir(base, { recursive: true });
let browser, page;
for (let retry = 0; retry < 35 && !page; retry++) {
  try {
    browser ||= await puppeteer.connect({ browserURL: 'http://127.0.0.1:9223', defaultViewport: null });
    page = (await browser.pages()).find(p => p.url().includes('/lib/frontend/index.html'));
  } catch (error) { if (retry === 34) throw error; }
  if (!page) await new Promise(resolve => setTimeout(resolve, 400));
}
assert(page);
const source = '<!doctype html>\n<button id="demo">按钮</button>\n<style>\n#demo {\n  background-color: steelblue;\n}\n</style>\n<script>\nconsole.log("点击练习");\n</script>';
const oldMarker = { file: '', code: '<button id="demo">按钮</button>' };
const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fixture = '<!doctype html><meta charset="utf-8"><style>body{font:15px/1.8 sans-serif;padding:32px;color:#263b59}textarea{width:90%;margin-top:30px}pre{padding:16px;background:#f3f6fa}.md-code-block{border:1px solid #dde4ed;margin:10px 0}</style><h2>教学回答测试</h2><div data-message-author-role="user"><pre><code class="language-qzy-focus">用户自己的标记文本</code></pre></div><div class="ds-markdown"><p>旧的回答。</p><div class="md-code-block"><div>qzy-focus</div><pre><code class="language-qzy-focus">' + escape(JSON.stringify(oldMarker)) + '</code></pre></div></div><textarea>还没有发送的问题</textarea>';
let ai;
const marker = async (value, streaming = false) => {
  await ai.evaluate(({ value, streaming }) => {
    const response = document.createElement('div'); response.className = 'ds-markdown';
    const prose = document.createElement('p'); prose.textContent = '这一段关键代码控制按钮的颜色。'; response.append(prose);
    const ordinary = document.createElement('pre'); ordinary.innerHTML = '<code class="language-css">button { color: blue; }</code>'; response.append(ordinary);
    const wrapper = document.createElement('div'); wrapper.className = 'md-code-block';
    const label = document.createElement('div'); label.textContent = 'qzy-focus'; wrapper.append(label);
    const pre = document.createElement('pre'), code = document.createElement('code'); code.className = 'language-qzy-focus'; pre.append(code); wrapper.append(pre); response.append(wrapper);
    document.body.append(response);
    const json = JSON.stringify(value);
    code.textContent = streaming ? json.slice(0, -1) : json;
    window.fixturePending = { code, json, wrapper };
  }, { value, streaming });
};
const state = () => page.evaluate(() => {
  const w = window.mentorReview;
  return { id: w.lastMentorId, ids: w.mentorDecorationIds || [], file: w.relative, text: w.editor.editor.document.getText(), message: w.$('[data-slot="message"]').textContent, focused: document.activeElement?.dataset.act };
});
try {
  await page.bringToFront();
  await page.waitForFunction(() => document.querySelector('[data-slot="message"]')?.textContent.startsWith('就绪'), { timeout: 30000 });
  await page.evaluate(async source => {
    const c = window.theia.container, key = [...c._bindingDictionary._map.keys()].find(key => key?.name === 'WidgetManager');
    const w = window.mentorReview = await c.get(key).getOrCreateWidget('qiuzhiyu.two-pane');
    w.editor.editor.getControl().getModel().setValue(source);
  }, source);
  for (let retry = 0; retry < 25 && !ai; retry++) {
    ai = (await browser.pages()).find(p => p.url().startsWith('https://chat.deepseek.com'));
    if (!ai) await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert(ai, 'AI view must exist');
  await ai.setRequestInterception(true);
  ai.on('request', req => {
    if (req.isNavigationRequest() && req.frame() === ai.mainFrame()) void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: fixture });
    else void req.abort();
  });
  await ai.goto('https://chat.deepseek.com/qzy-focus-fixture', { waitUntil: 'domcontentloaded' });
  await ai.waitForFunction(() => !!window.__qzyMentorBridge);
  assert.equal((await state()).ids.length, 0, 'History must not replay a focus command');
  assert.equal(await ai.$eval('.ds-markdown .md-code-block', el => getComputedStyle(el).display), 'none');
  assert.notEqual(await ai.$eval('[data-message-author-role="user"] pre', el => getComputedStyle(el).display), 'none');

  await marker({ file: '', code: 'background-color: steelblue;' }, true);
  await ai.waitForFunction(() => getComputedStyle(window.fixturePending.wrapper).display === 'none');
  assert.equal((await state()).ids.length, 0, 'Partial JSON must not trigger a highlight');
  await ai.evaluate(() => { window.fixturePending.code.textContent = window.fixturePending.json; });
  await page.waitForFunction(() => window.mentorReview.mentorDecorationIds?.length === 1, { timeout: 10000 });
  const first = await state(); assert.equal(first.text.replaceAll('\r\n','\n'), source);
  const highlighted = await page.evaluate(() => window.mentorReview.editor.editor.getControl().getModel().getAllDecorations().filter(d => d.options.className === 'qzy-mentor-focus-line').map(d => d.range));
  assert.equal(highlighted[0].startLineNumber, 5);
  await page.screenshot({ path: path.join(base, '关键代码高亮.png') });
  await ai.screenshot({ path: path.join(base, '网页隐藏内部标记.png') });
  console.log('PASS: actual page observer hides streaming metadata, emits through the main-process IPC, highlights the correct Monaco line, and leaves source unchanged');

  await marker({ file: '', code: 'const later = 42;' });
  await page.waitForFunction(() => window.mentorReview.pendingMentor?.marker.code === 'const later = 42;' && !window.mentorReview.mentorDecorationIds?.length);
  await page.evaluate(() => {
    const model = window.mentorReview.editor.editor.getControl().getModel();
    model.setValue(model.getValue().replace('</script>', 'const later = 42;\n</script>'));
  });
  await page.waitForFunction(() => window.mentorReview.mentorDecorationIds?.length === 1);
  console.log('PASS: code not written yet stays pending; pasting the code automatically resolves the highlight');

  await page.evaluate(() => {
    const model = window.mentorReview.editor.editor.getControl().getModel();
    model.setValue(model.getValue() + '\n<style>\n#one {\n color: blue;\n}\n#two {\n color: blue;\n}\n</style>');
  });
  await marker({ file: '', code: 'color: blue;' });
  await page.waitForFunction(() => window.mentorReview.pendingMentor?.marker.code === 'color: blue;' && !window.mentorReview.mentorDecorationIds?.length);
  await marker({ file: '', code: 'color: blue;', context: '#two {\n color: blue;\n}' });
  await page.waitForFunction(() => window.mentorReview.mentorDecorationIds?.length === 1);
  const duplicate = await page.evaluate(() => window.mentorReview.editor.editor.getControl().getModel().getAllDecorations().filter(d => d.options.className === 'qzy-mentor-focus-line')[0].range.startLineNumber);
  assert.equal(duplicate, 17);
  console.log('PASS: duplicate statements do not guess; real surrounding code resolves the intended occurrence');

  const currentFile = (await state()).file;
  await marker({ file: 'helper.js', code: 'const answer = 42;' });
  await page.waitForFunction(() => window.mentorReview.pendingMentor?.marker.file === 'helper.js');
  assert.equal((await state()).file, currentFile);
  assert.equal((await state()).ids.length, 0);
  await marker({ file: '../outside.js', code: 'const answer = 42;' });
  await ai.waitForFunction(() => getComputedStyle(window.fixturePending.wrapper).display === 'none');
  await page.evaluate(() => window.mentorReview.refresh());
  assert.equal((await state()).file, currentFile);
  assert.equal((await state()).ids.length, 0);
  console.log('PASS: markers for other files cannot switch the current exercise');

  await page.evaluate(() => window.mentorReview.action('follow-mentor'));
  await marker({ file: '', code: 'const later = 42;' });
  await page.waitForFunction(() => window.mentorReview.pendingMentor?.marker.code === 'const later = 42;');
  assert.equal((await state()).ids.length, 0);
  await page.evaluate(() => window.mentorReview.action('follow-mentor'));
  await page.waitForFunction(() => window.mentorReview.mentorDecorationIds?.length === 1);
  const extracted = await page.evaluate(() => window.mentorReview.service.extractCode());
  assert(extracted.length > 0);
  assert(extracted.every(block => !block.code.includes('"file"') && !block.language.includes('qzy-focus')));
  assert.equal(await ai.$eval('textarea', el => el.value), '还没有发送的问题');
  console.log('PASS: follow can pause/resume; metadata is excluded from code import; input text stays untouched');

  await page.evaluate(() => window.mentorReview.action('prompt'));
  const previewPrompt = await page.$eval('[data-slot="prompt-preview"]', el => el.value);
  assert(previewPrompt.includes('qzy-focus'));
  assert(!previewPrompt.includes('文件：' + currentFile));
  assert(!previewPrompt.includes('const later = 42;'));
  await page.keyboard.press('Escape');
  await fs.writeFile(path.join(base, 'result.json'), JSON.stringify({ passed: true, realIPC: true, streamingHidden: true, sourceUnchanged: true, latePaste: true, duplicates: true, ignoresOtherFiles: true, importFiltered: true, websiteResponse: 'local network fixture; no AI messages' }, null, 2));
} finally {
  await page.evaluate(async () => { for (const editor of window.mentorReview?.editors.all || []) if (editor.saveable.dirty) await editor.saveable.save(); }).catch(() => {});
  await browser.close();
}
