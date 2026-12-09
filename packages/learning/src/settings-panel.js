import '../resources/settings-panel.css';

export class SettingsPanel {
  constructor(host, { service, theme, onTheme, onTutorSettingsChange, section }) {
    this.host = host;
    this.service = service;
    this.onTutorSettingsChange = onTutorSettingsChange;
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    host.classList.add('qzy-settings-panel');
    host.innerHTML = `
      <nav class="qzy-settings-nav" aria-label="设置分类">
        <button type="button" data-settings-nav="appearance">外观</button>
        <button type="button" data-settings-nav="ai">AI 老师</button>
      </nav>
      <div class="qzy-settings-body">
        <section data-settings-section="appearance">
          <h2>外观</h2>
          <fieldset class="qzy-theme-options">
            <legend>主题</legend>
            <div class="qzy-theme-choices">
              <label class="qzy-theme-option">
                <input type="radio" name="qzy-theme" value="light" data-settings-theme="light">
                <span class="qzy-theme-preview qzy-theme-light" aria-hidden="true"><i></i><i></i><i></i></span>
                <span class="qzy-theme-name">白色</span>
                <span class="qzy-theme-check" aria-hidden="true">✓</span>
              </label>
              <label class="qzy-theme-option">
                <input type="radio" name="qzy-theme" value="dark" data-settings-theme="dark">
                <span class="qzy-theme-preview qzy-theme-dark" aria-hidden="true"><i></i><i></i><i></i></span>
                <span class="qzy-theme-name">黑色</span>
                <span class="qzy-theme-check" aria-hidden="true">✓</span>
              </label>
            </div>
          </fieldset>
        </section>
        <section data-settings-section="ai" hidden>
          <h2>AI 老师</h2>
          <div class="qzy-provider"><strong>DeepSeek</strong><span data-provider-state></span></div>
          <form data-key-form>
            <label for="qzy-settings-key">API 密钥</label>
            <input id="qzy-settings-key" data-key type="password" autocomplete="new-password" maxlength="1000" placeholder="粘贴 DeepSeek API 密钥">
            <p class="qzy-key-note">密钥加密保存在本机，使用时从你的 DeepSeek 账号余额扣费。</p>
            <div class="qzy-key-actions">
              <button type="submit" class="qzy-primary">保存密钥</button>
              <button type="button" data-settings-action="clear-key" disabled>清除本机密钥</button>
            </div>
            <p class="qzy-key-state" data-key-state role="status" hidden></p>
          </form>
        </section>
      </div>`;
    this.$(`[data-settings-theme="${theme === 'dark' ? 'dark' : 'light'}"]`).checked = true;
    host.addEventListener('click', event => {
      const section = event.target.closest('[data-settings-nav]')?.dataset.settingsNav;
      if (section) this.selectSection(section);
      if (event.target.closest('[data-settings-action="clear-key"]')) void this.saveKey('');
    }, options);
    host.addEventListener('change', event => {
      if (event.target.matches('[data-settings-theme]')) onTheme(event.target.value);
    }, options);
    this.$('[data-key-form]').addEventListener('submit', event => {
      event.preventDefault();
      const input = this.$('[data-key]');
      const key = input.value.trim();
      if (key) void this.saveKey(key);
      else {
        this.setStatus('请输入 API 密钥。');
        input.focus();
      }
    }, options);
    this.selectSection(section);
  }

  $(selector) { return this.host.querySelector(selector); }

  selectSection(section) {
    const selected = section === 'ai' ? 'ai' : 'appearance';
    for (const panel of this.host.querySelectorAll('[data-settings-section]')) {
      panel.hidden = panel.dataset.settingsSection !== selected;
    }
    for (const button of this.host.querySelectorAll('[data-settings-nav]')) {
      if (button.dataset.settingsNav === selected) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    if (selected === 'ai' && !this.settings && !this.loading) void this.loadKeyState();
  }

  async loadKeyState() {
    this.loading = true;
    this.updateButtons();
    this.$('[data-provider-state]').textContent = '正在读取…';
    try {
      const settings = await this.service.getTutorSettings();
      if (!this.events.signal.aborted) this.showKeyState(settings);
    } catch (error) {
      if (!this.events.signal.aborted) {
        this.$('[data-provider-state]').textContent = '';
        this.setStatus(error.message);
      }
    } finally {
      this.loading = false;
      if (!this.events.signal.aborted) this.updateButtons();
    }
  }

  async saveKey(key) {
    if (this.loading || this.saving) return;
    this.saving = true;
    this.updateButtons();
    this.setStatus(key ? '正在保存…' : '正在清除…');
    try {
      const settings = await this.service.saveTutorKey(key);
      this.onTutorSettingsChange?.(settings);
      if (this.events.signal.aborted) return;
      this.showKeyState(settings);
      this.$('[data-key]').value = '';
      this.setStatus(key ? '密钥已保存' : '已清除本机密钥');
    } catch (error) {
      if (!this.events.signal.aborted) this.setStatus(error.message);
    } finally {
      this.saving = false;
      if (!this.events.signal.aborted) this.updateButtons();
    }
  }

  showKeyState(settings) {
    this.settings = settings;
    const status = settings.keySource === 'environment' ? '已从环境变量读取'
      : settings.configured ? '密钥已保存' : '未配置';
    this.$('[data-provider-state]').textContent = status;
  }

  updateButtons() {
    const busy = this.loading || this.saving;
    this.$('[data-key-form] button[type="submit"]').disabled = busy;
    this.$('[data-settings-action="clear-key"]').disabled = busy || !this.settings?.configured;
  }

  setStatus(message) {
    const status = this.$('[data-key-state]');
    status.textContent = message;
    status.hidden = !message;
  }

  dispose() {
    this.events.abort();
    this.host.replaceChildren();
    this.host.classList.remove('qzy-settings-panel');
  }
}