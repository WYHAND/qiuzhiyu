// Run against an isolated review app: --remote-debugging-port=9223 --electronUserData=<artifacts path>.
// Exercises the actual workbench. The DeepSeek fill call is stubbed: no account message is sent.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

await fs.mkdir('artifacts/teaching-review', { recursive: true });
let browser,page;
for(let attempt=0;attempt<40&&!page;attempt++){
  try{browser||=await puppeteer.connect({browserURL:'http://127.0.0.1:9223',defaultViewport:null});page=(await browser.pages()).find(p=>p.url().includes('/lib/frontend/index.html'));}catch{}
  if(!page)await new Promise(resolve=>setTimeout(resolve,400));
}
assert(page, 'The isolated review workbench must be open');
let originalClipboard;
try {
  await page.bringToFront();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('[data-slot="message"]')?.textContent.startsWith('就绪'), { timeout: 30000 });
  await page.evaluate(async () => {
    const container = window.theia.container;
    const key = [...container._bindingDictionary._map.keys()].find(key => key?.name === 'WidgetManager');
    const widget = await container.get(key).getOrCreateWidget('qiuzhiyu.two-pane');
    widget.state = {};
    // Leave an earlier lesson in the isolated editor to reproduce the reported bug.
    const oldSource='<button id="OLD_LESSON_MUST_STAY_LOCAL">上一次学习的按钮</button>';
    widget.editor.editor.getControl().getModel().setValue(oldSource);
    await widget.editor.saveable.save();
    window.teachingReview = { widget, actualService: widget.service };
    window.teachingReview.oldSource=oldSource;
    window.teachingReview.filename=widget.relative;
  });
  originalClipboard = await page.evaluate(() => window.teachingReview.actualService.paste());
  await page.click('[data-act="prompt"]');
  await page.waitForSelector('.qzy-dialog--teaching');
  assert.equal(await page.$eval('[data-field="topic"]', el => document.activeElement === el), true);
  assert.equal(await page.$eval('[data-slot="prompt-background"]', el => el.open), false);
  await page.click('[data-act="fill-prompt"]');
  assert.equal(await page.$eval('[data-field="topic"]', el => el.getAttribute('aria-invalid')), 'true');
  await page.click('[data-prompt-example="网页交互"]');
  assert.equal(await page.$eval('[data-field="topic"]', el => el.value), '网页交互');
  await page.click('[data-act="copy-prompt"]');
  await page.waitForFunction(() => document.querySelector('[data-slot="prompt-status"]').textContent.startsWith('已复制'));
  const copied = await page.evaluate(() => window.teachingReview.actualService.paste());
  assert(copied.includes('主题：网页交互'));
  assert(copied.includes('没有讲完就接着解释'));
  assert(copied.includes('范围要小，解释要充分'));
  assert(!copied.includes('OLD_LESSON_MUST_STAY_LOCAL'));
  assert(!copied.includes('【当前实际文件】'));
  assert(!copied.includes(await page.evaluate(()=>window.teachingReview.filename)));
  assert(copied.includes('这个东西是什么、用来做什么'));
  assert(!copied.includes('最多 5 条短句'));
  assert.equal(await page.$eval('[data-slot="overlay"]', el => el.hidden), false);

  await page.click('[data-slot="prompt-background"] summary');
  await page.type('[data-field="foundation"]', '会写 HTML');
  await page.type('[data-field="outcome"]', '能切换颜色的按钮');
  assert((await page.$eval('[data-slot="prompt-preview"]', el => el.value)).includes('已有基础：会写 HTML'));
  assert(!(await page.$eval('[data-slot="prompt-preview"]', el => el.value)).includes('OLD_LESSON_MUST_STAY_LOCAL'));
  await page.click('[data-slot="prompt-details"] summary');
  await page.$eval('[data-slot="prompt-preview"]', el => { el.value += '\n我的补充：用蓝色按钮举例。'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => {
    const review = window.teachingReview;
    // Keep real persistence and clipboard, replace only the external website operation.
    review.widget.service = new Proxy(review.actualService, { get(target, key) {
      if (key === 'fillPrompt') return async text => { review.filled = text; if (review.failFill) throw new Error('请先打开 DeepSeek 对话页面。'); return true; };
      return target[key];
    } });
    review.failFill = true;
  });
  await page.click('[data-act="fill-prompt"]');
  await page.waitForFunction(() => document.querySelector('[data-slot="prompt-status"]').textContent.includes('请先打开 DeepSeek'));
  assert.equal(await page.$eval('[data-slot="overlay"]', el => el.hidden), false, 'Keep the editable prompt on website failure');
  assert.equal(await page.$eval('[data-act="fill-prompt"]', el => el.disabled), false);
  await page.evaluate(() => { window.teachingReview.failFill = false; });
  await page.click('[data-act="fill-prompt"]');
  await page.waitForFunction(() => document.querySelector('[data-slot="overlay"]').hidden);
  assert((await page.evaluate(() => window.teachingReview.filled)).endsWith('我的补充：用蓝色按钮举例。'));
  assert(!(await page.evaluate(() => window.teachingReview.filled)).includes('OLD_LESSON_MUST_STAY_LOCAL'));
  assert.equal(await page.evaluate(()=>window.teachingReview.widget.editor.editor.document.getText()),await page.evaluate(()=>window.teachingReview.oldSource),'Starting a new lesson must leave the editor code intact');
  assert.equal(await page.$eval('[data-act="prompt"]', el => document.activeElement === el), true);
  await page.evaluate(async()=>{await window.teachingReview.widget.action('context');});
  assert((await page.evaluate(()=>window.teachingReview.filled)).includes('OLD_LESSON_MUST_STAY_LOCAL'),'Only an explicit code-sharing action includes the editor source');
  const persisted = await page.evaluate(() => window.teachingReview.actualService.initialize(window.electronTheiaCore.WindowMetadata.webcontentId));
  assert.equal(persisted.topic, '网页交互');
  assert.equal(persisted.outcome, '能切换颜色的按钮');

  for (const [width, height] of [[1280, 900], [900, 650], [640, 600]]) {
    await page.setViewport({ width, height });
    await page.click('[data-act="prompt"]');
    if (width === 640) {
      await page.click('[data-slot="prompt-background"] summary');
      await page.click('[data-slot="prompt-details"] summary');
    }
    const bounds = await page.$eval('.qzy-dialog--teaching', el => {
      const r = el.getBoundingClientRect(), button = el.querySelector('[data-act="fill-prompt"]').getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, buttonBottom: button.bottom, buttonRight: button.right, width: el.clientWidth, scrollWidth: el.scrollWidth };
    });
    assert(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= width + 1 && bounds.bottom <= height + 1, JSON.stringify(bounds));
    assert(bounds.buttonBottom <= height && bounds.buttonRight <= width);
    assert(bounds.scrollWidth <= bounds.width + 1, 'No horizontal overflow');
    await page.screenshot({ path: `artifacts/teaching-review/学习设置-${width}.png` });
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('[data-slot="overlay"]', el => el.hidden), true);
  }
  await page.setViewport({ width: 1280, height: 900 });
  await page.click('[data-act="prompt"]');
  await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  await page.keyboard.up('Shift');
  assert.equal(await page.$eval('[data-act="close"]', el => document.activeElement === el), true);
  await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  await page.keyboard.up('Shift');
  assert.equal(await page.$eval('[data-act="fill-prompt"]', el => document.activeElement === el), true, 'Focus stays inside modal');
  await page.click('[data-slot="prompt-details"] summary');
  await page.$eval('[data-slot="prompt-preview"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('[data-act="copy-prompt"]');
  assert((await page.$eval('[data-slot="prompt-status"]', el => el.textContent)).includes('提示词为空'));
  await page.click('[data-prompt-reset]');
  assert((await page.$eval('[data-slot="prompt-preview"]', el => el.value)).includes('主题：网页交互'));
  assert(!(await page.$eval('[data-slot="prompt-preview"]', el => el.value)).includes('OLD_LESSON_MUST_STAY_LOCAL'));
  await page.click('[data-slot="prompt-details"] summary');
  await page.screenshot({ path: 'artifacts/teaching-review/学习设置-新版.png' });
  console.log('PASS: new lessons exclude old code during generation/copy/regeneration/reset/fill, explicit code sharing still includes source, editor unchanged, tutor prompt and form/clipboard/persistence/failure recovery/keyboard/3 viewport sizes. Website fill stubbed; no message sent.');
} finally {
  if (originalClipboard !== undefined) await page.evaluate(text => window.teachingReview.actualService.copy(text), originalClipboard).catch(() => {});
  await page.evaluate(() => { if (window.teachingReview) window.teachingReview.widget.service = window.teachingReview.actualService; }).catch(() => {});
  await browser.disconnect();
}
