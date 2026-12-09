import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTeachingDialog } from '../src/teaching-dialog.js';
import { buildPrompt } from '../src/text-utils.js';

test('new learning dialog produces the same clean prompt even when old editor context is supplied', () => {
  const state={topic:'Vue',foundation:'零基础',outcome:'',notes:'OLD_NOTES_DO_NOT_SHARE',summary:'OLD_PROGRESS_DO_NOT_SHARE'};
  const oldWorkspace={filename:'old-lesson-secret.html',code:'<button id="OLD_SOURCE_DO_NOT_SHARE">旧按钮</button>'};
  const html=renderTeachingDialog(state,oldWorkspace);
  for(const value of [oldWorkspace.filename,'OLD_SOURCE_DO_NOT_SHARE',state.notes,state.summary])assert(!html.includes(value));
  const encoded=html.match(/<textarea data-slot="prompt-preview"[^>]*>([\s\S]*?)<\/textarea>/)?.[1];
  assert(encoded,'Dialog must contain a complete prompt preview');
  const prompt=encoded.replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&gt;/g,'>').replace(/&lt;/g,'<').replace(/&amp;/g,'&');
  assert.equal(prompt,buildPrompt(state.topic,state.foundation,state.outcome));
  assert(prompt.includes('主题：Vue'));
  assert(html.includes('不附带编辑器代码'));
  assert(!html.includes('Vue 框架'));
  assert(!prompt.includes('npm create'));
  assert(!prompt.includes('启动项目'));
});
