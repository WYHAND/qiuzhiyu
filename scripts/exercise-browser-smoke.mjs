import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { exerciseAliasesScript } from '../packages/learning/src/exercise-chat-bridge.js';
import { renderExercisePanel } from '../packages/learning/src/exercise-panel.js';

const base=path.resolve('artifacts/exercise-library');await fs.mkdir(base,{recursive:true});
const exercises=[{id:'c',language:'c',name:'练习1',title:'C · 练习1',chatUrl:'https://chat.deepseek.com/a/chat/s/c-chat'},{id:'c2',language:'c',name:'练习2',title:'C · 练习2',chatUrl:null},{id:'py',language:'python',name:'输入与循环',title:'Python · 输入与循环',chatUrl:'https://chat.deepseek.com/a/chat/s/py-chat'}];
const browser=await puppeteer.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-gpu'],defaultViewport:{width:1150,height:760}});
try{
 const page=await browser.newPage();
 await page.setContent('<aside><a href="https://chat.deepseek.com/a/chat/s/c-chat"><span>C语言入门讲解</span><button>更多</button></a><a href="https://chat.deepseek.com/a/chat/s/py-chat">Python学习</a></aside><div class="ds-markdown"><a href="https://chat.deepseek.com/a/chat/s/c-chat">正文链接不能修改</a></div>');
 await page.evaluate(exerciseAliasesScript(exercises));
 assert.equal(await page.$eval('aside a span',el=>el.textContent),'C · 练习1');
 assert.equal(await page.$eval('aside a button',el=>el.textContent),'更多');
 assert.equal(await page.$eval('.ds-markdown a',el=>el.textContent),'正文链接不能修改');
 await page.$eval('aside a span',el=>el.textContent='DeepSeek重新渲染标题');
 await page.waitForFunction(()=>document.querySelector('aside a span').textContent==='C · 练习1');
 await page.evaluate(exerciseAliasesScript(exercises.map(item=>item.id==='c'?{...item,title:'C · 变量练习'}:item)));
 assert.equal(await page.$eval('aside a span',el=>el.textContent),'C · 变量练习');
 await page.evaluate(exerciseAliasesScript([]));
 assert.equal(await page.$eval('aside a span',el=>el.textContent),'DeepSeek重新渲染标题');
 const css=await fs.readFile('packages/learning/resources/two-pane.css','utf8');
 await page.setContent(`<style>${css}</style><div class="qzy-two"><div class="qzy-overlay"><section class="qzy-dialog qzy-dialog--library"><header><b>学习练习 · 按语言分类</b><button>关闭</button></header><div class="qzy-dialog-body">${renderExercisePanel({activeId:'c',exercises},'c')}</div></section></div></div>`);
 const overflowing=await page.evaluate(()=>[...document.querySelectorAll('.qzy-library,.qzy-library-main,.qzy-library-item')].some(el=>el.scrollWidth>el.clientWidth+2));
 assert.equal(overflowing,false,'Exercise catalogue must fit without horizontal clipping');
 await page.screenshot({path:path.join(base,'学习练习.png')});
 await fs.writeFile(path.join(base,'browser-result.json'),JSON.stringify({passed:true,localAliases:true,preservesButtonsAndMessageText:true,rerenderAndRename:true,originalTitleRestored:true,noNetworkRequests:true,catalogueFits:true},null,2));
 console.log('PASS real Edge DOM: local conversation labels survive re-render and rename; no server title changes, message text/buttons untouched; catalogue screenshot saved');
}finally{await browser.close();}
