import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

// All fixture writes stay in artifacts; no learner project is created or changed.
const root = path.resolve('artifacts/two-pane-project');
const source = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: "Microsoft YaHei", sans-serif; background: #f8fafc; color: #35445b; }
main { text-align: center; padding: 24px; }
h1 { font-size: 22px; font-weight: 500; }
p { font-size: 13px; color: #8290a3; }
button { margin-top: 10px; min-width: 100px; padding: 13px 28px; border: 1px solid #cbd9ed; border-radius: 10px; background: #eaf1fb; color: #436da8; font-size: 20px; cursor: pointer; }
</style>
</head>
<body>
<main>
<p>我的第一个交互</p>
<h1>点击一次，数字加一</h1>
<button id="counter" onclick="this.textContent=Number(this.textContent)+1">0</button>
<p>改变下方代码，观察上方结果。</p>
</main>
</body>
</html>`;
const buttonLine = source.split('\n').findIndex(line => line.includes('id="counter"')) + 1;
await fs.mkdir(root, { recursive: true });
await fs.writeFile(path.join(root, 'index.html'), source);
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
let page;
try {
  page = (await browser.pages()).find(x => x.url().includes('/lib/frontend/index.html'));
  assert(page, 'App must be running');
  await page.waitForFunction(() => document.querySelector('[data-slot="message"]')?.textContent.startsWith('就绪'));
  await page.evaluate(async root => {
    const c = window.theia.container;
    const key = [...c._bindingDictionary._map.keys()].find(k => k?.name === 'WidgetManager');
    window.qzySmokeWidget = await c.get(key).getOrCreateWidget('qiuzhiyu.two-pane');
    const w = window.qzySmokeWidget;
    w.root = await w.service.setRoot(root);
    await w.openFile('index.html');
    await w.action('run');
  }, root);
  await page.waitForFunction(() => {
    const control = window.qzySmokeWidget.editor.editor.getControl(), layout = control.getLayoutInfo();
    return layout.width > 300 && layout.height > 80 && document.querySelectorAll('.qzy-editor .view-line').length > 3;
  }, { timeout: 10000 });
  const preview = (await browser.pages()).find(x => x.url().startsWith('http://127.0.0.1:') && x.url().includes('/index.html'));
  assert(preview, 'Native preview must load actual HTML');
  await preview.waitForFunction(() => !!window.__qzyHighlight);
  assert.equal(await preview.$eval('#counter', el => el.textContent), '0');
  await preview.click('#counter');
  assert.equal(await preview.$eval('#counter', el => el.textContent), '1');
  const simultaneous = await page.evaluate(async line => {
    const w = window.qzySmokeWidget;
    w.editor.editor.cursor = { line: line - 1, character: 0 };
    await w.action('highlight');
    return { mode: w.mode, codeHidden: document.querySelector('[data-stage="code"]').hidden, effectHidden: document.querySelector('[data-stage="effect"]').hidden, message: document.querySelector('[data-slot="message"]').textContent };
  }, buttonLine);
  assert.equal(simultaneous.mode, 'code');
  assert.equal(simultaneous.codeHidden, false);
  assert.equal(simultaneous.effectHidden, false);
  assert.match(simultaneous.message, /1 个元素已在上方高亮/);
  assert(await preview.$eval('#counter', el => el.getAnimations().length > 0));
  await page.evaluate(async () => window.qzySmokeWidget.action('inspect'));
  await preview.click('#counter');
  await page.waitForFunction(line => window.qzySmokeWidget.editor.editor.cursor.line === line - 1 && document.querySelector('[data-slot="message"]').textContent.includes('已定位'), {}, buttonLine);
  assert.equal(await preview.$eval('#counter', el => el.textContent), '1', 'Inspect must not invoke button business action');
  await page.evaluate(async () => window.qzySmokeWidget.action('inspect'));
  await preview.click('#counter');
  assert.equal(await preview.$eval('#counter', el => el.textContent), '2', 'Normal page interaction restored');

  // Editing real source and rerunning must change the actual preview.
  await page.evaluate(async () => {
    const w = window.qzySmokeWidget, model = w.editor.editor.getControl().getModel();
    model.setValue(model.getValue().replace('>0</button>', '>10</button>'));
    await w.action('run');
  });
  await preview.waitForFunction(() => document.querySelector('#counter')?.textContent === '10' && !!window.__qzyHighlight);
  assert.match(await fs.readFile(path.join(root, 'index.html'), 'utf8'), />10<\/button>/);
  assert.equal((await fs.readFile(path.join(root, 'index.html'), 'utf8')).includes('data-qzy-source'), false);
  await page.evaluate(() => window.qzySmokeWidget.setMode('output'));
  assert.equal(await preview.$eval('#counter', el => el.textContent), '10');
  assert.equal(await page.$eval('[data-stage="effect"]', el => el.hidden), false);
  await page.evaluate(() => window.qzySmokeWidget.setMode('code'));

  // Exercise both real draggable separators; native view bounds update afterward.
  for (const [selector, dx, dy] of [['.qzy-row-split', 0, -40], ['.qzy-split', -35, 0]]) {
    const before = await page.$eval('[data-slot="preview"]', el => { const r = el.getBoundingClientRect(); return { width: r.width, height: r.height }; });
    const box = await page.$eval(selector, el => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.mouse.move(box.x, box.y);
    await page.mouse.down();
    await page.mouse.move(box.x + dx, box.y + dy, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => !window.qzySmokeWidget.drag);
    const after = await page.$eval('[data-slot="preview"]', el => { const r = el.getBoundingClientRect(); return { width: r.width, height: r.height }; });
    assert(dy ? after.height < before.height - 15 : after.width > before.width + 15);
  }
  await page.screenshot({ path: 'artifacts/求知玉-上下联动验证.png' });
  console.log('PASS real HTML interaction, simultaneous preview/editor, bidirectional source mapping, edit/save/rerun, output tab and two draggable separators');
} finally {
  // Return to a blank learning workspace instead of leaving a generated demonstration.
  if (page) await page.reload({ waitUntil: 'domcontentloaded' });
  await browser.disconnect();
}
