import '../resources/tutor-panel.css';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function readLesson(content) {
  try {
    const lesson = JSON.parse(content);
    if (lesson && typeof lesson === 'object' && !Array.isArray(lesson)) return lesson;
  } catch { /* Keep older plain-text replies readable. */ }
  return { action: 'ask', answer: content, references: [] };
}

export class TutorPanel {
  constructor(host, { service, onLocate, onReference, onSettings }) {
    this.host = host;
    this.service = service;
    this.onLocate = onLocate;
    this.onReference = onReference;
    this.onSettings = onSettings;
    this.drafts = new Map();
    this.pending = new Set();
    this.messages = [];
    host.innerHTML = `
      <header class="qzy-tutor-head">
        <h2>老师讲解</h2>
      </header>
      <div class="qzy-tutor-scroll">
        <section class="qzy-lesson" data-lesson>
          <div class="qzy-lesson-step" data-step hidden></div>
          <h3 data-exercise-title>打开一个练习</h3>
          <div class="qzy-lesson-intro" data-concept></div>
          <div data-start-wrap hidden>
            <label class="qzy-topic-label">想学什么 <small>选填</small><input data-topic maxlength="300" placeholder="例如：变量是怎么存东西的"></label>
            <button type="button" class="qzy-tutor-start" data-action="start">开始学习</button>
          </div>
          <div class="qzy-conversation" data-conversation aria-label="课内问答" aria-live="polite"></div>
          <div class="qzy-practice-step" data-task-wrap hidden>
            <h4>你来试一次</h4>
            <div data-task></div>
            <p class="qzy-expected" data-expected hidden></p>
            <button type="button" class="qzy-next-step" data-action="next">下一步</button>
          </div>
          <details class="qzy-lesson-history" data-history hidden>
            <summary>之前的讲解</summary>
            <div data-history-body></div>
          </details>
        </section>
      </div>
      <form class="qzy-composer" data-form>
        <div class="qzy-attachment" data-attachment hidden></div>
        <div class="qzy-composer-bottom">
          <textarea data-message rows="2" maxlength="8000" aria-label="问老师" placeholder="有疑问就问老师…"></textarea>
          <button type="submit" class="qzy-send" data-send disabled>发送</button>
        </div>
        <div class="qzy-tutor-status" data-status hidden>
          <span data-status-text role="status"></span>
          <button type="button" data-action="open-ai-settings" hidden>前往设置</button>
        </div>
      </form>`;
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    host.addEventListener('click', event => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (action) void this.handleAction(action);
    }, options);
    this.$('[data-form]').addEventListener('submit', event => {
      event.preventDefault();
      this.submitDraft();
    }, options);
    this.$('[data-message]').addEventListener('input', () => this.updateActions(), options);
    this.$('[data-message]').addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.submitDraft();
      }
    }, options);
  }

  $(selector) { return this.host.querySelector(selector); }

  async setExercise(exercise) {
    if (this.exercise?.id === exercise?.id && this.exercise?.name === exercise?.name) return;
    if (this.exercise) this.drafts.set(this.exercise.id, this.currentDraft());
    this.exercise = exercise;
    this.messages = [];
    this.loading = true;
    this.restoreDraft(this.drafts.get(exercise?.id));
    this.setStatus('');
    this.renderLesson();
    if (!exercise?.id) { this.loading = false; return; }
    try {
      const state = await this.service.getTutorState(exercise.id);
      if (this.exercise !== exercise || this.disposed) return;
      this.messages = state?.messages || [];
    } catch (error) {
      if (this.exercise === exercise) this.setStatus(error.message);
    } finally {
      if (this.exercise === exercise && !this.disposed) {
        this.loading = false;
        this.renderLesson();
        this.$('.qzy-tutor-scroll').scrollTop = 0;
      }
    }
  }

  askAboutRun(snapshot) {
    this.prepareQuestion('帮我看一下这次运行结果。', snapshot, 'run');
  }

  askAboutCode(snapshot) {
    this.prepareQuestion(`请用人话讲一下第 ${snapshot.line} 行的作用。`, snapshot, 'code');
  }

  prepareQuestion(text, snapshot, kind) {
    const draft = this.currentDraft();
    this.restoreDraft({ ...draft, text: draft.text.trim() || text, snapshot, kind });
    this.$('[data-message]').focus();
  }

  currentDraft() {
    return {
      text: this.$('[data-message]').value,
      topic: this.$('[data-topic]').value,
      snapshot: this.attachment?.snapshot,
      kind: this.attachment?.kind,
    };
  }

  restoreDraft(draft = {}) {
    this.$('[data-message]').value = draft.text || '';
    this.$('[data-topic]').value = draft.topic || '';
    this.attachment = draft.snapshot ? { snapshot: draft.snapshot, kind: draft.kind } : null;
    this.renderAttachment();
    this.updateActions();
  }

  renderAttachment() {
    const host = this.$('[data-attachment]');
    host.replaceChildren();
    host.hidden = !this.attachment;
    if (!this.attachment) return;
    const { snapshot, kind } = this.attachment;
    const details = element('details');
    details.append(element('summary', '', kind === 'run' ? '本次运行的代码、输入与输出' : `当前代码 · 第 ${snapshot.line} 行`));
    details.append(element('pre', '', snapshot.code));
    if (kind === 'run' && snapshot.input) {
      details.append(element('b', '', '输入'), element('pre', '', snapshot.input.slice(-2000)));
    }
    if (kind === 'run' && snapshot.output) {
      details.append(element('b', '', '输出'), element('pre', '', snapshot.output.slice(-8000)));
    }
    const remove = element('button', 'qzy-attachment-remove', '移除');
    remove.type = 'button';
    remove.dataset.action = 'remove-attachment';
    host.append(details, remove);
  }

  async handleAction(action) {
    if (this.disposed) return;
    if (action === 'open-ai-settings') return this.onSettings?.();
    if (action === 'remove-attachment') {
      this.attachment = null;
      this.renderAttachment();
      this.$('[data-message]').focus();
      return;
    }
    if (action === 'start' || action === 'next') {
      const topic = this.$('[data-topic]').value.trim();
      const intro = topic ? `我想学${topic}。请从第一个知识点开始讲。` : '请从第一个知识点开始讲。';
      const message = action === 'start' ? intro : '我懂了，继续下一个知识点。';
      return this.send(action, { message, topic });
    }
  }

  submitDraft() {
    const draft = this.currentDraft();
    const message = draft.text.trim();
    if (!message) return;
    const continueLesson = !draft.snapshot && this.steps().length > 0
      && /^(懂了|明白了|学会了|下一步|继续)[！!。.　 ]*$/u.test(message);
    void this.send(continueLesson ? 'next' : 'ask', { message, topic: draft.topic.trim(), snapshot: draft.snapshot }, draft);
  }

  async send(action, { message, topic, snapshot }, draft) {
    const id = this.exercise?.id;
    if (!id || this.loading || this.pending.has(id)) return;
    this.pending.add(id);
    if (draft) this.restoreDraft({ topic: draft.topic });
    this.setStatus('老师正在回复…', { action });
    this.updateActions();
    try {
      const reply = await this.service.sendTutorMessage({ exerciseId: id, message, action, topic, snapshot, attachCode: !!snapshot });
      const state = await this.service.getTutorState(id);
      if (this.exercise?.id !== id || this.disposed) return;
      this.messages = state.messages;
      this.renderLesson();
      if (reply.references?.[0]) this.onReference?.(reply.references[0]);
      if (action === 'ask') this.$('[data-conversation]').lastElementChild?.scrollIntoView({ block: 'nearest' });
      else this.$('.qzy-tutor-scroll').scrollTop = 0;
      this.setStatus('');
    } catch (error) {
      if (this.disposed) return;
      if (this.exercise?.id !== id) {
        if (draft) this.drafts.set(id, draft);
        return;
      }
      if (draft && !this.$('[data-message]').value) this.restoreDraft(draft);
      const needsConnection = /尚未配置 DeepSeek 密钥/.test(error.message);
      const needsKeyUpdate = /DeepSeek 密钥无效/.test(error.message);
      const message = needsConnection ? '请先连接 AI 老师。'
        : needsKeyUpdate ? 'AI 老师连接失败，请更新密钥。' : error.message;
      this.setStatus(message, { action, showSettings: needsConnection || needsKeyUpdate });
    } finally {
      this.pending.delete(id);
      if (!this.disposed && this.exercise?.id === id) this.updateActions();
    }
  }

  steps() {
    return this.messages
      .map((message, index) => message.role === 'assistant' ? { lesson: readLesson(message.content), index } : null)
      .filter(step => step && ['start', 'next'].includes(step.lesson.action));
  }

  renderLesson() {
    const steps = this.steps(), current = steps.at(-1), lesson = current?.lesson;
    this.$('[data-exercise-title]').textContent = lesson?.concept || this.exercise?.title || '打开一个练习';
    const stepLabel = this.$('[data-step]');
    stepLabel.hidden = !lesson;
    stepLabel.textContent = lesson ? `第 ${steps.length} 步` : '';
    this.renderText(this.$('[data-concept]'), lesson?.explanation || '');
    this.$('[data-start-wrap]').hidden = !this.exercise || !!lesson;
    const task = this.$('[data-task-wrap]');
    task.hidden = !lesson;
    this.renderText(this.$('[data-task]'), lesson?.task || '');
    const expected = this.$('[data-expected]');
    expected.hidden = !lesson?.expected;
    expected.textContent = lesson?.expected ? `预期结果 · ${lesson.expected}` : '';
    const split = current ? current.index - 1 : 0;
    const history = this.$('[data-history]');
    history.hidden = split <= 0;
    this.renderConversation(this.$('[data-history-body]'), this.messages.slice(0, split), true);
    const conversation = this.$('[data-conversation]');
    this.renderConversation(conversation, this.messages.slice(split), false);
    const refs = this.referenceButtons(lesson?.references);
    if (refs) conversation.prepend(refs);
    this.updateActions();
  }

  renderConversation(container, messages, includeLessons) {
    container.replaceChildren();
    for (let index = 0; index < messages.length; index++) {
      const reply = messages[index];
      if (reply.role !== 'assistant') continue;
      const lesson = readLesson(reply.content);
      if (!includeLessons && lesson.action !== 'ask') continue;
      const turn = element('article', 'qzy-turn');
      const question = messages[index - 1];
      if (question?.role === 'user' && lesson.action === 'ask') {
        turn.append(this.messageBlock('我', question.content));
      }
      const answer = lesson.action === 'ask'
        ? lesson.answer || lesson.explanation
        : [lesson.concept, lesson.explanation, lesson.task].filter(Boolean).join('\n\n');
      turn.append(this.messageBlock('老师', answer));
      const references = this.referenceButtons(lesson.references);
      if (references) turn.append(references);
      container.append(turn);
    }
  }

  messageBlock(label, content) {
    const block = element('div', 'qzy-message');
    const body = element('div', 'qzy-message-body');
    this.renderText(body, content || '');
    block.append(element('div', 'qzy-message-author', label), body);
    return block;
  }

  referenceButtons(references) {
    if (!references?.length) return null;
    const list = element('div', 'qzy-references');
    for (const reference of references) {
      const button = element('button', 'qzy-reference', `定位第 ${reference.line} 行 ↗`);
      button.type = 'button';
      button.dataset.reference = String(reference.line);
      button.title = reference.explanation || reference.text;
      button.addEventListener('click', () => void this.onLocate?.(reference));
      list.append(button);
    }
    return list;
  }

  renderText(container, text) {
    container.replaceChildren();
    const chunks = String(text).split(/```([^\n`]*)\n([\s\S]*?)```/g);
    for (let index = 0; index < chunks.length; index += 3) {
      for (const paragraph of chunks[index].split(/\n{2,}/).filter(Boolean)) {
        const node = element('p');
        for (const [i, fragment] of paragraph.split(/`([^`\n]+)`/g).entries()) {
          node.append(i % 2 ? element('code', '', fragment) : document.createTextNode(fragment));
        }
        container.append(node);
      }
      const code = chunks[index + 2];
      if (code === undefined) continue;
      const block = element('div', 'qzy-code-example');
      const copy = element('button', 'qzy-copy-example', '复制代码');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        try { await this.service.copy(code); copy.textContent = '已复制'; }
        catch (error) { this.setStatus(error.message); }
      });
      const pre = element('pre', 'qzy-code-block');
      pre.append(element('code', '', code));
      block.append(copy, pre);
      container.append(block);
    }
  }

  updateActions() {
    const disabled = !this.exercise || this.loading || this.pending.has(this.exercise.id);
    this.$('[data-action="start"]').disabled = disabled;
    this.$('[data-action="next"]').disabled = disabled;
    this.$('[data-send]').disabled = disabled || !this.$('[data-message]').value.trim();
  }

  clearConnectionHint() {
    if (!this.$('[data-action="open-ai-settings"]').hidden) this.setStatus('');
  }

  setStatus(message, { action = 'ask', showSettings = false } = {}) {
    const status = this.$('[data-status]');
    const target = action === 'start' ? '[data-start-wrap]'
      : action === 'next' ? '[data-task-wrap]' : '[data-form]';
    const container = this.$(target);
    if (status.parentElement !== container) container.append(status);
    this.$('[data-status-text]').textContent = message;
    this.$('[data-action="open-ai-settings"]').hidden = !showSettings;
    status.hidden = !message;
  }

  dispose() {
    this.disposed = true;
    this.events.abort();
    this.host.replaceChildren();
  }
}