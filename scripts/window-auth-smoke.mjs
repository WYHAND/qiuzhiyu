import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
const browser=await puppeteer.connect({browserURL:'http://127.0.0.1:9222',defaultViewport:null});
try{
 const page=(await browser.pages()).find(p=>p.url().includes('/lib/frontend/index.html'));
 await page.waitForFunction(()=>document.querySelector('[data-slot="message"]')?.textContent.startsWith('就绪'));
 assert.equal(await page.$$eval('.qzy-window-buttons button',b=>b.length),4);
 const status=await page.evaluate(async()=>{
   const c=window.theia.container,key=[...c._bindingDictionary._map.keys()].find(k=>k?.name==='WidgetManager');
   const w=await c.get(key).getOrCreateWidget('qiuzhiyu.two-pane'),delay=()=>new Promise(r=>setTimeout(r,250));
   const initialMax=window.electronTheiaCore.isMaximized(),initialFull=window.electronTheiaCore.isFullScreen();
   await w.service.windowAction('maximize');await delay();const max=window.electronTheiaCore.isMaximized();
   await w.service.windowAction('maximize');await delay();
   await w.service.windowAction('fullscreen');await delay();const full=window.electronTheiaCore.isFullScreen();
   await w.service.windowAction('fullscreen');await delay();
   const min=await w.service.windowAction('minimize');await w.service.windowAction('restore');await delay();
   return {max: max!==initialMax,full: full!==initialFull,minimized:min.minimized};
 });
 assert.equal(status.max,true);assert.equal(status.full,true);assert.equal(status.minimized,true);
 const ai=(await browser.pages()).find(p=>p.url().startsWith('https://chat.deepseek.com'));
 if(ai){
   const signedIn=await ai.evaluate(()=>!location.pathname.includes('sign_in')&&!!document.querySelector('textarea'));
   if(signedIn)console.log('PASS actual DeepSeek chat page reached after user authorization');
   else{
     await ai.waitForFunction(()=>Array.from(document.querySelectorAll('iframe')).some(f=>{try{return new URL(f.src).hostname==='open.weixin.qq.com'&&new URL(f.src).searchParams.get('self_redirect')==='true';}catch{return false;}}),{timeout:15000});
     console.log('PASS official QR frame uses self navigation; callback completion requires user confirmation');
   }
 }
 console.log('PASS maximize/restore, fullscreen/exit, minimize/restore, four window controls');
} finally {await browser.disconnect();}
