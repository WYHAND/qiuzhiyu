// Runs in the website's sandbox. It only observes assistant output and hides our
// metadata blocks; it never reads the input box, submits messages, or edits code.
function installBridge(channel) {
  if (window.__qzyMentorBridge) return;
  const rootSelector = '[data-message-author-role="assistant"], [data-role="assistant"], .ds-markdown';
  const hidden = new WeakSet(), values = new WeakMap();
  let sequence = 0, timer, href = location.href, lastSent = '';
  const style = document.createElement('style');
  style.textContent = '[data-qzy-internal-focus]{display:none!important}';
  document.head.append(style);
  const roots = () => [...document.querySelectorAll(rootSelector)].filter(root => !root.closest('[data-message-author-role="user"], [data-role="user"], .ds-think-content, [data-thinking="true"]'));
  const scan = emit => {
    if (href !== location.href) { href = location.href; emit = false; lastSent = ''; }
    const messages = roots(), latest = messages.at(-1);
    const seen = new Set();
    for (const root of messages) for (const pre of root.querySelectorAll('pre')) {
      if (seen.has(pre)) continue;
      seen.add(pre);
      const code = pre.querySelector('code') || pre;
      const header = pre.parentElement?.firstElementChild;
      const label = header && !/^(?:PRE|CODE|P|H[1-6]|UL|OL)$/.test(header.tagName) && header.textContent.length < 80 ? header.textContent : '';
      const language = [code.className, pre.className, code.dataset.language, pre.dataset.language, label].join(' ');
      if (!/\bqzy-focus\b/.test(language) && !hidden.has(pre)) continue;
      const wrapper = pre.closest('[data-code-block], .md-code-block, .code-block');
      (wrapper && wrapper.querySelectorAll('pre').length === 1 ? wrapper : pre).setAttribute('data-qzy-internal-focus', '');
      hidden.add(pre);
      const text = code.textContent || '';
      if (text.length > 16000 || values.get(pre) === text) continue;
      values.set(pre, text);
      if (!emit || !latest?.contains(pre)) continue; // Never replay history or user messages.
      try {
        const marker = JSON.parse(text);
        if (lastSent === text) continue;
        lastSent = text;
        console.info('QZY_MENTOR_FOCUS:' + JSON.stringify({ channel, sequence: ++sequence, marker }));
      } catch { /* A streaming block may not contain complete JSON yet. */ }
    }
  };
  scan(false);
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => scan(true), 80); });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.__qzyMentorBridge = { observer, scan: () => scan(true) };
}

export function mentorBridgeScript(channel) {
  // The development bundle adds __name calls inside stringified functions.
  // Supply that local helper in the website sandbox as well as in unbundled tests.
  return `(() => { const __name = value => value; return (${installBridge.toString()})(${JSON.stringify(channel)}); })()`;
}
