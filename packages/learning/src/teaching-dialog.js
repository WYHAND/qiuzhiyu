import { buildPrompt } from './text-utils.js';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const icon = '<svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M6 7.5c4-1 7-.5 10 2 3-2.5 6-3 10-2v18c-4-1-7-.5-10 2-3-2.5-6-3-10-2v-18Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M16 10v17M10 13h2m-2 4h2m8-4h2m-2 4h2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

export function renderTeachingDialog(state = {}) {
  return `<div class="qzy-teaching-layout">
    <aside class="qzy-teaching-intro">
      <div class="qzy-teaching-icon">${icon}</div>
      <span class="qzy-teaching-eyebrow">你的专属学习节奏</span>
      <h1>每一步，<br>都学明白。</h1>
      <p>从你想学的内容出发，<br>照着代码讲，跟着反馈教。</p>
      <ol class="qzy-teaching-principles">
        <li><span>01</span><div><b>一次一小段</b><small>范围小，解释充分</small></div></li>
        <li><span>02</span><div><b>代码对应结果</b><small>知道改哪里，为什么变</small></div></li>
        <li><span>03</span><div><b>按你的反馈继续</b><small>有疑问，就留在当前讲清楚</small></div></li>
      </ol>
      <div class="qzy-teaching-signature"><span></span> 边学 · 边写 · 边验证</div>
    </aside>
    <div class="qzy-teaching-main">
      <div class="qzy-teaching-form">
        <div class="qzy-teaching-form-title"><h2>今天，想学点什么？</h2><p>写下目标，把教学节奏交给老师。</p></div>
        <label class="qzy-teaching-goal" for="qzy-learning-goal">学习目标 <span>必填</span></label>
        <textarea id="qzy-learning-goal" data-field="topic" rows="2" maxlength="2000" placeholder="例如：我没有基础，想学习网页交互" aria-describedby="qzy-goal-hint qzy-prompt-status">${escapeHTML(state.topic)}</textarea>
        <div class="qzy-teaching-examples" aria-label="快速填写学习目标"><span>试试</span>${['网页交互', 'C 语言入门', 'Python 入门'].map(topic => `<button type="button" data-prompt-example="${topic}">${topic}<span aria-hidden="true">↗</span></button>`).join('')}</div>
        <p class="qzy-teaching-hint" id="qzy-goal-hint">默认零基础，先讲清楚是什么、有什么用，再一步步动手。</p>
        <details class="qzy-teaching-details" data-slot="prompt-background"><summary><span>补充学习情况 <small>选填</small></span><span class="qzy-teaching-chevron" aria-hidden="true">⌄</span></summary><div class="qzy-teaching-details-body"><label>已有基础<input data-field="foundation" maxlength="2000" value="${escapeHTML(state.foundation)}" placeholder="例如：学过 HTML，还不熟悉 CSS"></label><label>想亲手完成什么<input data-field="outcome" maxlength="2000" value="${escapeHTML(state.outcome)}" placeholder="例如：一个可以点击切换主题的网页"></label></div></details>
        <details class="qzy-teaching-details" data-slot="prompt-details"><summary><span>查看与调整提示词 <small>已内置教学约定</small></span><span class="qzy-teaching-chevron" aria-hidden="true">⌄</span></summary><div class="qzy-teaching-details-body"><div class="qzy-prompt-toolbar"><span>可直接编辑，修改学习信息会重新生成。</span><button type="button" data-prompt-reset>恢复默认</button></div><textarea data-slot="prompt-preview" aria-label="完整教学提示词" rows="10" spellcheck="false">${escapeHTML(buildPrompt(state.topic, state.foundation, state.outcome))}</textarea></div></details>
      </div>
      <div class="qzy-teaching-actions"><p data-slot="prompt-status" id="qzy-prompt-status" role="status" aria-live="polite">开始新的学习，不附带编辑器代码。填入后由你确认发送。</p><div><button type="button" class="qzy-prompt-copy" data-act="copy-prompt">复制提示词</button><button type="button" class="qzy-primary qzy-prompt-fill" data-act="fill-prompt">填入 DeepSeek <span aria-hidden="true">→</span></button></div></div>
    </div>
  </div>`;
}

export function bindTeachingDialog(root) {
  const field = key => root.querySelector(`[data-field="${key}"]`);
  const preview = root.querySelector('[data-slot="prompt-preview"]');
  const status = root.querySelector('[data-slot="prompt-status"]');
  let edited = false;
  const setStatus = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle('qzy-prompt-error', error);
  };
  const regenerate = () => {
    preview.value = buildPrompt(field('topic').value, field('foundation').value, field('outcome').value);
    setStatus(edited ? '已按学习信息重新生成提示词，自定义修改已重置。' : '提示词已更新，填入后由你确认发送。');
    edited = false;
    field('topic').removeAttribute('aria-invalid');
  };
  for (const key of ['topic', 'foundation', 'outcome']) field(key).addEventListener('input', regenerate);
  preview.addEventListener('input', () => { edited = true; setStatus('将使用你调整后的提示词。'); });
  root.querySelector('[data-prompt-reset]').addEventListener('click', regenerate);
  for (const button of root.querySelectorAll('[data-prompt-example]')) button.addEventListener('click', () => {
    field('topic').value = button.dataset.promptExample;
    regenerate();
    field('topic').focus();
  });
  return {
    setStatus,
    focus: () => field('topic').focus(),
    read() {
      if (!field('topic').value.trim()) {
        field('topic').setAttribute('aria-invalid', 'true');
        setStatus('先写下你想学什么，就可以开始。', true);
        field('topic').focus();
        return null;
      }
      if (!preview.value.trim()) {
        root.querySelector('[data-slot="prompt-details"]').open = true;
        setStatus('提示词为空，可以编辑内容或点击“恢复默认”。', true);
        preview.focus();
        return null;
      }
      return { topic: field('topic').value.trim(), foundation: field('foundation').value.trim(), outcome: field('outcome').value.trim(), text: preview.value };
    },
    setBusy(busy) { for (const button of root.querySelectorAll('[data-act="fill-prompt"], [data-act="copy-prompt"]')) button.disabled = busy; }
  };
}
