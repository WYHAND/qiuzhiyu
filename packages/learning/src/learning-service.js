import { app, BrowserWindow, WebContentsView, webContents, dialog, clipboard, shell, safeStorage } from 'electron';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { insideProject, instrumentHtml } from './project-utils.js';
import { scratchRunPlan } from './code-language.js';
import { describeFailure, explainRuntimeFailure } from './diagnostics.js';
import { ProcessText } from './process-output.js';
import { ENVIRONMENTS, probeEnvironment, missingEnvironmentMessage, toolEnvironment } from './runtime-environments.js';
import pty from 'node-pty';
import { TerminalOutput } from './terminal-output.js';
import { inspectProjectFile } from './file-preview.js';
import { ExerciseLibrary } from './exercise-library.js';
import { TutorService } from './tutor-service.js';

const exec = promisify(execFile);
const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

export class LearningService {
  constructor(client) {
    this.client = client;
    this.views = new Map();
    this.logs = '';
    this.run = null;
    this.sequence = 0;
    this.selected = null;
    this.settings = {};
    this.closed = false;
  }
  async initialize(id) {
    console.info('[求知玉] 初始化学习服务，窗口', id);
    const content = webContents.fromId(Number(id));
    const win = content && BrowserWindow.fromWebContents(content);
    const hostUrl = content && new URL(content.getURL());
    const localHttp = hostUrl && ['http:', 'https:'].includes(hostUrl.protocol) && ['localhost', '127.0.0.1'].includes(hostUrl.hostname);
    const localApp = hostUrl?.protocol === 'file:' && path.resolve(fileURLToPath(hostUrl)) === path.resolve(app.getAppPath(), 'lib/frontend/index.html');
    if (!win || (!localHttp && !localApp)) throw new Error('无法识别本地工作台窗口。');
    this.win = win;
    this.stateFile = path.join(app.getPath('userData'), 'qiuzhiyu-learning.json');
    try { this.settings = JSON.parse(await fs.readFile(this.stateFile, 'utf8')); } catch { this.settings = {}; }
    this.library = new ExerciseLibrary(app.getPath('userData'));
    await this.library.initialize();
    this.tutor = new TutorService({ userDataPath: app.getPath('userData'), safeStorage });
    win.once('closed', () => this.dispose());
    return { ...this.settings, platform: process.platform };
  }
  async saveState(value) {
    if (!this.stateFile) throw new Error('学习服务尚未就绪。');
    const allowed = ['topic', 'foundation', 'outcome', 'outline', 'notes', 'summary', 'tools'];
    const changes = Object.fromEntries(allowed.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
    const save = (this.settingsWrite || Promise.resolve()).catch(() => {}).then(async () => {
      const next = { ...this.settings, ...changes };
      const text = JSON.stringify(next, null, 2);
      if (text.length > 2_000_000) throw new Error('学习记录过长，请先导出备份。');
      await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
      await fs.writeFile(this.stateFile + '.tmp', text, 'utf8');
      await fs.rename(this.stateFile + '.tmp', this.stateFile);
      this.settings = next;
    });
    this.settingsWrite = save;
    await save;
    return true;
  }
  async openScratch() {
    return this.openExercise(this.library.data.activeId);
  }
  async exerciseLibrary() { return this.library.snapshot(); }
  async createExercise(language, name) { return this.library.create(language, name); }
  async copyExerciseCode(id, language, code) {
    if (this.exerciseOpening || id !== this.exercise?.id) throw new Error('练习已切换，请重新选择。');
    return this.library.create(language, '', code);
  }
  async setExerciseRuntimeLanguage(id, language) {
    const item = await this.library.setRuntimeLanguage(id, language);
    if (this.exercise?.id === id) this.exercise = item;
    return item;
  }
  async renameExercise(id, name) {
    const item = await this.library.rename(id, name);
    if (this.exercise?.id === id) this.exercise = item;
    return item;
  }
  async openExercise(id) {
    if (this.exerciseOpening) throw new Error('正在切换练习，请稍候。');
    this.exerciseOpening = true;
    try {
      const item = this.library.describe(this.library.get(id));
      // Refuse an unreadable/missing source before changing the active catalogue.
      await fs.access(await insideProject(item.root, item.relative, { existing: true }));
      this.scratchRoot = await fs.realpath(item.root);
      await this.setRoot(this.scratchRoot);
      this.exercise = await this.library.activate(id);
      return { ...this.exercise, root: this.scratchRoot };
    } finally { this.exerciseOpening = false; }
  }
  async openExerciseFolder() {
    if (!this.exercise) throw new Error('请先打开一个学习练习。');
    const error = await shell.openPath(this.exercise.root);
    if (error) throw new Error(error);
  }
  getTutorSettings() {
    return this.tutor.getTutorSettings();
  }
  saveTutorKey(key) {
    return this.tutor.saveTutorKey(key);
  }
  getTutorState(exerciseId) {
    this.library.get(exerciseId);
    return this.tutor.getTutorState(exerciseId);
  }
  sendTutorMessage(request) {
    if (!request?.exerciseId) throw new Error('请先打开一个学习练习。');
    if (this.exerciseOpening || request.exerciseId !== this.exercise?.id) throw new Error('练习已切换，请重新提问。');
    const item = this.library.get(request.exerciseId);
    const { exerciseId, message, snapshot, attachCode, action, topic } = request;
    return this.tutor.sendTutorMessage({
      exerciseId, message, snapshot, attachCode, action, topic,
      exercise: { name: item.name, language: item.language },
    });
  }
  getTutorRunSnapshot(exerciseId) {
    const run = this.lastTutorRun;
    if (this.exerciseOpening || exerciseId !== this.exercise?.id || run?.exerciseId !== exerciseId) return null;
    return {
      exerciseId,
      filename: run.filename,
      language: run.language,
      code: run.code,
      output: run.output,
      input: run.input,
      exitCode: run.exitCode,
      running: !!this.run || !!this.runRequest,
    };
  }
  updateTutorRunOutput(output, exitCode) {
    const run = this.lastTutorRun;
    if (!run) return;
    run.output = String(output || '').replaceAll(this.root, '当前练习')
      .replaceAll(this.root.replaceAll('\\', '/'), '当前练习').slice(-20_000);
    if (exitCode !== undefined) run.exitCode = exitCode;
  }
  trackTutorInput(data) {
    const run = this.lastTutorRun;
    if (!run) return;
    const printable = data.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r\n/g, '\n');
    for (const character of printable) {
      if (character === '\r' || character === '\n') {
        run.input = (run.input + run.pendingInput + '\n').slice(-8_000);
        run.pendingInput = '';
      } else if (character === '\b' || character === '\x7f') {
        run.pendingInput = Array.from(run.pendingInput).slice(0, -1).join('');
      } else if (character >= ' ' || character === '\t') {
        if (run.pendingInput.length < 8_000) run.pendingInput += character;
      }
    }
  }
  async runScratch(code, requested = 'auto') {
    if (!this.scratchRoot || this.root !== this.scratchRoot) throw new Error('请先打开学习练习。');
    if (this.run || this.runRequest || this.stopTask) throw new Error('上一次运行尚未结束，请先停止。');
    const request = { root: this.scratchRoot };
    this.runRequest = request;
    this.diagnosticGeneration = (this.diagnosticGeneration || 0) + 1;
    this.diagnostic = null;
    this.lastTutorRun = {
      exerciseId: this.exercise?.id, filename: this.exercise?.relative,
      language: this.exercise?.language, code, output: '', input: '', pendingInput: '',
    };
    try {
      return await this.prepareScratch(code, requested, request);
    } catch (error) {
      if (!this.isCurrentRun(request)) return { cancelled: true };
      this.updateTutorRunOutput(error.message);
      throw error;
    } finally {
      if (this.runRequest === request) this.runRequest = null;
    }
  }
  isCurrentRun(request) {
    return !this.closed && !request.cancelled && this.runRequest === request && this.root === request.root;
  }
  async prepareScratch(code, requested, request) {
    const plan = scratchRunPlan(code, requested, this.exercise?.language);
    this.lastTutorRun.language = plan.language;
    const runtimeRoot = request.root;
    const relative = '.qzy-runtime/' + plan.filename;
    const filename = await insideProject(runtimeRoot, relative);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, code, 'utf8');
    if (!this.isCurrentRun(request)) return { cancelled: true };
    this.sourceAliases = new Map([[relative, this.exercise?.relative || '自由代码.txt']]);
    if (plan.language === 'browser-javascript') {
      // A syntax error would leave the page blank; check it before opening anything.
      const check = await this.checkSyntax('javascript', filename, runtimeRoot);
      if (!this.isCurrentRun(request)) return { cancelled: true };
      if (!check.ok) {
        this.logs = ''; this.exitCode = undefined; this.terminalSession = null;
        this.emitTerminal({ type: 'clear' });
        this.appendLog(check.output);
        this.appendLog('\n[检查没有通过，页面没有打开]\n');
        await this.appendFailure('javascript', filename, check.output);
        return { language: plan.language, blocked: true };
      }
      const page = '.qzy-runtime/交互预览.html';
      await fs.writeFile(await insideProject(runtimeRoot, page), '<!doctype html><meta charset="utf-8"><body><script src="./' + encodeURIComponent(plan.filename) + '"></script></body>', 'utf8');
      return { ...await this.runFile(page, request), language: plan.language };
    }
    return { ...await this.runFile(relative, request), language: plan.language };
  }
  async setRoot(root) {
    if (root !== this.scratchRoot) throw new Error('只能切换到学习练习。');
    if (!path.isAbsolute(root)) throw new Error('请选择真实项目目录。');
    const actual = await fs.realpath(root);
    if (!(await fs.stat(actual)).isDirectory()) throw new Error('请选择文件夹。');
    if (this.root !== actual) {
      await this.stop();
      await this.closeServer();
      this.root = actual;
      this.lastTutorRun = null;
      this.logs = ''; this.exitCode = undefined; this.phase = null; this.terminalSession = null;
      this.diagnostic = null;
      this.emitTerminal({ type: 'clear' });
      this.sourceAliases = new Map();
      this.selected = null;
    }
    return this.root;
  }
  async inspectFile(relative) {
    if (relative !== this.exercise?.relative || this.root !== this.scratchRoot) throw new Error('只能打开当前练习的源文件。');
    return inspectProjectFile(this.root, relative);
  }
  async exportNotes() {
    const result = await dialog.showSaveDialog(this.win, { title: '导出学习记录', defaultPath: '求知玉学习记录.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    await fs.writeFile(result.filePath, JSON.stringify(this.settings, null, 2));
    return true;
  }
  async importNotes() {
    const result = await dialog.showOpenDialog(this.win, { title: '导入学习记录', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled) return null;
    const stat = await fs.stat(result.filePaths[0]);
    if (stat.size > 2_000_000) throw new Error('记录文件过大。');
    const data = JSON.parse(await fs.readFile(result.filePaths[0], 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('学习记录格式错误。');
    const clean = {};
    for (const key of ['topic', 'foundation', 'outcome', 'outline', 'notes', 'summary']) if (typeof data[key] === 'string') clean[key] = data[key];
    await this.saveState(clean);
    return this.settings;
  }
  async detectEnvironments() {
    return Promise.all(Object.keys(ENVIRONMENTS).map(key => probeEnvironment(key, this.settings.tools)));
  }
  async requireEnvironment(key) {
    const tool = await probeEnvironment(key, this.settings.tools);
    if (tool.available) { this.environmentIssue = null; return tool; }
    const message = missingEnvironmentMessage(tool);
    this.environmentIssue = { key: tool.key, label: tool.label, url: tool.url, message };
    this.logs = message;
    throw new Error(message);
  }
  async chooseTool(key) {
    if (!['node', 'python', 'java', 'javac', 'gcc', 'g++'].includes(key)) throw new Error('未知运行环境。');
    const result = await dialog.showOpenDialog(this.win, { title: '选择环境可执行文件', properties: ['openFile'] });
    if (result.canceled) return null;
    const checked = await probeEnvironment(key, { ...this.settings.tools, [key]: result.filePaths[0] });
    if (!checked.available) throw new Error('选择的文件无法正常启动，请选择完整工具链中的对应可执行文件。');
    await this.saveState({ tools: { ...this.settings.tools, [key]: result.filePaths[0] } });
    if (this.environmentIssue?.key === key) this.environmentIssue = null;
    return result.filePaths[0];
  }
  async openExternal(url) {
    const allowed = ['nodejs.org', 'www.python.org', 'adoptium.net', 'code.visualstudio.com', 'chat.deepseek.com', 'open-vsx.org'];
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !allowed.includes(parsed.hostname)) throw new Error('不支持的外部链接。');
    await shell.openExternal(url);
  }
  async copy(text) { clipboard.writeText(String(text)); return true; }
  async paste() { return clipboard.readText(); }
  appendLog(text) { this.logs = (this.logs + text).slice(-200000); }
  async getStatus() {
    return { exercise: this.root === this.scratchRoot ? this.exercise : null, hasTutorRun: !!this.lastTutorRun, logs: this.logs, diagnostic: this.diagnostic || null, terminalId: this.terminalSession || null, running: !!this.run || !!(this.runRequest && !this.runRequest.cancelled), phase: this.phase || (this.runRequest && !this.runRequest.cancelled ? 'preparing' : null), exitCode: this.exitCode, environmentIssue: this.environmentIssue || null, selected: this.selected, root: this.root || '' };
  }
  async windowAction(action) {
    if(!this.win||this.win.isDestroyed())return;
    if(action==='minimize')this.win.minimize();
    else if(action==='maximize'){if(this.win.isMaximized())this.win.unmaximize();else this.win.maximize();}
    else if(action==='fullscreen')this.win.setFullScreen(!this.win.isFullScreen());
    else if(action==='restore'){this.win.restore();this.win.setFullScreen(false);}
    else if(action==='close')setImmediate(()=>this.win.close());
    else throw new Error('未知窗口操作。');
    return {maximized:this.win.isMaximized(),fullscreen:this.win.isFullScreen(),minimized:this.win.isMinimized()};
  }
  async appendFailure(language, filename, toolText) {
    const sequence = this.sequence;
    const generation = this.diagnosticGeneration;
    const root = this.root;
    const request = this.runRequest;
    let source = '';
    try { source = await fs.readFile(filename, 'utf8'); } catch { /* Explain from the tool text alone. */ }
    if (this.closed || sequence !== this.sequence || generation !== this.diagnosticGeneration || root !== this.root || request?.cancelled) return;
    this.diagnostic = describeFailure({ language, output: toolText, source, filename });
    this.updateTutorRunOutput(toolText, this.exitCode ?? 1);
  }
  runCaptured(command, args, { cwd, env, timeout = 30000 } = {}) {
    return new Promise(resolve => {
      const child = spawn(command, args, { cwd, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      const stdout = new ProcessText(), stderr = new ProcessText();
      let text = '';
      let settled = false;
      const timer = setTimeout(() => { try { child.kill(); } catch { /* Already gone. */ } finish(-1); }, timeout);
      function finish(code) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        text += stdout.flush() + stderr.flush();
        resolve({ code, output: text });
      }
      child.stdout.on('data', data => { text += stdout.push(data); });
      child.stderr.on('data', data => { text += stderr.push(data); });
      child.on('error', error => { text += '\n' + error.message; finish(-1); });
      child.on('close', code => finish(code));
    });
  }
  // Checks source without executing it: python compiles it, node parses it.
  async checkSyntax(language, filename, cwd) {
    const tool = language === 'python' ? 'python' : 'node';
    const environment = await this.requireEnvironment(tool);
    const env = { ...toolEnvironment(environment.command) };
    if (tool === 'python') { env.PYTHONIOENCODING = 'utf-8'; env.PYTHONUTF8 = '1'; }
    const args = tool === 'python'
      ? ['-c', 'import sys;compile(open(sys.argv[1],encoding="utf-8").read(),sys.argv[1],"exec")', filename]
      : ['--check', filename];
    const result = await this.runCaptured(environment.command, args, { cwd, env });
    return { ...result, language, ok: result.code === 0 };
  }
  async runFile(relative, request) {
    if (!request || !this.isCurrentRun(request)) return { cancelled: true };
    const runtimeRoot = request.root;
    const filename = await insideProject(runtimeRoot, relative, { existing: true });
    if (!this.isCurrentRun(request)) return { cancelled: true };
    const ext = path.extname(filename).toLowerCase();
    this.logs = ''; this.exitCode = undefined;
    this.terminalSession = null;
    this.emitTerminal({ type: 'clear' });
    this.environmentIssue = null;
    if (ext === '.html' || ext === '.htm') {
      const url = await this.startServer(relative, request);
      if (!url || !this.isCurrentRun(request)) return { cancelled: true };
      this.appendLog('真实网页预览已启动：' + url + '\n');
      this.updateTutorRunOutput('网页预览已打开。');
      return { url, kind: 'web' };
    }
    if (['.cpp', '.cc', '.c', '.java'].includes(ext)) return this.compileThenRun(ext, filename, request);
    const language = { '.py': 'python', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript' }[ext];
    if (language) {
      const check = await this.checkSyntax(language, filename, runtimeRoot);
      if (!this.isCurrentRun(request)) return { cancelled: true };
      if (!check.ok) {
        this.appendLog(check.output);
        this.appendLog('\n[检查没有通过，程序没有运行]\n');
        await this.appendFailure(language, filename, check.output);
        return { kind: 'console', blocked: true };
      }
      const tool = await this.requireEnvironment(language === 'python' ? 'python' : 'node');
      if (!this.isCurrentRun(request)) return { cancelled: true };
      await this.launchTerminal(tool.command, toolEnvironment(tool.command), runtimeRoot, [filename], { language });
      return { kind: 'console' };
    }
    throw new Error('这个文件类型暂不支持单文件运行。');
  }
  async compileThenRun(ext, filename, request) {
    const runtimeRoot = request.root;
    if (ext === '.java') {
      const compiler = await this.requireEnvironment('javac');
      const runner = await this.requireEnvironment('java');
      const source = await fs.readFile(filename, 'utf8').catch(() => '');
      const className = /(?:^|\n)\s*(?:public\s+)?(?:final\s+|abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(source)?.[1] || path.basename(filename, '.java');
      const pkg = /(?:^|\n)\s*package\s+([\w.]+)\s*;/.exec(source)?.[1] || '';
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qiuzhiyu-java-'));
      if (!this.isCurrentRun(request)) return { cancelled: true };
      const env = { ...toolEnvironment(compiler.command), ...toolEnvironment(runner.command) };
      this.launch(compiler.command, ['-J-Duser.language=en', '-J-Duser.country=US', '-encoding', 'UTF-8', '-d', dir, filename], (exitCode, javaText) => {
        if (this.closed) return;
        if (exitCode !== 0) return this.appendFailure('java', filename, javaText);
        return this.launchTerminal(runner.command, env, runtimeRoot, ['-cp', dir, pkg ? pkg + '.' + className : className], { language: 'java' });
      }, env, runtimeRoot);
      return { kind: 'console' };
    }
    const compiler = ext === '.c' ? 'gcc' : 'g++';
    const tool = await this.requireEnvironment(compiler);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qiuzhiyu-build-'));
    if (!this.isCurrentRun(request)) return { cancelled: true };
    const output = path.join(dir, process.platform === 'win32' ? 'program.exe' : 'program');
    const env = toolEnvironment(tool.command);
    // Dev-C++ ships gcc 4.9, whose gnu89 default silently accepts calls to
    // functions that were never declared and parameters without a type, so a typo
    // like main(voi) still builds. -pedantic-errors turns those standard
    // violations into real errors: wrong code must not run.
    const standards = ext === '.c'
      ? ['-std=gnu11', '-Wall', '-pedantic-errors', '-Werror=implicit-function-declaration']
      : ['-std=gnu++14', '-Wall', '-pedantic-errors'];
    this.launch(tool.command, [...standards, filename, '-o', output], (exitCode, compilerText) => {
      if (this.closed) return;
      if (exitCode === 0) return this.launchTerminal(output, env, runtimeRoot, [], { language: ext === '.c' ? 'c' : 'cpp' });
      return this.appendFailure(ext === '.c' ? 'c' : 'cpp', filename, compilerText);
    }, env, runtimeRoot);
    return { kind: 'console' };
  }
  launch(command, args, done, env = process.env, cwd = this.root) {
    const seq = ++this.sequence;
    this.appendLog('> ' + [command, ...args].join(' ') + '\n');
    const child = spawn(command, args, { cwd, env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    this.run = child;
    this.phase = done ? 'compiling' : 'running';
    const captured = { stdout: new ProcessText(), stderr: new ProcessText() };
    let output = '';
    const read = stream => data => {
      if (seq !== this.sequence) return;
      const text = stream.push(data);
      output = (output + text).slice(-200000);
      this.appendLog(text);
    };
    child.stdout.on('data', read(captured.stdout));
    child.stderr.on('data', read(captured.stderr));
    child.on('error', error => { if (seq === this.sequence) this.appendLog('\n无法启动：' + error.message + '\n请检查运行环境或指定可执行文件路径。\n'); });
    child.on('close', code => {
      if (seq !== this.sequence) return;
      this.run = null; this.phase = null; this.exitCode = code;
      const rest = captured.stdout.flush() + captured.stderr.flush();
      if (rest) { output += rest; this.appendLog(rest); }
      this.appendLog(done ? '\n[编译' + (code === 0 ? '成功' : '失败，退出码 ' + code) + ']\n' : '\n[进程结束，退出码 ' + code + ']\n');
      if (done) {
        const callbackSequence = this.sequence + (code === 0 ? 1 : 0);
        Promise.resolve(done(code, output)).catch(error => {
          if (callbackSequence !== this.sequence) return;
          this.run = null; this.phase = null; this.exitCode = -1;
          this.appendLog('\n交互程序启动失败：' + error.message + '\n');
          this.updateTutorRunOutput('交互程序启动失败：' + error.message, -1);
        });
      }
    });
  }
  emitTerminal(event) { if (this.client) void Promise.resolve(this.client.onTerminalData(event)).catch(() => {}); }
  async writeTerminal(data) {
    if (typeof data !== 'string' || data.length > 100000) throw new Error('输入内容过长。');
    if (!this.run || this.run !== this.ptyRun || this.phase !== 'running') return false;
    this.ptyRun.write(data);
    this.trackTutorInput(data);
    return true;
  }
  async resizeTerminal(cols, rows) {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 20 || cols > 400 || rows < 3 || rows > 120) return;
    this.terminalSize = { cols, rows };
    if (this.run === this.ptyRun && this.ptyRun) this.ptyRun.resize(cols, rows);
    this.terminalOutput?.terminal.resize(cols, rows);
  }
  async launchTerminal(command, env, cwd, programArgs = [], { language } = {}) {
    const seq = ++this.sequence;
    this.run = { starting: true }; this.phase = 'starting';
    let executable = command, args = programArgs;
    if (process.platform === 'win32' && !path.isAbsolute(command)) {
      try {
        const found = await exec('where.exe', [command], { windowsHide: true, env, timeout: 5000 });
        executable = found.stdout.split(/\r?\n/).find(file => path.isAbsolute(file) && /\.exe$/i.test(file));
        if (!executable) throw new Error('未找到可执行文件');
      } catch {
        if (seq !== this.sequence) return;
        this.run = null; this.phase = null;
        throw new Error('无法定位运行环境，请在工具中选择完整的可执行文件路径。');
      }
    }
    if (process.platform === 'win32' && path.basename(command).toLowerCase() === 'program.exe') {
      // Only this generated wrapper runs in cmd; learner source is never interpolated into shell text.
      // A real console with UTF-8 makes printf prompts visible before scanf without altering learner code.
      const wrapper = path.join(path.dirname(command), 'run-console.cmd');
      await fs.writeFile(wrapper, '@echo off\r\nchcp 65001 >nul\r\n"%~dp0program.exe"\r\nexit /b %errorlevel%\r\n', 'ascii');
      executable = process.env.ComSpec || 'cmd.exe';
      args = '/d /s /c ""' + wrapper + '""';
    }
    if (this.closed || seq !== this.sequence) return;
    this.terminalOutput?.dispose();
    const prefix = this.logs + '\n[程序已启动，点击输出区直接输入，按回车确认]\n';
    this.terminalSession = seq;
    this.emitTerminal({ type: 'reset', id: seq });
    let output = '';
    const screen = this.terminalOutput = new TerminalOutput(text => {
      output = text;
      if (seq === this.sequence) {
        this.logs = (prefix + output).slice(-200000);
        this.updateTutorRunOutput(output);
      }
    });
    const size = this.terminalSize || { cols: 120, rows: 30 };
    screen.terminal.resize(size.cols, size.rows);
    let terminal;
    try { terminal = pty.spawn(executable, args, { cwd, env: { ...env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }, ...size, name: 'xterm-256color' }); }
    catch (error) { this.run = null; this.phase = null; this.terminalSession = null; this.emitTerminal({ type: 'clear' }); screen.dispose(); throw error; }
    terminal.spawnfile = command;
    this.run = this.ptyRun = terminal; this.phase = 'running'; this.exitCode = undefined;
    let writes = Promise.resolve();
    terminal.onData(data => { if(seq!==this.sequence)return; writes = screen.write(data); this.emitTerminal({ type: 'data', id: seq, data }); });
    terminal.onExit(({ exitCode }) => {
      void writes.then(() => {
        if (seq !== this.sequence) return;
        const hint = exitCode !== 0 ? explainRuntimeFailure({ language, output }) : '';
        this.logs = (prefix + output + '\n[进程结束，退出码 ' + exitCode + ']\n' + (hint ? '\n' + hint + '\n' : '')).slice(-200000);
        this.run = this.ptyRun = null; this.phase = null; this.exitCode = exitCode;
        this.updateTutorRunOutput(output, exitCode);
        this.emitTerminal({ type: 'exit', id: seq, exitCode });
        if (hint) {
          const text = '\r\n' + hint.replace(/\n/g, '\r\n');
          void screen.write(text);
          this.emitTerminal({ type: 'data', id: seq, data: text });
        }
      });
    });
  }
  async sendInput(text) {
    if (this.phase === 'compiling') throw new Error('正在编译，完成后再向程序输入。');
    if (this.run && this.run === this.ptyRun) return this.writeTerminal(String(text) + '\r');
    if (!this.run?.stdin.writable) throw new Error('当前没有等待输入的运行进程。');
    this.run.stdin.write(String(text) + '\n');
    return true;
  }
  async stop() {
    if (this.stopTask) return this.stopTask;
    const request = this.runRequest;
    const child = this.run;
    if (!child && (!request || request.cancelled)) return;
    if (request) request.cancelled = true;
    ++this.sequence; this.run = null; this.phase = null;
    this.stopTask = (async () => {
      if (process.platform === 'win32' && child?.pid) {
        await exec('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
      } else child?.kill?.('SIGTERM');
      if (child && child === this.ptyRun) { try { child.kill(); } catch {} this.ptyRun = null; }
      this.appendLog('\n[已手动停止运行]\n');
      if (this.lastTutorRun) this.updateTutorRunOutput(this.lastTutorRun.output + '\n[已手动停止运行]');
      this.emitTerminal({ type: 'exit', id: this.terminalSession, stopped: true });
    })();
    try { await this.stopTask; } finally { this.stopTask = null; }
  }
  async startServer(relative, request) {
    await this.closeServer();
    if (!this.isCurrentRun(request)) return null;
    this.previewToken = crypto.randomBytes(18).toString('hex');
    const root = request.root;
    const token = this.previewToken;
    const server = this.server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (!url.pathname.startsWith('/' + token + '/')) { res.writeHead(404).end(); return; }
        const rel = decodeURIComponent(url.pathname.slice(token.length + 2)) || 'index.html';
        const file = await insideProject(root, rel, { existing: true });
        const stat = await fs.stat(file);
        if (!stat.isFile() || stat.size > 10_000_000) { res.writeHead(404).end(); return; }
        const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
        let body = await fs.readFile(file);
        if (type.startsWith('text/html')) body = Buffer.from(instrumentHtml(body.toString('utf8'), this.sourceAliases?.get(rel) || rel));
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(body);
      } catch (error) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('文件不存在，或不在项目目录内。'); }
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    if (!this.isCurrentRun(request) || this.server !== server) {
      server.close();
      if (this.server === server) this.server = null;
      return null;
    }
    this.localOrigin = 'http://127.0.0.1:' + server.address().port;
    this.previewUrl = this.localOrigin + '/' + token + '/' + relative.split(/[\\/]/).map(encodeURIComponent).join('/');
    return this.previewUrl;
  }
  async closeServer() { this.previewUrl = null; if (this.server) { this.server.closeAllConnections?.(); this.server.close(); this.server = null; } }
  async positionView(kind, bounds, visible) {
    if (kind !== 'preview' || !this.win || this.win.isDestroyed()) return;
    let view = this.views.get(kind);
    if (!view && visible) {
      view = new WebContentsView({ webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, partition: 'qiuzhiyu-preview' } });
      this.views.set(kind, view);
      this.win.contentView.addChildView(view);
      view.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      view.webContents.on('before-input-event',(event,input)=>{
        if(input.type!=='keyDown')return;
        if(input.key==='F11'){event.preventDefault();this.win.setFullScreen(!this.win.isFullScreen());}
        else if(input.key==='Escape'&&this.win.isFullScreen()){event.preventDefault();this.win.setFullScreen(false);}
      });
      view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      view.webContents.on('preload-error', (_event, _preloadPath, error) => this.appendLog('[浏览器错误] ' + error.message + '\n'));
      view.webContents.on('will-navigate', (event, url) => {
        if (!isLoopbackUrl(url)) event.preventDefault();
      });
      view.webContents.on('console-message', (event, ...args) => {
        const message = event.message ?? args[1];
        if (typeof message !== 'string') return;
        if (message.startsWith('QZY_INSPECT:')) {
          try { this.selected = { ...JSON.parse(message.slice(12)), stamp: Date.now() }; } catch { /* Ignore unrecognised page logs. */ }
        } else {
          this.appendLog('[浏览器] ' + message + '\n');
          if (view.webContents.getURL() === this.previewUrl && this.lastTutorRun?.language && ['html', 'browser-javascript'].includes(this.lastTutorRun.language)) {
            this.updateTutorRunOutput(this.lastTutorRun.output + '\n' + message);
          }
        }
      });
      view.webContents.on('did-finish-load', () => view.webContents.executeJavaScript(inspectorScript(this.inspect)).catch(() => {}));
      view.webContents.on('did-fail-load', (_e, code, description, url, mainFrame) => {
        if (mainFrame && code !== -3) { let address=''; try {const safe=new URL(url);address=safe.origin+safe.pathname;}catch{} this.appendLog('[预览] 加载失败：' + description + ' ' + address + '\n'); }
      });
    }
    if (!view) return;
    const contentBounds = this.win.getContentBounds();
    const rect = { x: Math.max(0, Math.round(bounds.x)), y: Math.max(0, Math.round(bounds.y)), width: Math.max(0, Math.min(contentBounds.width, Math.round(bounds.width))), height: Math.max(0, Math.min(contentBounds.height, Math.round(bounds.height))) };
    view.setVisible(!!visible && rect.width > 0 && rect.height > 0);
    if (visible) view.setBounds(rect);
  }
  async showPreview(url) {
    if (url !== this.previewUrl || !this.server) throw new Error('请先运行当前网页练习。');
    const view = this.views.get('preview');
    if (!view) throw new Error('请先打开“实际效果”面板。');
    await view.webContents.loadURL(url);
    return true;
  }
  async reloadView(kind) { const view = this.views.get(kind); if (view) view.webContents.reload(); }
  async setInspect(enabled) {
    this.inspect = !!enabled;
    const view = this.views.get('preview');
    if (view) await view.webContents.executeJavaScript(`window.__qzyInspect = ${!!enabled}`).catch(() => {});
  }
  async highlight({ filename, line, snippet }) {
    const view = this.views.get('preview');
    if (!view || !this.root) return 0;
    const payload = { filename: filename.replace(/\\/g, '/'), line, snippet: String(snippet).slice(0, 1000) };
    return await view.webContents.executeJavaScript(`window.__qzyHighlight?.(${JSON.stringify(payload)})`).catch(() => 0) || 0;
  }
  async dispose() {
    if (this.closed) return;
    this.closed = true;
    this.tutor?.dispose?.();
    await this.stop(); await this.closeServer();
    this.terminalOutput?.dispose();
    for (const view of this.views.values()) { if (!view.webContents.isDestroyed()) view.webContents.close(); }
    this.views.clear();
  }
}

export function isLoopbackUrl(value) {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !url.username && !url.password; } catch { return false; }
}

function inspectorScript(inspect = false) {
  return `(() => {
    if (window.__qzyInstalled) return; window.__qzyInstalled = true;
    window.__qzyInspect = ${!!inspect};
    const outline = el => { el.animate([{ outline: '3px solid #628ac4', outlineOffset:'3px' }, { outline:'3px solid transparent', outlineOffset:'8px' }], { duration:1800 }); };
    document.addEventListener('click', e => {
      if (!window.__qzyInspect) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const el = e.target.closest('[data-qzy-source]');
      if (!el) { console.info('当前页面没有源代码位置标记，请先用“运行当前文件”预览 HTML。'); return; }
      outline(el); console.info('QZY_INSPECT:' + decodeURIComponent(el.dataset.qzySource));
    }, true);
    window.__qzyHighlight = ({filename,line,snippet}) => {
      let elements = Array.from(document.querySelectorAll('[data-qzy-source]')).filter(el => {
        try { const p=JSON.parse(decodeURIComponent(el.dataset.qzySource)); return p.filename===filename && p.line===line; } catch { return false; }
      });
      const match = snippet.match(/(?:getElementById\\s*\\(\\s*['"]|id\\s*=\\s*['"])([^'"]+)/);
      if (!elements.length && match) { const el=document.getElementById(match[1]); if(el) elements=[el]; }
      if (!elements.length && /\\.css$/.test(filename)) {
        const selector=snippet.split('{')[0].trim(); try { elements=Array.from(document.querySelectorAll(selector)); } catch {}
      }
      elements.slice(0,30).forEach(outline); elements[0]?.scrollIntoView({behavior:'smooth',block:'center'});
      return elements.length;
    };
  })()`;
}
