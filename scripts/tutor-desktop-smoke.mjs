// Launch an isolated Electron process with a local mock for the DeepSeek endpoint.
// Pass its debug port and dedicated user-data directory here.
import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const [portText, profileArg] = process.argv.slice(2);
const port = Number(portText);
assert(Number.isInteger(port) && port > 0 && port <= 65535 && path.isAbsolute(profileArg ?? ''),
  'Usage: node scripts/tutor-desktop-smoke.mjs <debug port> <absolute isolated electronUserData>');
const profile = await realpath(profileArg);
assert.equal(process.env.QZY_SMOKE_MAIN_MOCK, '1', 'The isolated Electron main process must mock the official API URL.');
const browserURL = 'http://127.0.0.1:' + port;
const source = 'a = 6\nprint("QZY_TUTOR_RESULT", a * 7)\n';
const result = 'QZY_TUTOR_RESULT 42';
const fixtureName = '三栏验证';
let browser;
let page;

try {
  for (let attempt = 0; attempt < 45 && !page; attempt++) {
    try {
      browser ||= await puppeteer.connect({ browserURL, defaultViewport: null });
      page = (await browser.pages()).find(candidate => candidate.url().includes('/lib/frontend/index.html'));
    } catch (error) {
      if (attempt === 44) throw error;
    }
    if (!page) await delay(400);
  }
  assert(page, 'The isolated app window did not load');
  await page.setViewport({ width: 1440, height: 900 });
  await openWidget();
  const activeRoot = await page.evaluate(() => window.tutorSmoke.widget.scratch?.root);
  assert(activeRoot, 'Expected an active single-file practice');
  const relativeToTestLibrary = path.relative(path.join(profile, 'learning-library'), await realpath(activeRoot));
  assert(relativeToTestLibrary && !relativeToTestLibrary.startsWith('..') && !path.isAbsolute(relativeToTestLibrary),
    'Refusing to write outside the explicitly named isolated practice library');

  await page.waitForSelector('[data-slot="tutor"] [data-message]', { visible: true });
  assert.deepEqual(await page.$$eval('.qzy-workspace > section', panes => panes.map(pane => pane.className.split(' ')[0])),
    ['qzy-tutor', 'qzy-practice', 'qzy-result']);
  const columns = await page.$$eval('.qzy-workspace > section', panes => panes.map(pane => pane.getBoundingClientRect().x));
  assert(columns[0] < columns[1] && columns[1] < columns[2], 'The desktop uses three side-by-side columns');
  const resizedDesktop = await checkDesktopDividers();
  assertNoWebTutor();

  assert.equal(await page.$('.qzy-windowbar [data-settings-theme]'), null);
  assert.equal(await page.$('[data-slot="tutor"] [data-action="settings"]'), null);
  assert.equal(await page.$('[data-slot="tutor"] [data-key]'), null);
  assert.match(await page.$eval('[data-act="settings"]', el => el.getAttribute('aria-label')), /应用设置/);
  await changeTheme('light', ['rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
  await changeTheme('dark', ['rgb(23, 23, 23)', 'rgb(18, 18, 18)', 'rgb(21, 21, 21)']);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openWidget();
  assert.equal(await page.$eval('.qzy-two', el => el.dataset.theme), 'dark', 'Theme choice survives a real renderer reload');
  await page.waitForFunction(widths => ['tutor', 'practice', 'result'].every(name =>
    Math.abs(document.querySelector('.qzy-' + name).getBoundingClientRect().width - widths[name].width) <= 2), {}, resizedDesktop);
  await checkCompactDividers();
  assertSameWidths(resizedDesktop, await paneSizes(), 'Compact sizes are independent of the desktop sizes');
  await page.bringToFront();

  const first = await createPractice('python', fixtureName + ' Python');
  await page.type('[data-topic]', '打印结果');
  await page.waitForSelector('[data-action="start"]:not(:disabled)');
  await page.click('[data-action="start"]');
  await page.waitForSelector('[data-action="open-ai-settings"]', { visible: true });
  assert.match(await page.$eval('[data-status-text]', el => el.textContent), /请先连接 AI 老师/);
  assert.equal(await page.$eval('[data-slot="overlay"]', el => el.hidden), true, 'Missing key does not open a modal automatically');
  await page.click('[data-action="open-ai-settings"]');
  await page.waitForSelector('.qzy-dialog--settings [data-settings-section="ai"]:not([hidden]) [data-key]', {visible:true});
  await page.type('[data-key]', 'sk-local-simulation');
  await page.click('[data-key-form] button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('[data-key-state]')?.textContent === '密钥已保存');
  assert.equal(await page.$eval('[data-key]', el => el.value), '', 'Saved key is removed from the input');
  await page.click('.qzy-dialog--settings [data-act="close"]');
  assert.equal(await page.$eval('[data-topic]', el => el.value), '打印结果');
  await page.click('[data-action="start"]');
  await page.waitForSelector('[data-task-wrap]:not([hidden])', {visible:true});
  assert.match(await page.$eval('[data-task]', element => element.textContent), /把 6 改成 7/);
  await page.evaluate(code => window.tutorSmoke.widget.editor.editor.getControl().getModel().setValue(code), source);
  await page.click('[data-act="run"]');
  await page.waitForFunction(expected => {
    const w = window.tutorSmoke.widget;
    const output = w.$('[data-slot="console"]');
    return !output.hidden && output.textContent.includes(expected) && !w.runBusy && w.status?.running === false;
  }, { timeout: 25000 }, result);
  await page.waitForSelector('[data-act="ask-run"]:not(:disabled)');

  await page.evaluate(() => {
    const { widget, requests } = window.tutorSmoke;
    const service = widget.tutor.service;
    widget.tutor.service = new Proxy(service, {
      get(target, property) {
        if (property !== 'sendTutorMessage') return Reflect.get(target, property);
        return request => {
          requests.push(request);
          return service.sendTutorMessage(request);
        };
      },
    });
  });

  // The running program used a past version. Clicking “ask” only prepares a draft.
  const edited = source.replace('a = 6', 'a = 7');
  await page.evaluate(code => window.tutorSmoke.widget.editor.editor.getControl().getModel().setValue(code), edited);
  await page.click('[data-act="ask-run"]');
  await page.waitForSelector('[data-slot="tutor"] [data-attachment]', { visible: true });
  assert(await page.$eval('[data-slot="tutor"] [data-message]', el => el.value.trim()), 'Prepared question should be editable');
  assert.equal(await page.evaluate(() => window.tutorSmoke.requests.length), 0, 'Showing the draft must not call the tutor');
  await page.click('[data-slot="tutor"] [data-send]');
  await page.waitForSelector('[data-slot="tutor"] [data-reference]', { visible: true, timeout: 12000 });
  const requests = await page.evaluate(() => window.tutorSmoke.requests);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].exerciseId, first);
  assert.equal(requests[0].attachCode, true);
  assert.equal(requests[0].snapshot.code.replaceAll('\r\n', '\n'), source, 'Attach the last run source instead of the edited buffer');
  assert(requests[0].snapshot.output.includes(result));
  assert.match(await page.$eval('[data-task]', element => element.textContent), /把 6 改成 7/, 'An in-lesson question must not replace the current task');
  assert.deepEqual(await highlighted(), [], 'The old run must never highlight edited code');

  await page.evaluate(code => window.tutorSmoke.widget.editor.editor.getControl().getModel().setValue(code), source);
  await page.click('[data-slot="tutor"] [data-reference]');
  await page.waitForFunction(() => {
    const control = window.tutorSmoke.widget.editor.editor.getControl();
    return control.getPosition().lineNumber === 2 && control.getModel().getAllDecorations().some(d => d.options.className === 'qzy-mentor-focus-line');
  });
  assert.deepEqual(await highlighted(), [2], 'Valid response highlights exactly the cited source line');
  assert.equal(await currentSource(), source, 'Clicking the reference must not edit code');
  await page.screenshot({ path: path.join(profile, 'tutor-dark.png') });
  await changeTheme('light', ['rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
  assert.equal(await page.$eval('[data-act="settings"]', el => getComputedStyle(el).outlineColor), 'rgb(69, 69, 69)');
  await page.screenshot({ path: path.join(profile, 'tutor-light.png') });

  const second = await createPractice('c', fixtureName + ' C');
  assert.notEqual(first, second);
  assert.equal(await currentSource(), '');
  assert.equal(await page.$eval('[data-act="ask-run"]', button => button.disabled), true);
  assert.equal(await page.$('[data-slot="tutor"] [data-reference]'), null, 'The other practice must not show the old reference');
  await page.click('[data-act="exercises"]');
  await page.click('[data-act="exercise-category"][data-language="python"]');
  await page.click(`[data-act="exercise-open"][data-id="${first}"]`);
  await page.waitForFunction(id => window.tutorSmoke.widget.scratch?.id === id
    && window.tutorSmoke.widget.tutor.exercise?.id === id && !window.tutorSmoke.widget.exerciseSwitchBusy, {}, first);
  assert.equal(await currentSource(), source, 'Reopening a practice restores its code');
  await page.waitForSelector('[data-slot="tutor"] [data-reference]', {visible:true});
  assert.match(await page.$eval('[data-conversation]', element => element.textContent), /程序把 a 乘以 7，输出 42/);
  assert.match(await page.$eval('[data-task]', element => element.textContent), /把 6 改成 7/);
  assertNoWebTutor();
  const html = '<!doctype html><meta charset="utf-8">\n<button onclick="this.textContent=(Number(this.textContent)||41)+1">试一试</button>';
  await createPractice('html', '网页交互验证');
  await page.evaluate(code => window.tutorSmoke.widget.editor.editor.getControl().getModel().setValue(code), html);
  await page.click('[data-act="run"]');
  const target = await browser.waitForTarget(candidate => /^http:\/\/127\.0\.0\.1:\d+\/.+\/.*\.html$/.test(candidate.url()), {timeout: 12000});
  const preview = await target.asPage();
  await preview.click('button');
  assert.equal(await preview.$eval('button', button => button.textContent), '42', 'HTML preview runs real JavaScript');
  await page.waitForSelector('[data-act="inspect"]:not([hidden])');
  const previewWidth = await preview.evaluate(() => window.innerWidth);
  await dragDivider('result', { dx: -50 }, 400);
  await preview.waitForFunction(width => window.innerWidth > width + 25, { timeout: 10000 }, previewWidth);
  await preview.click('button');
  assert.equal(await preview.$eval('button', button => button.textContent), '43', 'Resized HTML preview remains interactive');
  await page.click('[data-act="result-toggle"]');
  await page.waitForSelector('[data-slot="console"]:not([hidden])');
  await page.click('[data-act="result-toggle"]');
  await page.waitForSelector('[data-slot="preview"]:not([hidden])');
  console.log('PASS: desktop and compact splitters, minimum sizes, keyboard, reload persistence, live HTML preview after drag and the output switch');
  console.log('PASS: white and black themes via global settings and theme restore, unobtrusive missing-key hint, native teaching pane, encrypted key setup, first lesson, real Python run, explicit snapshot attach, reply and safe line highlight, isolated practice switch and lesson restore');
} finally {
  browser?.disconnect();
}

async function openWidget() {
  await page.waitForSelector('[data-slot="tutor"] [data-message]', { visible: true, timeout: 25000 });
  await page.evaluate(async () => {
    const container = window.theia.container;
    const key = [...container._bindingDictionary._map.keys()].find(binding => binding?.name === 'WidgetManager');
    const widget = await container.get(key).getOrCreateWidget('qiuzhiyu.two-pane');
    window.tutorSmoke = { widget, requests: [] };
  });
  await page.waitForFunction(() => window.tutorSmoke.widget.ready && window.tutorSmoke.widget.scratch?.id
    && window.tutorSmoke.widget.editor?.editor && window.tutorSmoke.widget.tutor?.exercise?.id === window.tutorSmoke.widget.scratch.id);
}

function assertNoWebTutor() {
  assert(!browser.targets().some(target => /^https:\/\/chat\.deepseek\.com(?:\/|$)/.test(target.url())), 'No DeepSeek web view should exist');
}

async function paneSizes() {
  return await page.evaluate(() => Object.fromEntries(['tutor', 'practice', 'result'].map(name => {
    const { width, height } = document.querySelector('.qzy-' + name).getBoundingClientRect();
    return [name, { width, height }];
  })));
}

function assertClose(before, after, message) {
  assert(Math.abs(before - after) <= 2, `${message}: ${before} → ${after}`);
}

function assertSameWidths(before, after, message) {
  for (const name of Object.keys(before)) assertClose(before[name].width, after[name].width, `${message} (${name})`);
}

async function waitForLayout() {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function dividerPoint(name) {
  return await page.$eval(`[data-divider="${name}"]`, divider => {
    const { x, y, width, height } = divider.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
}

async function waitForDivider(name, orientation) {
  const selector = `[data-divider="${name}"][role="separator"][aria-orientation="${orientation}"]`;
  await page.waitForSelector(selector, { visible: true });
}

async function dragDivider(name, { dx = 0, dy = 0, x, y }, pointerY) {
  const start = await dividerPoint(name);
  if (pointerY !== undefined) start.y = pointerY;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    await page.mouse.move(x ?? start.x + dx, y ?? start.y + dy, { steps: 8 });
  } finally {
    await page.mouse.up();
  }
  await waitForLayout();
}

async function checkDesktopDividers() {
  await waitForDivider('tutor', 'vertical');
  await waitForDivider('result', 'vertical');
  const initial = await paneSizes();
  await dragDivider('tutor', { dx: 72 }, 400);
  const afterTutor = await paneSizes();
  assert(afterTutor.tutor.width > initial.tutor.width + 45);
  assert(afterTutor.practice.width < initial.practice.width - 45);
  assertClose(initial.result.width, afterTutor.result.width, 'Dragging the tutor divider leaves the result width alone');

  await dragDivider('result', { dx: -64 }, 400);
  const afterResult = await paneSizes();
  assert(afterResult.result.width > afterTutor.result.width + 45);
  assert(afterResult.practice.width < afterTutor.practice.width - 45);
  assertClose(afterTutor.tutor.width, afterResult.tutor.width, 'Dragging the result divider leaves the tutor width alone');

  await page.focus('[data-divider="result"]');
  await page.keyboard.press('ArrowRight');
  await waitForLayout();
  const afterKey = await paneSizes();
  assert(afterKey.result.width < afterResult.result.width && afterKey.practice.width > afterResult.practice.width);
  assertClose(afterResult.tutor.width, afterKey.tutor.width, 'Keyboard resize also leaves the third pane alone');

  const minimum = { tutor: 244, practice: 310, result: 220 };
  for (const name of ['tutor', 'result']) {
    const center = await dividerPoint(name);
    for (const x of [1, 1439]) {
      await dragDivider(name, { x }, 400);
      const sizes = await paneSizes();
      for (const key of Object.keys(minimum)) assert(sizes[key].width >= minimum[key] - 1, `${key} must retain its minimum width`);
      const third = name === 'tutor' ? 'result' : 'tutor';
      assertClose(afterKey[third].width, sizes[third].width, `${third} stays fixed while clamping ${name}`);
    }
    await dragDivider(name, { x: center.x }, 400);
  }
  return await paneSizes();
}

async function checkCompactDividers() {
  await page.setViewport({ width: 900, height: 900 });
  await waitForDivider('tutor', 'vertical');
  await waitForDivider('result', 'horizontal');
  const initial = await paneSizes();
  await dragDivider('tutor', { dx: 35 });
  const afterTutor = await paneSizes();
  assert(afterTutor.tutor.width > initial.tutor.width + 20);
  assert(afterTutor.practice.width < initial.practice.width - 20);
  assertClose(afterTutor.practice.width, afterTutor.result.width, 'Compact right panes keep matching widths');
  assertClose(initial.practice.height, afterTutor.practice.height, 'Tutor resize does not change the right row height');

  const row = await dividerPoint('result');
  await dragDivider('result', { dy: 55 });
  const afterResult = await paneSizes();
  assert(afterResult.practice.height > afterTutor.practice.height + 30);
  assert(afterResult.result.height < afterTutor.result.height - 30);
  assertClose(afterResult.tutor.height, afterTutor.tutor.height, 'Compact row resize leaves the tutor height alone');
  assertClose(afterResult.tutor.width, afterTutor.tutor.width, 'Compact row resize leaves the tutor width alone');
  for (const y of [60, 899]) {
    await dragDivider('result', { y });
    const sizes = await paneSizes();
    assert(sizes.practice.height >= 149, 'Compact editor retains its minimum height');
    assert(sizes.result.height >= 124, 'Compact results retain their minimum height');
  }
  await dragDivider('result', { y: row.y });
  await page.setViewport({ width: 1440, height: 900 });
  await waitForDivider('result', 'vertical');
  await waitForLayout();
}

async function changeTheme(theme, palette) {
  await page.click('[data-act="settings"]');
  await page.waitForSelector('.qzy-dialog--settings [data-settings-section="appearance"]:not([hidden])', { visible: true });
  assert.equal(await page.$eval('[data-settings-section="ai"]', el => el.hidden), true);
  await page.click(`[data-settings-theme="${theme}"]`);
  assert.equal(await page.$eval('.qzy-two', el => el.dataset.theme), theme);
  assert.deepEqual(await page.$$eval('.qzy-workspace > section', panes => panes.map(el => getComputedStyle(el).backgroundColor)), palette);
  assert.equal(await page.$eval(`[data-settings-theme="${theme}"]`, el => el.checked), true);
  if (theme === 'light') await page.screenshot({ path: path.join(profile, 'appearance-settings.png') });
  await page.click('.qzy-dialog--settings [data-act="close"]');
}

async function createPractice(language, name) {
  await page.click('[data-act="exercises"]');
  await page.waitForSelector(`[data-act="exercise-category"][data-language="${language}"]`, { visible: true });
  await page.click(`[data-act="exercise-category"][data-language="${language}"]`);
  await page.waitForFunction(requested => document.querySelector('[data-slot="exercise-category"]')?.value === requested, {}, language);
  await page.type('[data-slot="exercise-name"]', name);
  await page.click('[data-slot="exercise-create-form"] button[type="submit"]');
  await page.waitForFunction(requested => {
    const w = window.tutorSmoke.widget;
    return w.scratch?.name === requested && w.tutor.exercise?.id === w.scratch.id && !w.exerciseSwitchBusy;
  }, {}, name);
  return await page.evaluate(() => window.tutorSmoke.widget.scratch.id);
}

async function currentSource() {
  return await page.evaluate(() => window.tutorSmoke.widget.editor.editor.document.getText().replaceAll('\r\n', '\n'));
}

async function highlighted() {
  return await page.evaluate(() => window.tutorSmoke.widget.editor.editor.getControl().getModel().getAllDecorations()
    .filter(decoration => decoration.options.className === 'qzy-mentor-focus-line')
    .map(decoration => decoration.range.startLineNumber));
}
