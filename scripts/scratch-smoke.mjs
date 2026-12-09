import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
let page, original;
try {
  page = (await browser.pages()).find(p => p.url().includes('/lib/frontend/index.html'));
  assert(page, 'App must be running');
  await page.waitForFunction(() => document.querySelector('[data-slot="message"]')?.textContent.startsWith('就绪'));
  original = await page.evaluate(async () => {
    const c = window.theia.container, key = [...c._bindingDictionary._map.keys()].find(k => k?.name === 'WidgetManager');
    const w = window.scratchSmoke = await c.get(key).getOrCreateWidget('qiuzhiyu.two-pane');
    if (!w.isScratch) throw new Error('App must open an editable scratch without a folder picker');
    return { code: w.editor.editor.document.getText(), language: document.querySelector('[data-slot="language"]').value };
  });
  const write = async (code, language = 'auto') => {
    await page.select('[data-slot="language"]', language);
    await page.evaluate(code => window.scratchSmoke.editor.editor.getControl().getModel().setValue(code), code);
  };
  const run = () => page.click('[data-act="run"]');
  const findPreview = async () => (await browser.pages()).find(p => p.url().startsWith('http://127.0.0.1:') && p.url().includes('/.qzy-runtime/'));

  await write('<button id="scratch-button" style="color:blue" onclick="this.textContent=\'点击成功\'">点击我</button>');
  await run();
  await page.waitForFunction(() => window.scratchSmoke.resultMode === 'web' && !window.scratchSmoke.runBusy);
  let preview = await findPreview();
  assert(preview, 'Actual HTML scratch preview must load');
  await preview.waitForSelector('#scratch-button');
  assert.equal(await preview.$eval('#scratch-button', el => getComputedStyle(el).color), 'rgb(0, 0, 255)');
  await preview.click('#scratch-button');
  assert.equal(await preview.$eval('#scratch-button', el => el.textContent), '点击成功');
  await page.click('[data-act="highlight"]');
  await page.waitForFunction(() => document.querySelector('[data-slot="message"]').textContent.includes('1 个元素'));
  await page.click('[data-act="inspect"]');
  await preview.click('#scratch-button');
  await page.waitForFunction(() => window.scratchSmoke.isScratch && document.querySelector('[data-slot="message"]').textContent.includes('已定位'));
  await page.click('[data-act="inspect"]');

  await write('print("SCRATCH_UI_PYTHON", 6 * 7)');
  await run();
  await page.waitForFunction(() => document.querySelector('[data-slot="logs"]').textContent.includes('SCRATCH_UI_PYTHON 42'));
  assert.equal(await page.$eval('[data-slot="console"]', el => el.hidden), false);
  assert.equal(await page.$eval('[data-stage="code"]', el => el.hidden), false);
  assert.equal(await page.$eval('[data-slot="language-state"]', el => el.textContent), 'Python');
  const geometry = await page.evaluate(() => ({ output: document.querySelector('[data-slot="console"]').getBoundingClientRect().bottom, editor: document.querySelector('[data-slot="editor"]').getBoundingClientRect().top, editorWidth: window.scratchSmoke.editor.editor.getControl().getLayoutInfo().width }));
  assert(geometry.output < geometry.editor, 'Real stdout must be above the code editor');
  assert(geometry.editorWidth > 300);

  await write('print("syntax error"');
  await run();
  await page.waitForFunction(() => document.querySelector('[data-slot="logs"]').textContent.includes('SyntaxError'));
  await write('console.log("SCRATCH_UI_NODE", 6 * 7)');
  await run();
  await page.waitForFunction(() => document.querySelector('[data-slot="logs"]').textContent.includes('SCRATCH_UI_NODE 42'));

  await write('document.body.innerHTML = "<h1 id=dom-result>浏览器代码直接运行</h1>";');
  await run();
  await page.waitForFunction(() => window.scratchSmoke.resultMode === 'web' && !window.scratchSmoke.runBusy);
  preview = await findPreview();
  await preview.waitForSelector('#dom-result');
  assert.equal(await preview.$eval('#dom-result', el => el.textContent), '浏览器代码直接运行');

  await write('x = 1');
  await run();
  await page.waitForFunction(() => document.querySelector('[data-slot="logs"]').textContent.includes('无法判断'));
  await page.select('[data-slot="language"]', 'python');
  await run();
  await page.waitForFunction(() => document.querySelector('[data-slot="logs"]').textContent.includes('退出码 0'));
  assert.equal(await page.evaluate(() => window.scratchSmoke.editor.editor.document.getText()), 'x = 1');
  await page.waitForFunction(() => !window.scratchSmoke.editor.saveable.dirty);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('[data-slot="message"]')?.textContent.startsWith('就绪'));
  const restored = await page.evaluate(async () => {
    const c = window.theia.container, key = [...c._bindingDictionary._map.keys()].find(k => k?.name === 'WidgetManager');
    window.scratchSmoke = await c.get(key).getOrCreateWidget('qiuzhiyu.two-pane');
    return window.scratchSmoke.editor.editor.document.getText();
  });
  assert.equal(restored, 'x = 1');
  console.log('PASS startup editable draft, HTML interaction/source mapping, Python/Node/DOM JS, top-pane real output/errors, manual language fallback and reload persistence');
} finally {
  if (page && original) {
    await page.evaluate(async original => {
      const w = window.scratchSmoke;
      w.editor.editor.getControl().getModel().setValue(original.code);
      document.querySelector('[data-slot="language"]').value = original.language;
      w.updateLanguage();
      await w.editor.saveable.save();
    }, original);
    await page.reload({ waitUntil: 'domcontentloaded' });
  }
  await browser.disconnect();
}
