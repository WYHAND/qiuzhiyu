// Real Monaco in an isolated headless Edge, no user profile or AI connection.
import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const base=path.resolve('artifacts/editor-visual-policy');await fs.mkdir(base,{recursive:true});
await build({stdin:{contents:`import * as monaco from '@theia/monaco-editor-core/esm/vs/editor/editor.main.js';import {configureLearningEditor} from './packages/learning/src/learning-editor-options.js';window.review={monaco,configureLearningEditor};`,resolveDir:process.cwd()},bundle:true,format:'iife',outfile:path.join(base,'editor.js'),loader:{'.ttf':'file'},logLevel:'silent'});
await fs.writeFile(path.join(base,'index.html'),'<meta charset="utf-8"><link rel="stylesheet" href="editor.css"><style>body{margin:0;background:#fff}#editor{height:420px;width:800px}.qzy-mentor-focus-line{background:#eaf1fc}.qzy-mentor-focus-gutter{border-left:3px solid #587fb6}</style><div id="editor"></div><script src="editor.js"></script>');
const server=http.createServer(async(req,res)=>{try{const name=path.basename(new URL(req.url,'http://localhost').pathname)||'index.html';const body=await fs.readFile(path.join(base,name));res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.html')?'text/html':'application/octet-stream');res.end(body);}catch{res.writeHead(404).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await puppeteer.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-gpu'],defaultViewport:{width:820,height:460}});
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');
 await page.waitForFunction(()=>!!window.review);
 const first=await page.evaluate(async()=>{
  const {monaco,configureLearningEditor}=window.review;
  const source='print("你好，Python")\nprint(2026)\nprint("\u200b а")';
  const editor=window.e=monaco.editor.create(document.getElementById('editor'),{value:source,theme:'vs',unicodeHighlight:{ambiguousCharacters:true,nonBasicASCII:true,invisibleCharacters:true}});
  const policy=window.policy=configureLearningEditor(editor);
  editor.deltaDecorations([],[{range:new monaco.Range(1,1,1,20),options:{isWholeLine:true,className:'qzy-mentor-focus-line',linesDecorationsClassName:'qzy-mentor-focus-gutter'}}]);
  monaco.editor.setModelMarkers(editor.getModel(),'test',[{severity:monaco.MarkerSeverity.Error,message:'真实语法错误示例',startLineNumber:2,startColumn:1,endLineNumber:2,endColumn:6}]);
  editor.setSelection(new monaco.Range(2,1,2,6));editor.focus();
  // Simulate a later workspace/language configuration trying to restore boxes.
  editor.updateOptions({unicodeHighlight:{ambiguousCharacters:true,nonBasicASCII:true,invisibleCharacters:true},selectionHighlight:true,occurrencesHighlight:'singleFile',matchBrackets:'always',renderLineHighlight:'all'});
  const option=monaco.editor.EditorOption;
  return {unchanged:editor.getValue()===source,unicode:editor.getOption(option.unicodeHighlighting),brackets:editor.getOption(option.matchBrackets),occurrences:editor.getOption(option.occurrencesHighlight),selection:editor.getSelection().toString(),diagnostics:editor.getOption(option.renderValidationDecorations),line:editor.getOption(option.renderLineHighlight)};
 });
 assert(first.unchanged);assert.equal(first.unicode.ambiguousCharacters,false);assert.equal(first.unicode.nonBasicASCII,false);assert.equal(first.unicode.invisibleCharacters,false);assert.equal(first.brackets,'never');assert.equal(first.occurrences,'off');assert.equal(first.line,'none');assert.equal(first.diagnostics,'on');
 await page.waitForFunction(()=>document.querySelector('.squiggly-error')&&document.querySelector('.qzy-mentor-focus-line'));
 await new Promise(resolve=>setTimeout(resolve,500));
 assert.equal(await page.$$eval('.unicode-highlight',nodes=>nodes.length),0);
 assert(await page.$('.selected-text'),'Normal text selection must remain visible');
 await page.evaluate(()=>window.e.setPosition({lineNumber:1,column:8}));
 await page.screenshot({path:path.join(base,'编辑器显示检查.png')});
 const result={passed:true,realMonaco:true,noUnicodeBoxes:true,configurationChangesCannotRestoreBoxes:true,sourceUnchanged:true,diagnosticsRetained:true,teacherHighlightRetained:true,textSelectionRetained:true};
 await fs.writeFile(path.join(base,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
