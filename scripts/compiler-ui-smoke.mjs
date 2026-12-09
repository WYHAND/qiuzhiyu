import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
let page, original;
try {
  page = (await browser.pages()).find(p => p.url().includes('/lib/frontend/index.html'));
  await page.waitForFunction(() => document.querySelector('[data-slot="message"]')?.textContent.startsWith('就绪'));
  original = await page.evaluate(async () => {
    const c = window.theia.container, key = [...c._bindingDictionary._map.keys()].find(k => k?.name === 'WidgetManager');
    const w = window.compilerSmoke = await c.get(key).getOrCreateWidget('qiuzhiyu.two-pane');
    if (!w.isScratch) throw new Error('Expected scratch workspace');
    return { code: w.editor.editor.document.getText(), language: document.querySelector('[data-slot="language"]').value };
  });
  const tools = await page.evaluate(() => window.compilerSmoke.service.detectEnvironments());
  for (const key of ['gcc', 'g++']) {
    const tool = tools.find(tool => tool.key === key);
    assert(tool?.available, `${key} must be detected without manual configuration`);
    assert.match(tool.command, /Dev-Cpp.*MinGW64.*bin/i);
  }
  for (const [label, code] of [
    ['C', '#include <stdio.h>\nint main(void){int a,b;printf("请输入两个整数：");if(scanf("%d%d",&a,&b)!=2)return 1;printf("C_RESULT=%d\\n",a+b);return 0;}'],
    ['C++', '#include <iostream>\nint main(){int a,b;std::cout<<"请输入两个整数：";std::cin>>a>>b;std::cout<<"CPP_RESULT="<<(a+b)<<std::endl;}']
  ]) {
    await page.select('[data-slot="language"]', 'auto');
    await page.evaluate(code => window.compilerSmoke.editor.editor.getControl().getModel().setValue(code), code);
    await page.click('[data-act="run"]');
    await page.waitForFunction(() => window.compilerSmoke.status?.phase === 'running' && window.compilerSmoke.terminalId && !window.compilerSmoke.terminal.options.disableStdin, { timeout: 12000 }).catch(async () => {
      throw new Error(JSON.stringify(await page.evaluate(() => ({ phase:window.compilerSmoke.status?.phase, message: document.querySelector('[data-slot="message"]').textContent })), null, 2));
    });
    await page.waitForFunction(() => document.querySelector('[data-slot="logs"]').textContent.includes('请输入两个整数：'));
    assert.equal(await page.$('[data-slot="stdin"]'), null, 'Separate input box must be removed');
    await page.click('[data-slot="terminal"]');
    // Type and correct a digit, then submit the first integer on a separate line.
    await page.keyboard.type('18');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('7');
    await page.keyboard.press('Enter');
    await page.keyboard.type('25');
    await page.keyboard.press('Enter');
    await page.waitForFunction(label => document.querySelector('[data-slot="logs"]').textContent.includes(label === 'C' ? 'C_RESULT=42' : 'CPP_RESULT=42') && window.compilerSmoke.status?.exitCode === 0, {}, label);
    assert.equal(await page.$eval('[data-stage="code"]', el => el.hidden), false);
    assert.equal(await page.$eval('[data-slot="console"]', el => el.hidden), false);
    const screen = await page.evaluate(()=>{const t=window.compilerSmoke.terminal,lines=[];for(let i=0;i<t.buffer.active.length;i++)lines.push(t.buffer.active.getLine(i)?.translateToString(true)||'');return lines.join('\n');});
    assert.match(screen, label==='C'?/C_RESULT=42/:/CPP_RESULT=42/);
    console.log(`PASS UI ${label}: click output, type directly, Backspace, two Enter submissions, visible result 42, exit 0`);
  }
  // An explicit broken path produces a configuration action, not raw ENOENT.
  await page.evaluate(async () => {
    const w = window.compilerSmoke;
    w.oldCompiler = (await w.service.initialize(window.electronTheiaCore.WindowMetadata.webcontentId)).tools?.gcc;
    await w.service.saveState({ tools: { ...(w.state.tools || {}), gcc: 'Z:\\not-installed\\gcc.exe' } });
    w.editor.editor.getControl().getModel().setValue('#include <stdio.h>\nint main(){return 0;}');
    await w.action('run');
  });
  await page.waitForFunction(() => !document.querySelector('[data-slot="environment-notice"]').hidden);
  assert.match(await page.$eval('[data-slot="logs"]', el => el.textContent), /尚未开始编译/);
  console.log('PASS missing-environment preflight and visible configuration action');
} finally {
  if (page && original) {
    await page.evaluate(async original => {
      const w = window.compilerSmoke;
      if ('oldCompiler' in w) {
        const state = await w.service.initialize(window.electronTheiaCore.WindowMetadata.webcontentId);
        const tools = { ...state.tools };
        if (w.oldCompiler === undefined) delete tools.gcc; else tools.gcc = w.oldCompiler;
        await w.service.saveState({ tools });
      }
      await w.service.stop();
      w.editor.editor.getControl().getModel().setValue(original.code);
      document.querySelector('[data-slot="language"]').value = original.language;
      w.updateLanguage();
      await w.editor.saveable.save();
    }, original);
    await page.evaluate(async () => {
      const w = window.compilerSmoke;
      w.runError = '';
      w.setResult('empty');
      w.message('已完成编译验证，保留你的原始代码。');
    });
  }
  await browser.disconnect();
}
