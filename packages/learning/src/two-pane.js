import { ContainerModule } from 'inversify';
import { Widget, WidgetFactory, WidgetManager, ApplicationShell, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { Widget as LW } from '@lumino/widgets';
import { MessageLoop } from '@lumino/messaging';
import { ElectronIpcConnectionProvider } from '@theia/core/lib/electron-browser/messaging/electron-ipc-connection-source.js';
import { EditorManager } from '@theia/editor/lib/browser';
import { FileUri } from '@theia/core/lib/common/file-uri.js';
import { FrontendApplicationStateService } from '@theia/core/lib/browser/frontend-application-state.js';
import { ThemeService } from '@theia/core/lib/browser/theming.js';
import { TutorPanel } from './tutor-panel.js';
import { SettingsPanel } from './settings-panel.js';
import { WorkspaceDividers } from './workspace-dividers.js';
import { normalizeFocusMarker, resolveFocusRange } from './mentor-focus.js';
import { releaseWidget, mountWidget } from './widget-host.js';
import { CODE_LANGUAGES, codeLanguageState } from './code-language.js';
import { renderExercisePanel } from './exercise-panel.js';
import { EXERCISE_LANGUAGES } from './exercise-library-labels.js';
import { cleanMentorPaste, pasteWithoutMentorNotes } from './mentor-paste.js';
import { runFeedback, canLocateDiagnostic } from './run-feedback.js';
import { configureLearningEditor } from './learning-editor-options.js';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import '../resources/two-pane.css';

const ID='qiuzhiyu.two-pane', SERVICE=Symbol('QZYService');
const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
class TwoPane extends Widget {
  constructor(service,editors,widgets){super();this.id=ID;this.addClass('qzy-two');this.service=service;this.editors=editors;this.widgets=widgets;this.mode='code';this.resultMode='empty';this.root='';this.ready=false;this.preview=false;this.followMentor=true;}
  onAfterAttach(message){
    super.onAfterAttach(message);
    this.render();
    this.node.onclick=event=>{
      const button=event.target.closest('[data-act]');
      if(button&&!button.disabled)this.action(button.dataset.act,button.dataset).catch(error=>this.message(error.message));
    };
    const workspace=this.$('.qzy-workspace');
    this.dividers=new WorkspaceDividers(workspace,{
      onDragStart:()=>this.hideNative(),
      onDragEnd:()=>void this.position(),
    });
    this.start().catch(error=>this.message(error.message));
    this.timer=setInterval(()=>this.refresh(),800);
    this.observer=new ResizeObserver(()=>{
      this.dividers.refresh();
      void this.position();
    });
    for(const element of [workspace,...workspace.querySelectorAll('[data-slot="editor"], .qzy-result-body')]){
      this.observer.observe(element);
    }
  }
  onBeforeDetach(message){
    this.settingsPanel?.dispose();
    this.tutor?.dispose();
    this.editorDisplayListener?.dispose();
    if(this.codePasteListener)this.$('[data-slot="editor"]')?.removeEventListener('paste',this.codePasteListener,true);
    clearTimeout(this.mentorTimer);
    this.clearMentorHighlight();
    clearInterval(this.timer);
    clearTimeout(this.draftTimer);
    this.codeListener?.dispose();
    this.savedListener?.dispose();
    this.observer?.disconnect();
    this.dividers?.dispose();
    window.removeEventListener('keydown',this.keyHandler);
    window.removeEventListener('qzy-terminal-data',this.terminalListener);
    this.terminal?.dispose();
    this.hideNative();
    super.onBeforeDetach(message);
  }
  render(){
    const languageOptions=Object.entries(CODE_LANGUAGES).map(([id,value])=>`<option value="${id}">${value.label}</option>`).join('');
    this.node.innerHTML=`
      <div class="qzy-workspace">
        <section id="qzy-tutor-pane" class="qzy-tutor" data-slot="tutor" data-resize-pane="tutor" aria-label="AI 老师"></section>
        <div class="qzy-divider" data-divider="tutor" role="separator" tabindex="0"
          aria-orientation="vertical" aria-label="调整老师讲解区域" aria-controls="qzy-tutor-pane"></div>
        <section id="qzy-editor-pane" class="qzy-practice" data-resize-pane="editor" aria-label="代码练习">
          <header class="qzy-column-header">
            <h2>代码练习</h2>
            <div><button data-act="save">保存</button><button class="qzy-primary" data-act="run">运行</button><button data-act="stop">停止</button></div>
          </header>
          <div class="qzy-tabs">
            <div class="qzy-language-controls">
              <span data-slot="language-state">等待输入代码</span>
              <select data-slot="language" aria-label="代码语言"><option value="auto">自动识别</option>${languageOptions}</select>
            </div>
            <div><button data-act="import">导入代码</button><button data-act="tools">工具</button></div>
          </div>
          <div class="qzy-language-notice" data-slot="exercise-language-notice" hidden>
            <span data-slot="exercise-language-message"></span><button data-act="exercise-copy-language">复制到新练习</button>
          </div>
          <main>
            <section data-stage="code">
              <div class="qzy-filebar">
                <div class="qzy-filename" data-slot="filename">正在打开…</div>
                <div class="qzy-code-links">
                  <button data-act="follow-mentor" aria-pressed="true" title="自动高亮老师正在讲的关键代码">跟随讲解</button>
                  <button data-act="highlight" title="定位代码对应的页面元素" hidden>查看对应效果</button>
                </div>
              </div>
              <div class="qzy-editor" data-slot="editor"></div>
            </section>
          </main>
          <footer class="qzy-practice-status">
            <span data-slot="message" role="status">正在连接本地学习工具…</span>
            <button data-act="context" title="查看并发送代码给老师">问这行</button>
          </footer>
        </section>
        <div class="qzy-divider" data-divider="result" role="separator" tabindex="0"
          aria-orientation="vertical" aria-label="调整代码与结果区域" aria-controls="qzy-editor-pane"></div>
        <section class="qzy-result" data-stage="effect" data-resize-pane="result" aria-label="运行结果">
          <header class="qzy-column-header">
            <h2>运行结果</h2>
            <button data-act="ask-run" disabled>问老师</button>
          </header>
          <div class="qzy-result-tools">
            <span data-slot="run-state" role="status">等待运行</span>
            <div>
              <button data-act="result-toggle" hidden>运行输出</button>
              <button data-act="inspect" aria-pressed="false" hidden>点选定位代码</button>
              <button data-act="reload-preview" hidden>刷新</button>
            </div>
          </div>
          <div class="qzy-result-body">
            <div class="qzy-native" data-slot="preview">
              <div class="qzy-empty"><p>在代码区点「运行」，这里会显示结果。</p></div>
            </div>
            <section class="qzy-output" data-slot="console" hidden>
              <div class="qzy-run-diagnostic" data-slot="run-diagnostic" hidden>
                <strong data-slot="diagnostic-summary" role="status"></strong>
                <p data-slot="diagnostic-explanation"></p>
                <div class="qzy-row"><button data-act="diagnostic-line" hidden>定位代码</button><button data-act="raw-output" aria-expanded="false">查看原始输出</button></div>
              </div>
              <pre data-slot="logs">尚无实际运行输出</pre>
              <div class="qzy-interactive-terminal" data-slot="terminal" aria-label="程序运行终端，点击后直接输入，按回车确认" hidden></div>
              <footer class="qzy-console-footer"><span data-slot="terminal-hint"></span></footer>
            </section>
          </div>
        </section>
      </div>
      <div class="qzy-overlay" data-slot="overlay" hidden>
        <section class="qzy-dialog" role="dialog" aria-modal="true" aria-labelledby="qzy-dialog-title">
          <header><b id="qzy-dialog-title" data-slot="title"></b><button data-act="close">关闭</button></header>
          <div class="qzy-dialog-body" data-slot="body"></div>
        </section>
      </div>`;
  }
  addWindowBar(){
    this.node.insertAdjacentHTML('afterbegin',`
      <div class="qzy-windowbar">
        <div class="qzy-brand">
          <b>求知玉</b>
          <button class="qzy-exercise-picker" data-act="exercises" aria-haspopup="dialog" title="切换练习">
            <span data-slot="exercise-title">学习练习</span><span aria-hidden="true">⌄</span>
          </button>
        </div>
        <div class="qzy-window-actions">
          <button class="qzy-app-settings" type="button" data-act="settings" title="应用设置" aria-label="应用设置" aria-haspopup="dialog" disabled>
            <span class="codicon codicon-settings-gear" aria-hidden="true"></span>
          </button>
          <div class="qzy-window-buttons">
            <button data-act="window" data-window="minimize" title="最小化" aria-label="最小化">—</button>
            <button data-act="window" data-window="maximize" title="最大化或还原" aria-label="最大化或还原">□</button>
            <button data-act="window" data-window="fullscreen" title="全屏（F11），按 Esc 退出" aria-label="全屏">⛶</button>
            <button class="qzy-window-close" data-act="window" data-window="close" title="关闭" aria-label="关闭">×</button>
          </div>
        </div>
      </div>`);
    this.applyTheme(window.localStorage.getItem('qzy-ui-theme')||'light');
    this.$('.qzy-windowbar').ondblclick=event=>{
      if(!event.target.closest('button'))void this.service.windowAction('maximize');
    };
    this.keyHandler=event=>{
      const fromFullscreen=event.key==='Escape'&&window.electronTheiaCore?.isFullScreen?.();
      if(event.key==='F11'||fromFullscreen){
        event.preventDefault();
        void this.service.windowAction('fullscreen');
      }
    };
    window.addEventListener('keydown',this.keyHandler);
  }
  applyTheme(theme){
    const selected=theme==='dark'?'dark':'light';
    this.node.dataset.theme=selected;
    window.localStorage.setItem('qzy-ui-theme',selected);
    this.themeService?.setCurrentTheme(selected,false);
    this.applyTerminalTheme?.();
  }
  async start(){
    this.addWindowBar();
    this.addEnvironmentNotice();
    this.createTerminal();
    this.state=await this.service.initialize(window.electronTheiaCore.WindowMetadata.webcontentId);
    this.tutor=new TutorPanel(this.$('[data-slot="tutor"]'),{
      service:this.service,
      onSettings:()=>this.openAppSettings('ai'),
      onLocate:reference=>this.locateTutorReference(reference),
      onReference:reference=>{if(this.followMentor)void this.locateTutorReference(reference,false);},
    });
    this.ready=true;
    this.$('[data-slot="language"]').onchange=()=>this.updateLanguage();
    await this.openScratch();
    this.$('[data-act="settings"]').disabled=false;
    await this.position();
    this.message('就绪');
  }
  async locateTutorReference(reference, focus=true){
    const control=this.editor?.editor.getControl(),model=control?.getModel();
    if(!model||!reference?.snapshotHash||!Number.isInteger(reference.line)||reference.line<1||reference.line>model.getLineCount())return false;
    const version=model.getVersionId(),exerciseId=this.scratch?.id;
    const source=model.getValue().replace(/\r\n?/g,'\n');
    const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
    const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    if(this.editor?.editor.getControl()!==control||this.scratch?.id!==exerciseId||model.getVersionId()!==version)return false;
    if(hash!==reference.snapshotHash||model.getLineContent(reference.line)!==reference.text){
      if(focus)this.message('这条讲解对应旧代码。重新运行或点「问这行」，可请老师看当前版本。');
      return false;
    }
    this.pendingMentor=null;
    this.clearMentorHighlight();
    const line=reference.line;
    this.mentorControl=control;
    this.mentorDecorationIds=control.deltaDecorations([], [{
      range:{startLineNumber:line,endLineNumber:line,startColumn:1,endColumn:model.getLineMaxColumn(line)},
      options:{isWholeLine:true,className:'qzy-mentor-focus-line',linesDecorationsClassName:'qzy-mentor-focus-gutter'},
    }]);
    this.tutorHighlight=true;
    control.revealLineInCenterIfOutsideViewport(line);
    if(focus){control.setPosition({lineNumber:line,column:1});control.focus();}
    return true;
  }
  clearMentorHighlight(){if(this.mentorControl){try{this.mentorControl.deltaDecorations(this.mentorDecorationIds||[],[]);}catch{}}this.mentorControl=null;this.mentorDecorationIds=[];this.mentorAppliedKey='';this.tutorHighlight=false;}
  acceptPastedNotes(result){
    const marker=result.markers.at(-1);
    if(marker)this.receiveMentorFocus({id:'paste:'+Date.now()+':'+Math.random(),marker});
    this.message(result.invalid?'已移除讲解备注；部分标注格式不正确，未用于高亮。':'已移除讲解备注，只保留代码。');
  }
  receiveMentorFocus(event){
    if(!event?.id||event.id===this.lastMentorId)return;
    const marker=normalizeFocusMarker(event.marker);if(!marker)return;
    this.lastMentorId=event.id;this.pendingMentor={id:event.id,marker,root:this.root};this.mentorHandledId=null;this.clearMentorHighlight();
    void this.applyMentorFocus();
  }
  async applyMentorFocus(){
    const pending=this.pendingMentor;
    if(!this.followMentor||!pending||this.modal||this.mentorApplying||!this.editor||pending.root!==this.root)return;
    if(this.mentorHandledId===pending.id&&this.mentorHandledFile!==this.relative)return;
    this.mentorApplying=true;
    try{
      const target=pending.marker.file||this.relative;
      const same=(a,b)=>this.state?.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
      if(!same(target,this.relative)){
        return;
      }
      if(this.pendingMentor!==pending||this.root!==pending.root||this.modal||!this.followMentor)return;
      const control=this.editor.editor.getControl(),model=control.getModel();
      const key=pending.id+':'+model.uri.toString()+':'+model.getVersionId();
      if(this.mentorAppliedKey===key)return;
      const result=resolveFocusRange(model.getValue(),pending.marker);
      this.clearMentorHighlight();
      if(result.status!=='matched'){
        this.message(result.status==='ambiguous'?'这段代码有多处相同，老师需要指出具体上下文。':'等待写入老师正在讲的代码，写入后会自动高亮。');
        return;
      }
      this.mentorControl=control;
      this.mentorDecorationIds=control.deltaDecorations([], [{range:result.range,options:{isWholeLine:true,className:'qzy-mentor-focus-line',linesDecorationsClassName:'qzy-mentor-focus-gutter'}}]);
      this.mentorAppliedKey=key;this.mentorHandledId=pending.id;this.mentorHandledFile=this.relative;
      if(!control.hasTextFocus())control.revealRangeInCenterIfOutsideViewport(result.range);
      this.message('已高亮老师正在讲的关键代码 · 第 '+result.range.startLineNumber+' 行');
    }catch(error){this.message('暂时无法定位老师提到的代码：'+(error.message||String(error)));}
    finally{this.mentorApplying=false;}
  }
  terminalTheme(){
    const style=getComputedStyle(this.node);
    const color=(name,fallback)=>style.getPropertyValue(name).trim()||fallback;
    return {
      background:color('--output-bg','#ffffff'),
      foreground:color('--text','#171717'),
      cursor:color('--accent','#343434'),
      cursorAccent:color('--output-bg','#ffffff'),
      selectionBackground:color('--selection','#e5e5e5'),
    };
  }
  applyTerminalTheme(){
    if(this.terminal)this.terminal.options.theme=this.terminalTheme();
  }
  createTerminal(){const host=this.$('[data-slot="terminal"]');this.terminal=new Terminal({cols:120,rows:30,fontFamily:'Consolas, "Microsoft YaHei", monospace',fontSize:13,lineHeight:1.35,cursorBlink:true,scrollback:2000,disableStdin:true,theme:this.terminalTheme()});this.terminal.open(host);host.querySelector('textarea')?.setAttribute('aria-label','程序终端输入');host.addEventListener('mousedown',()=>this.terminal.focus());this.terminal.onData(data=>{void this.service.writeTerminal(data).catch(e=>this.message(e.message));});this.terminalListener=e=>this.handleTerminalEvent(e.detail);window.addEventListener('qzy-terminal-data',this.terminalListener);}
  handleTerminalEvent(event){if(event.type==='clear'){this.terminalId=null;this.$('[data-slot="terminal"]').hidden=true;this.$('[data-slot="logs"]').hidden=false;this.terminal.options.disableStdin=true;this.terminal.blur();return;}if(event.type==='reset'){this.terminalId=event.id;this.terminal.reset();this.$('[data-slot="logs"]').hidden=true;this.$('[data-slot="terminal"]').hidden=false;this.terminal.options.disableStdin=false;this.$('[data-slot="terminal-hint"]').textContent='点击上方直接输入 · 按回车确认';void this.position();if(!this.modal)this.terminal.focus();return;}if(event.id!==this.terminalId)return;if(event.type==='data')this.terminal.write(event.data);if(event.type==='exit'){this.terminal.options.disableStdin=true;this.terminal.write('\r\n['+(event.stopped?'已停止运行':'程序结束，退出码 '+event.exitCode)+']\r\n');this.$('[data-slot="terminal-hint"]').textContent='程序已结束，可选中文字复制';}}
  resizeTerminal(){if(!this.terminal||this.resultMode!=='console'||!this.terminalId)return;const host=this.$('[data-slot="terminal"]');if(!host.clientWidth||!host.clientHeight)return;const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');ctx.font='13px Consolas';const cols=Math.max(20,Math.min(400,Math.floor((host.clientWidth-15)/ctx.measureText('M').width))),rows=Math.max(3,Math.min(120,Math.floor(host.clientHeight/(13*1.35))));if(cols!==this.terminal.cols||rows!==this.terminal.rows){this.terminal.resize(cols,rows);void this.service.resizeTerminal(cols,rows);}}
  addEnvironmentNotice(){this.$('[data-slot="console"]').insertAdjacentHTML('afterbegin','<div class="qzy-environment-notice" data-slot="environment-notice" hidden><b data-slot="environment-label"></b><div><button data-act="env">配置运行环境</button><button data-act="help" data-slot="environment-help">安装说明</button></div></div>');}
  updateEnvironmentNotice(){const issue=this.status?.environmentIssue;this.$('[data-slot="environment-notice"]').hidden=!issue;if(issue){this.$('[data-slot="environment-label"]').textContent=issue.label+'需要配置';this.$('[data-slot="environment-help"]').dataset.url=issue.url;}if(this.terminal)this.terminal.options.disableStdin=!(this.status?.running&&this.status?.phase==='running');}
  async openScratch(){if(this.isScratch&&this.editor?.saveable.dirty)await this.editor.saveable.save();this.scratch=await this.service.openScratch();this.root=this.scratch.root;await this.openFile(this.scratch.relative);this.restoreExerciseControls();}
  restoreExerciseControls(){
    if(this.isScratch){const select=this.$('[data-slot="language"]');select.value=this.scratch.runtimeLanguage||'auto';select.onchange=()=>{void this.rememberRuntimeLanguage().catch(error=>this.message('运行语言未保存：'+error.message));};this.updateLanguage();}
    this.updateExerciseBar();
    void this.tutor?.setExercise(this.scratch);
  }
  async rememberRuntimeLanguage(){
    this.updateLanguage();if(!this.isScratch||!this.scratch.id)return;
    const id=this.scratch.id,language=this.$('[data-slot="language"]').value;
    const task=(this.languageSaveTask||Promise.resolve()).catch(()=>{}).then(()=>this.service.setExerciseRuntimeLanguage(id,language));
    this.languageSaveTask=task;
    const item=await task;
    if(this.scratch?.id===id)this.scratch={...this.scratch,runtimeLanguage:item.runtimeLanguage};
  }
  updateExerciseBar(){
    const title=this.$('[data-slot="exercise-title"]');
    if(title)title.textContent=this.isScratch?this.scratch.title:'学习练习';
  }
  async exerciseDialog(language){
    const library=await this.service.exerciseLibrary();this.exerciseCategory=language||this.exerciseCategory||this.scratch?.language;
    this.dialog('学习练习 · 按语言分类',renderExercisePanel(library,this.exerciseCategory),'library');
    this.$('[data-slot="exercise-create-form"]').onsubmit=e=>{e.preventDefault();void this.action('exercise-create').catch(error=>this.exerciseError(error));};
  }
  exerciseError(error){const slot=this.$('[data-slot="exercise-error"]');if(slot)slot.textContent=error.message||String(error);else this.message(error.message||String(error));}
  async switchExercise(id){
    if(this.exerciseSwitchBusy)return;
    this.exerciseSwitchBusy=true;
    try{
      await this.languageSaveTask;
      clearTimeout(this.draftTimer);
      if(this.editor)await this.saveBeforeRun();
      const item=await this.service.openExercise(id);
      this.scratch=item;this.root=item.root;this.status=null;this.pendingMentor=null;this.lastMentorId=null;
      await this.openFile(item.relative);this.restoreExerciseControls();
      this.message('已打开 '+item.title);
    }finally{this.exerciseSwitchBusy=false;}
  }
  get isScratch(){return this.scratch?.root===this.root&&this.relative===this.scratch.relative;}
  updateLanguage(){
    if(!this.editor)return;
    const choice=this.$('[data-slot="language"]').value;
    const state=codeLanguageState(this.editor.editor.document.getText(),choice,this.isScratch?this.scratch.language:'');
    const label=this.$('[data-slot="language-state"]');
    label.textContent=state.label;
    label.title='此处选择运行语言。「学习练习」管理代码和对话。';
    if(this.isScratch)this.editor.editor.document.setLanguageId(CODE_LANGUAGES[state.language]?.editor||'plaintext');
    const detected=state.detection.language;
    const actual=Object.hasOwn(EXERCISE_LANGUAGES,detected)?EXERCISE_LANGUAGES[detected]:null;
    const mismatch=this.isScratch&&actual&&detected!==this.scratch.language;
    this.$('[data-slot="exercise-language-notice"]').hidden=!mismatch;
    if(mismatch){
      const category=EXERCISE_LANGUAGES[this.scratch.language];
      this.$('[data-slot="exercise-language-message"]').textContent='当前代码是 '+actual+'，练习仍归在 '+category+'。';
      this.$('[data-act="exercise-copy-language"]').textContent='复制到新 '+actual+' 练习';
    }
  }
  async copyCodeToMatchingExercise(){
    if(!this.isScratch||this.exerciseSwitchBusy||this.exerciseCreateBusy)return;
    const item=this.scratch,editor=this.editor;
    const code=editor.editor.document.getText();
    const {language}=codeLanguageState(code).detection;
    if(!Object.hasOwn(EXERCISE_LANGUAGES,language)||language===item.language)return;
    this.exerciseCreateBusy=true;
    const button=this.$('[data-act="exercise-copy-language"]');
    button.disabled=true;
    try{
      await this.saveBeforeRun();
      if(this.scratch?.id!==item.id||this.editor!==editor||editor.editor.document.getText()!==code)return;
      const created=await this.service.copyExerciseCode(item.id,language,code);
      if(this.scratch?.id===item.id&&this.editor===editor)await this.switchExercise(created.id);
    }finally{
      button.disabled=false;
      this.exerciseCreateBusy=false;
    }
  }
  setResult(mode){
    this.resultMode=mode;
    this.$('[data-slot="console"]').hidden=mode!=='console';
    this.$('[data-slot="preview"]').hidden=mode==='console';
    const toggle=this.$('[data-act="result-toggle"]');
    toggle.textContent=mode==='console'?'页面效果':'运行输出';
    toggle.hidden=!this.preview;
    for(const action of ['inspect','reload-preview','highlight'])this.$(`[data-act="${action}"]`).hidden=mode!=='web';
    void this.position();
  }
  showRunError(error){this.runError=error.message||String(error);this.setResult('console');this.$('[data-slot="logs"]').textContent=this.runError;this.$('[data-slot="run-state"]').textContent='暂时无法运行 · 说明如下';this.message(this.runError);this.updateRunFeedback();}
  updateFileLabel(){
    if(this.editor)this.$('[data-slot="filename"]').textContent=(this.scratch.title||'当前练习')+' / '+this.relative+(this.editor.saveable.dirty?' · 正在保存…':' · 已保存在本机');
  }
  async saveBeforeRun(){
    if(!this.editor?.saveable.dirty)return;
    const info=await this.service.inspectFile(this.relative);
    if(info.kind!=='text')throw new Error('练习文件不是文本，无法保存。');
    await this.editor.saveable.save();
    if(this.editor.saveable.dirty)throw new Error('练习尚未保存，请重新保存后再试。');
  }
  resetResultForRoot(){
    if(this.resultRoot===this.root)return;
    this.resultRoot=this.root;this.runError='';this.preview=false;this.runSnapshot=null;this.rawOutputOpen=false;
    this.$('[data-act="ask-run"]').disabled=true;
    this.$('[data-act="stop"]').disabled=true;
    this.$('[data-slot="run-state"]').textContent='等待运行';
    this.setResult('empty');
  }
  updateRunFeedback(){
    if(!this.status)return;
    const feedback=runFeedback(this.status,this.runError,this.terminalId,this.rawOutputOpen);
    const diagnostic=feedback.diagnostic;
    const panel=this.$('[data-slot="run-diagnostic"]');
    const summary=this.$('[data-slot="diagnostic-summary"]');
    const explanation=this.$('[data-slot="diagnostic-explanation"]');
    const locate=this.$('[data-act="diagnostic-line"]');
    const raw=this.$('[data-act="raw-output"]');
    panel.hidden=!diagnostic;
    const title=diagnostic?.summary||'';
    if(summary.textContent!==title)summary.textContent=title;
    explanation.textContent=diagnostic?.explanation||'';
    const line=diagnostic?.line;
    locate.hidden=!canLocateDiagnostic(this.runSnapshot,this.editor?.editor,line);
    if(!locate.hidden)locate.textContent='定位到第 '+line+' 行';
    raw.setAttribute('aria-expanded',String(!!this.rawOutputOpen));
    raw.textContent=this.rawOutputOpen?'收起原始输出':'查看原始输出';
    const logs=this.$('[data-slot="logs"]');
    if(logs.textContent!==feedback.output)logs.textContent=feedback.output;
    logs.hidden=!feedback.showLog;
    this.$('[data-slot="terminal"]').hidden=!feedback.showTerminal;
    if(!feedback.showTerminal){
      this.$('[data-slot="terminal-hint"]').textContent=diagnostic?'检查未通过，程序未启动':'运行结果显示在这里';
    }
  }
  async runCode(){
    if(!this.isScratch)return;
    const editor=this.editor,root=this.root, intent=this.runIntent;
    this.runError='';
    clearTimeout(this.draftTimer);
    await this.saveBeforeRun();
    if(this.editor!==editor||this.root!==root||this.runIntent!==intent)return;
    const model=editor.editor.getControl().getModel();
    this.runSnapshot={model,version:model.getVersionId()};
    this.rawOutputOpen=false;
    const result=await this.service.runScratch(editor.editor.document.getText(),this.$('[data-slot="language"]').value);
    if(this.editor!==editor||this.root!==root||this.runIntent!==intent||result.cancelled)return;
    this.updateLanguage();
    this.preview=!!result.url;
    this.setResult(result.url?'web':'console');
    if(result.url){
      await this.position();
      if(this.root!==root||this.runIntent!==intent)return;
      await this.service.showPreview(result.url);
    }
    await this.refresh();
  }
  $(selector){return this.node.querySelector(selector);}
  message(s){this.$('[data-slot="message"]').textContent=s;}
  bounds(slot){const r=this.$(`[data-slot="${slot}"]`).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};}
  async position(){
    if(!this.ready)return;
    if(!this.dividers?.dragging){
      const visible=!this.modal&&this.preview&&this.resultMode==='web';
      await this.service.positionView('preview',this.bounds('preview'),visible);
    }
    this.resizeTerminal();
    if(this.editor?.isAttached){
      const host=this.$('[data-slot="editor"]');
      if(host.clientWidth&&host.clientHeight){
        this.editor.editor.setSize({width:host.clientWidth,height:host.clientHeight});
      }
    }
  }
  hideNative(){if(this.ready)void this.service.positionView('preview',{x:0,y:0,width:0,height:0},false);}
  setMode(mode){this.mode='code';if(mode==='output')this.setResult('console');else if(mode==='code'&&this.preview)this.setResult('web');void this.position();}
  openAppSettings(section='appearance'){
    this.dialog('应用设置','','settings');
    this.settingsPanel=new SettingsPanel(this.$('[data-slot="body"]'),{
      service:this.service,
      section,
      theme:this.node.dataset.theme,
      onTheme:theme=>this.applyTheme(theme),
      onTutorSettingsChange:settings=>{if(settings.configured)this.tutor?.clearConnectionHint();},
    });
  }
  disposeSettingsPanel(){
    this.settingsPanel?.dispose();
    this.settingsPanel=null;
  }
  dialog(title,html,variant=''){
    this.disposeSettingsPanel();
    if(!this.modal)this.returnFocus=document.activeElement;
    this.modal=true;this.terminal?.blur();this.hideNative();
    this.$('.qzy-dialog').classList.toggle('qzy-dialog--library',variant==='library');
    this.$('.qzy-dialog').classList.toggle('qzy-dialog--settings',variant==='settings');
    this.$('[data-slot="title"]').textContent=title;this.$('[data-slot="body"]').innerHTML=html;this.$('[data-slot="overlay"]').hidden=false;
    this.$('[data-slot="overlay"]').onclick=e=>{if(e.target===e.currentTarget)this.close();};
    this.$('[data-slot="overlay"]').onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();this.close();return;}
      if(e.key!=='Tab')return;
      const nodes=[...this.$('.qzy-dialog').querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary')]
        .filter(el=>el.getClientRects().length&&(el.type!=='radio'||el.checked));
      const first=nodes[0],last=nodes.at(-1);
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
    };
    this.$('[data-act="close"]').focus();
  }
  close(){this.disposeSettingsPanel();this.pending=null;this.modal=false;this.$('[data-slot="overlay"]').hidden=true;void this.position();if(this.returnFocus?.isConnected)this.returnFocus.focus();}
  async openFile(relative,line,{preserveFocus=false}={}){
    const root=this.root,request=this.editorOpenSequence=(this.editorOpenSequence||0)+1;
    if(relative!==this.scratch?.relative)return;
    if(this.isScratch&&this.editor.saveable.dirty)await this.editor.saveable.save();
    const info=await this.service.inspectFile(relative);
    if(this.root!==root||request!==this.editorOpenSequence)return;
    if(info.kind!=='text')throw new Error('练习源文件需要是可编辑的文本。');
    const w=await this.editors.getOrCreateByUri(FileUri.create(root).resolve(relative));
    if(this.root!==root||request!==this.editorOpenSequence)return;
    this.resetResultForRoot();this.clearMentorHighlight();clearTimeout(this.draftTimer);
    this.codeListener?.dispose();this.savedListener?.dispose();
    releaseWidget(this.editor,LW);
    const host=this.$('[data-slot="editor"]');host.replaceChildren();
    w.node.style.cssText='position:absolute;inset:0;width:100%;height:100%';
    mountWidget(w,host,LW);this.editor=w;this.relative=relative;this.$('[data-slot="language"]').hidden=false;this.$('[data-act="save"]').disabled=false;
    const control=w.editor.getControl();this.editorDisplayListener?.dispose();this.editorDisplayListener=configureLearningEditor(control);
    if(this.codePasteListener)host.removeEventListener('paste',this.codePasteListener,true);
    this.codePasteListener=event=>pasteWithoutMentorNotes(event,control,result=>this.acceptPastedNotes(result));
    host.addEventListener('paste',this.codePasteListener,true);
    this.updateFileLabel();this.$('[data-slot="language"]').disabled=!this.isScratch;this.$('[data-act="run"]').disabled=!!this.runBusy;this.updateLanguage();
    this.codeListener=control.onDidChangeModelContent(()=>{
      if(this.tutorHighlight)this.clearMentorHighlight();
      this.updateLanguage();this.updateRunFeedback();clearTimeout(this.mentorTimer);this.mentorTimer=setTimeout(()=>void this.applyMentorFocus(),150);
      if(this.isScratch){clearTimeout(this.draftTimer);this.draftTimer=setTimeout(()=>w.saveable.save().catch(e=>this.message(e.message)),500);}
    });
    this.savedListener=w.saveable.onDirtyChanged(()=>{if(this.editor===w)this.updateFileLabel();});
    if(!preserveFocus)this.close();this.setMode('code');
    if(line){const position={line:Math.max(0,line-1),character:0};w.editor.cursor=position;w.editor.revealPosition(position);this.message('已定位 '+(this.isScratch?'自由代码':relative)+' 第 '+line+' 行');}
    if(!preserveFocus)w.editor.focus();await this.position();
  }
  async action(a,d={}){
    if(a==='exercise-copy-language')return this.copyCodeToMatchingExercise();
    if(a==='exercises')return this.exerciseDialog();
    if(a==='exercise-category')return this.exerciseDialog(d.language);
    if(a==='exercise-open')return this.switchExercise(d.id);
    if(a==='exercise-create'){
      if(this.exerciseCreateBusy)return;this.exerciseCreateBusy=true;
      try{const item=await this.service.createExercise(this.$('[data-slot="exercise-category"]').value,this.$('[data-slot="exercise-name"]').value);await this.switchExercise(item.id);}catch(error){this.exerciseError(error);}finally{this.exerciseCreateBusy=false;}return;
    }
    if(a==='exercise-rename'){
      const library=await this.service.exerciseLibrary(),item=library.exercises.find(item=>item.id===d.id);if(!item)return;
      this.dialog('重命名练习',`<label>练习名称<input data-slot="exercise-rename-name" maxlength="60" value="${escapeHTML(item.name)}"></label><div class="qzy-row"><button class="qzy-primary" data-act="exercise-rename-save" data-id="${escapeHTML(item.id)}">保存名称</button><button data-act="exercises">返回练习列表</button></div><p data-slot="exercise-error" role="status"></p>`);return;
    }
    if(a==='exercise-rename-save'){
      try{const item=await this.service.renameExercise(d.id,this.$('[data-slot="exercise-rename-name"]').value);if(this.scratch?.id===item.id){this.scratch=item;this.updateFileLabel();this.updateExerciseBar();void this.tutor?.setExercise(item);}await this.exerciseDialog(item.language);}catch(error){this.exerciseError(error);}return;
    }
    if(a==='exercise-folder')return this.service.openExerciseFolder();
    if(a==='settings')return this.openAppSettings();
    if(a==='window')return this.service.windowAction(d.window);
    if(a==='draft')return this.openScratch();
    if(a==='follow-mentor'){this.followMentor=!this.followMentor;this.$('[data-act="follow-mentor"]').setAttribute('aria-pressed',String(this.followMentor));this.clearMentorHighlight();if(this.followMentor){this.mentorHandledId=null;await this.applyMentorFocus();}else this.message('已暂停跟随讲解，你可以自由查看代码。');return;}
    if(a==='result-toggle'){this.setResult(this.resultMode==='console'&&this.preview?'web':'console');return;}
    if(a==='mode')return this.setMode(d.mode);if(a==='close')return this.close();
    if(a==='save'){if(this.editor){await this.editor.saveable.save();this.message('已保存文件');}return;}
    if(a==='run'){if(this.runBusy)return;if(this.status?.running){this.message('程序仍在运行，可继续输入或点“停止”。');return;}this.runBusy=true;this.$('[data-act="run"]').disabled=true;try{await this.runCode();}catch(error){this.showRunError(error);}finally{this.runBusy=false;this.$('[data-act="run"]').disabled=!this.editor;}return;}
    if(a==='stop'){this.runIntent=(this.runIntent||0)+1;await this.service.stop();await this.refresh();return;}if(a==='reload-preview')return this.service.reloadView('preview');
    if(a==='inspect'){if(!this.preview)return this.message('请先运行网页，再点选页面中的元素。');this.inspect=!this.inspect;await this.service.setInspect(this.inspect);this.$('[data-act="inspect"]').setAttribute('aria-pressed',String(this.inspect));this.message(this.inspect?'点击右侧元素，中间定位源码；再次点击按钮恢复页面交互。':'已恢复正常页面交互');return;}
    if(a==='highlight'){if(!this.editor||!this.preview)return this.message('先打开代码并运行网页，再查看对应效果。');const e=this.editor.editor,line=e.cursor.line,count=await this.service.highlight({filename:this.relative,line:line+1,snippet:e.document.getLineContent(line+1)});this.message(count?`第 ${line+1} 行对应的 ${count} 个元素已在右侧高亮`:'当前行还无法定位到页面元素，可尝试 HTML 元素行或 CSS 选择器行。');return;}
    if(a==='context'){
      if(this.exerciseSwitchBusy||!this.isScratch)return;
      const editor=this.editor.editor;
      return this.tutor?.askAboutCode({
        exerciseId:this.scratch.id, filename:this.relative, language:this.scratch.language,
        code:editor.document.getText(), line:editor.cursor.line+1,
      });
    }
    if(a==='ask-run'){
      const id=this.scratch?.id;
      if(!id||this.exerciseSwitchBusy)return;
      const snapshot=await this.service.getTutorRunSnapshot(id);
      if(this.scratch?.id!==id||this.exerciseSwitchBusy)return;
      if(!snapshot)return this.message('先运行一次当前练习，再请老师看结果。');
      return this.tutor?.askAboutRun(snapshot);
    }
    if(a==='raw-output'){this.rawOutputOpen=!this.rawOutputOpen;this.updateRunFeedback();return;}
    if(a==='diagnostic-line'){
      const editor=this.editor?.editor,line=this.status?.diagnostic?.line;
      if(!canLocateDiagnostic(this.runSnapshot,editor,line))return;
      const position={line:line-1,character:0};
      editor.cursor=position;editor.revealPosition(position);editor.focus();return;
    }
    if(a==='import')return this.importCode();
    if(a==='review'){
      const notes=cleanMentorPaste(this.$('[data-slot="source"]').value);
      if(!notes.code.trim())throw new Error('没有可写入的代码。');
      const control=this.editor.editor.getControl(),model=control.getModel();
      this.pending={editor:this.editor,root:this.root,model,version:model.getVersionId(),notes};
      this.$('[data-slot="diff"]').textContent=notes.code;
      this.$('[data-act="apply"]').disabled=false;
      return;
    }
    if(a==='apply'){
      const pending=this.pending;
      if(!pending)return;
      const {editor,root,model,version,notes}=pending;
      if(this.editor!==editor||this.root!==root||model.getVersionId()!==version){
        this.pending=null;this.$('[data-act="apply"]').disabled=true;
        this.$('[data-slot="diff"]').textContent='练习内容已变化，请重新预览代码。';
        return;
      }
      const control=editor.editor.getControl();
      control.pushUndoStop();
      control.executeEdits('qzy-import',[{range:model.getFullModelRange(),text:notes.code}]);
      control.pushUndoStop();
      this.close();
      if(notes.removed)this.acceptPastedNotes(notes);else this.message('已按你的确认写入当前练习。');
      return;
    }
    if(a==='tools'){this.dialog('工具',`<div class="qzy-row"><button data-act="plugins">插件</button><button data-act="env">运行环境</button><button data-act="notes">笔记</button><button data-act="export">导出记录</button><button data-act="import-notes">导入记录</button></div>`);return;}
    if(a==='plugins'){this.dialog('插件','<div data-slot="plugins" class="qzy-plugin-host"></div>');const w=await this.widgets.getOrCreateWidget('vsx-extensions-view-container');mountWidget(w,this.$('[data-slot="plugins"]'),LW);MessageLoop.sendMessage(w,LW.ResizeMessage.UnknownSize);return;}
    if(a==='env'){this.dialog('运行环境','<p>正在查找已安装的环境，包括 Dev-C++ 附带的编译器…</p>');const tools=await this.service.detectEnvironments();this.$('[data-slot="body"]').innerHTML=tools.map(t=>`<div class="qzy-env"><div><b>${escapeHTML(t.label)}</b><small>${escapeHTML(t.available?t.version+' · '+t.command:t.reason||'未检测到，可选择已安装的路径')}</small></div><button data-act="tool-path" data-tool="${escapeHTML(t.key)}">选择路径</button><button data-act="help" data-url="${escapeHTML(t.url)}">安装说明</button></div>`).join('');return;}
    if(a==='tool-path'){await this.service.chooseTool(d.tool);return this.action('env');}if(a==='help')return this.service.openExternal(d.url);
    if(a==='notes'){this.dialog('学习笔记',`<textarea data-slot="notes" rows="15">${escapeHTML(this.state.notes||'')}</textarea><button data-act="save-notes">保存笔记</button>`);return;}
    if(a==='save-notes'){this.state.notes=this.$('[data-slot="notes"]').value;await this.service.saveState({notes:this.state.notes});this.close();return;}
    if(a==='export')return this.service.exportNotes();if(a==='import-notes'){this.state=await this.service.importNotes()||this.state;return;}
  }
  async importCode(){
    if(!this.isScratch)return;
    const editor=this.editor,root=this.root;
    const code=await this.service.paste();
    if(this.editor!==editor||this.root!==root)return;
    this.dialog('导入到当前练习',`<label>粘贴要导入的代码<textarea data-slot="source" rows="10"></textarea></label><pre data-slot="diff">确认写入会替换当前练习的代码，可用撤销恢复。</pre><div class="qzy-row"><button data-act="review">查看将写入的代码</button><button data-act="apply" disabled>确认写入</button></div>`);
    const source=this.$('[data-slot="source"]');
    source.value=code;
    source.oninput=()=>{this.pending=null;this.$('[data-act="apply"]').disabled=true;};
    source.focus();
  }
  async refresh(){
    if(!this.ready)return;
    if(this.refreshTask)await this.refreshTask;
    if(this.refreshTask)return this.refreshTask;
    const task=this.refreshNow();this.refreshTask=task;
    try{await task;}finally{if(this.refreshTask===task)this.refreshTask=null;}
  }
  async refreshNow(){
    try{
      const status=await this.service.getStatus();if(status.root!==this.root)return;this.status=status;
      if(status.exercise?.id===this.scratch?.id)this.scratch=status.exercise;this.updateExerciseBar();
      this.resetResultForRoot();
      this.updateEnvironmentNotice();this.updateFileLabel();
      this.$('[data-act="ask-run"]').disabled=!status.hasTutorRun;
      this.$('[data-act="stop"]').disabled=!status.running;
      this.updateRunFeedback();
      if(!this.runError)this.$('[data-slot="run-state"]').textContent=status.running?'正在运行…':status.exitCode!==undefined?`运行结束 · 退出码 ${status.exitCode}`:this.preview?'真实网页预览':'写入代码，点击运行';
      const s=this.status.selected;if(s&&s.stamp!==this.stamp&&this.root){this.stamp=s.stamp;await this.openFile(s.filename,s.line);}await this.position();
    }catch(e){this.message(e.message);}
  }
}
export default new ContainerModule(bind=>{
  bind(SERVICE).toDynamicValue(ctx=>ElectronIpcConnectionProvider.createProxy(ctx.container,'/qiuzhiyu/learning',{onTerminalData:event=>window.dispatchEvent(new CustomEvent('qzy-terminal-data',{detail:event}))})).inSingletonScope();
  bind(WidgetFactory).toDynamicValue(ctx=>({id:ID,createWidget:()=>new TwoPane(ctx.container.get(SERVICE),ctx.container.get(EditorManager),ctx.container.get(WidgetManager))})).inSingletonScope();
  bind(FrontendApplicationContribution).toDynamicValue(ctx=>({onStart:()=>{void ctx.container.get(FrontendApplicationStateService).reachedState('ready').then(async()=>{
    const widget=await ctx.container.get(WidgetManager).getOrCreateWidget(ID);
    widget.themeService=ctx.container.get(ThemeService);
    ctx.container.get(ApplicationShell).node.style.display='none';
    mountWidget(widget,document.body,LW);
    window.electronTheiaCore?.setMenuBarVisible?.(false);
  }).catch(console.error);}})).inSingletonScope();
});
