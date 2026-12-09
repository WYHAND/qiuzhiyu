const { app, BrowserWindow } = require('electron');
// GUI launches can outlive their parent's stdout pipe. Keep test logging local.
for (const stream of [process.stdout, process.stderr]) stream.on('error', error => { if (error.code !== 'EPIPE') throw error; });
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const base = path.resolve(__dirname, '../artifacts/runtime-smoke/run-' + Date.now());
const project = path.join(base, 'project');
let service, win, server;
const timer = setTimeout(() => { console.error('runtime smoke timeout'); app.exit(1); }, 35000);
(async () => {
  await fs.mkdir(base, { recursive: true });
  await fs.mkdir(project, { recursive: true });
  app.setPath('userData', path.join(base, 'app-data'));
  await app.whenReady();
  server = http.createServer((_req, res) => res.end('<html>runtime verification</html>'));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL('http://127.0.0.1:' + server.address().port);
  const { LearningService } = await import(pathToFileURL(path.resolve(__dirname, '../packages/learning/src/learning-service.js')).href);
  service = new LearningService();
  const initialized = await service.initialize(win.webContents.id);
  assert.equal(initialized.platform, process.platform, 'initialize must resolve a normal IPC request with service state');
  await service.setRoot(project);
  assert.equal((await service.getStatus()).root, await fs.realpath(project));
  assert.deepEqual((await service.listFiles()).map(entry => entry.name), []);
  for (const name of ['index.html', 'package.json', '学习笔记.txt']) {
    await service.createFile(name);
    assert.equal(await fs.readFile(path.join(project, name), 'utf8'), '');
  }
  await fs.writeFile(path.join(project, 'index.html'), 'learner content');
  await assert.rejects(service.createFile('index.html'), /已存在/);
  assert.equal(await fs.readFile(path.join(project, 'index.html'), 'utf8'), 'learner content', 'new file must never overwrite existing work');
  const outside = path.join(base, 'outside');
  await fs.mkdir(outside);
  await fs.symlink(outside, path.join(project, 'outside-link'), 'junction');
  for (const name of ['../outside/escape.js', path.join(outside, 'escape.js'), 'outside-link/escape.js', '.', '']) {
    await assert.rejects(service.createFile(name));
  }
  await assert.rejects(fs.stat(path.join(outside, 'escape.js')), { code: 'ENOENT' });
  await service.createFolder('src');
  await service.createFile('src/main.js');
  assert.deepEqual(await service.listFiles('src'), [{ name: 'main.js', path: 'src/main.js', directory: false }]);
  await assert.rejects(service.createFile('src/main.js'), /已存在/);
  console.log('PASS service initialize, root/nested/Chinese file creation, existing-content preservation, traversal/absolute/link rejection');
  const html = '<!doctype html>\n<button id="counter" onclick="this.textContent=Number(this.textContent)+1">0</button>';
  await service.applyImport('index.html', html, null).catch(async e => { const old = await service.readFile('index.html'); await service.applyImport('index.html', html, old); });
  await service.positionView('preview', { x: 0, y: 0, width: 500, height: 400 }, true);
  const result = await service.runFile('index.html');
  await service.showPreview(result.url);
  const view = service.views.get('preview');
  assert.equal(await view.webContents.executeJavaScript('document.querySelector("button").textContent'), '0');
  await view.webContents.executeJavaScript('document.querySelector("button").click()');
  assert.equal(await view.webContents.executeJavaScript('document.querySelector("button").textContent'), '1');
  assert.equal(await fs.readFile(path.join(project, 'index.html'), 'utf8'), html);
  await assert.rejects(service.applyImport('index.html', 'stale overwrite', 'different old content'), /已改变/);
  assert.equal(await fs.readFile(path.join(project, 'index.html'), 'utf8'), html, 'stale import confirmation must preserve the project file');
  console.log('PASS actual HTML files, real page interaction, source remains unchanged');
  await fs.writeFile(path.join(project, 'hello.py'), 'print("QZY_REAL_PYTHON", 6 * 7)');
  await service.runFile('hello.py');
  for (let i = 0; i < 100 && service.run; i++) await new Promise(r => setTimeout(r, 100));
  assert.match((await service.getStatus()).logs, /QZY_REAL_PYTHON 42/);
  assert.equal((await service.getStatus()).exitCode, 0);
  console.log('PASS user-installed Python execution and real exit status');
  const scratch = await service.openScratch();
  assert.equal(await fs.readFile(path.join(scratch.root, scratch.relative), 'utf8'), '');
  await fs.writeFile(path.join(scratch.root, scratch.relative), 'print(6 * 7)');
  await service.openScratch();
  assert.equal(await fs.readFile(path.join(scratch.root, scratch.relative), 'utf8'), 'print(6 * 7)', 'reopening must preserve draft');
  const scratchHtml = await service.runScratch(html);
  await service.showPreview(scratchHtml.url);
  const located = await view.webContents.executeJavaScript('JSON.parse(decodeURIComponent(document.querySelector("button").dataset.qzySource))');
  assert.equal(located.filename, scratch.relative);
  assert.equal(located.line, 2);
  assert.equal(await fs.readFile(path.join(scratch.root, scratch.relative), 'utf8'), 'print(6 * 7)', 'execution must not rewrite original draft');
  await assert.rejects(service.runScratch('x = 1'), /无法判断/);
  await assert.rejects(service.runScratch('button { color: blue; }'), /配合 HTML/);
  const browserResult = await service.runScratch('document.body.innerHTML = "<button id=browser-test>真实浏览器结果</button>";');
  await service.showPreview(browserResult.url);
  assert.equal(await view.webContents.executeJavaScript('document.querySelector("#browser-test").textContent'), '真实浏览器结果');
  await service.runScratch('print("QZY_SCRATCH_PYTHON", 6 * 7)');
  for (let i = 0; i < 100 && service.run; i++) await new Promise(r => setTimeout(r, 100));
  assert.match((await service.getStatus()).logs, /QZY_SCRATCH_PYTHON 42/);
  assert.equal((await service.getStatus()).exitCode, 0);
  await service.runScratch('console.log("QZY_SCRATCH_NODE", 6 * 7)');
  for (let i = 0; i < 100 && service.run; i++) await new Promise(r => setTimeout(r, 100));
  assert.match((await service.getStatus()).logs, /QZY_SCRATCH_NODE 42/);
  assert.equal((await service.getStatus()).exitCode, 0);
  const priorPython = service.settings.tools?.python;
  service.settings.tools = { ...service.settings.tools, python: path.join(base, 'missing-python.exe') };
  await assert.rejects(service.runScratch('print("missing environment")'), /运行环境不可用/);
  assert.equal((await service.getStatus()).environmentIssue.key, 'python');
  assert.equal(service.run, null, 'missing executable must be caught before spawning learner code');
  service.settings.tools.python = priorPython;
  console.log('PASS blank/persistent scratch, language dispatch, HTML/DOM output, draft source mapping, Python/Node and missing-environment errors');
  const environments = await service.detectEnvironments();
  for (const [key, language, code] of [
    ['gcc', 'c', '#include <stdio.h>\nint main(void) { int a,b; printf("请输入两个整数："); if(scanf("%d %d", &a,&b)!=2) return 1; printf("QZY_C_SUM=%d\\n",a+b); return 0; }'],
    ['g++', 'cpp', '#include <iostream>\nint main() { int a,b; std::cout<<"请输入两个整数："; std::cin>>a>>b; std::cout<<"QZY_CPP_SUM="<<(a+b)<<std::endl; }']
  ]) {
    if (!environments.find(t => t.key === key)?.available) { console.log('SKIP actual ' + key + ' compile: no installed compiler'); continue; }
    await service.runScratch(code, language);
    // Wait until compilation has finished and the produced program is running.
    for (let i = 0; i < 150 && !(service.run?.spawnfile?.endsWith('program.exe')); i++) {
      if (!service.run) break;
      await new Promise(r => setTimeout(r, 100));
    }
    assert(service.run?.spawnfile?.endsWith('program.exe'), (await service.getStatus()).logs);
    for (let i = 0; i < 100 && !(await service.getStatus()).logs.includes('请输入两个整数：'); i++) await new Promise(r => setTimeout(r, 100));
    assert.match((await service.getStatus()).logs, /请输入两个整数：/);
    assert.doesNotMatch((await service.getStatus()).logs, /QZY_C(?:PP)?_SUM=42/);
    await service.sendInput('17 25');
    for (let i = 0; i < 100 && service.run; i++) await new Promise(r => setTimeout(r, 100));
    assert.match((await service.getStatus()).logs, new RegExp(key === 'gcc' ? 'QZY_C_SUM=42' : 'QZY_CPP_SUM=42'));
    assert.equal((await service.getStatus()).exitCode, 0);
    console.log('PASS ' + key + ' actual interactive terminal: Chinese unflushed prompt visible before input, stdin, result 42 and exit 0');
  }
})().then(async () => { clearTimeout(timer); await service?.dispose(); win?.destroy(); server?.close(); app.exit(0); }, async error => { console.error(error); clearTimeout(timer); await service?.dispose(); win?.destroy(); server?.close(); app.exit(1); });
