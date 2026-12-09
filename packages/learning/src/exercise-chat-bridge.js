// Local display aliases only: no private DeepSeek API, account mutation or
// automatic message submission. Real conversation URLs remain unchanged.
function installAliases(entries) {
  if (window.__qzyExerciseAliases) return window.__qzyExerciseAliases.update(entries);
  let titles = new Map(), timer;
  const changed = new Map();
  const urlOf = href => {
    try {
      const url = new URL(href, location.href);
      return url.origin === 'https://chat.deepseek.com' && /^\/a\/chat\/s\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname) ? url.origin + url.pathname.replace(/\/$/, '') : null;
    } catch { return null; }
  };
  const scan = () => {
    for (const [node, record] of changed) {
      if (!node.isConnected) { changed.delete(node); continue; }
      if (!titles.has(record.url)) {
        if (node.nodeValue === record.assigned) node.nodeValue = record.original;
        changed.delete(node);
      }
    }
    for (const link of document.querySelectorAll('a[href]')) {
      const url = urlOf(link.getAttribute('href')), title = titles.get(url);
      if (!title || link.closest('pre,code,[contenteditable="true"],.ds-markdown,[data-qzy-internal-focus]')) continue;
      const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
      let node, best;
      while ((node = walker.nextNode())) {
        const text = node.nodeValue.trim();
        if (text && text.length < 180 && !node.parentElement?.closest('button,svg,[role="button"]') && (!best || text.length > best.nodeValue.trim().length)) best = node;
      }
      if (!best) continue;
      let record = changed.get(best);
      if (record?.url !== url || best.nodeValue !== record.assigned) record = { url, original: best.nodeValue };
      record.assigned = title; changed.set(best, record);
      if (best.nodeValue !== title) best.nodeValue = title;
      if (link.getAttribute('data-qzy-exercise-title') !== title) link.setAttribute('data-qzy-exercise-title', title);
    }
  };
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 100); });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  const update = entries => { titles = new Map(entries); scan(); return true; };
  window.__qzyExerciseAliases = { update, observer };
  return update(entries);
}

export function exerciseAliasesScript(exercises) {
  const entries = exercises.filter(item => item.chatUrl).map(item => [item.chatUrl, item.title]);
  return `(() => { const __name = value => value; return (${installAliases.toString()})(${JSON.stringify(entries)}); })()`;
}
