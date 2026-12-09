import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanMentorPaste, pasteWithoutMentorNotes } from '../src/mentor-paste.js';
import { focusInstructions } from '../src/mentor-focus.js';

const marker = { file:'', code:'printf("hello");' };
const footer = '```qzy-focus\n'+JSON.stringify(marker)+'\n```';

test('copies code and trailing metadata as clean source while retaining the marker', () => {
  const code = '#include <stdio.h>\n// 正常注释必须保留\nint main(){printf("hello");}\n\n';
  const result = cleanMentorPaste(code+footer);
  assert.equal(result.code,code);assert.equal(result.removed,1);assert.equal(result.markers[0].code,marker.code);
  assert(!result.code.includes('qzy-focus'));
  assert.equal(cleanMentorPaste((code+footer).replaceAll('\n','\r\n')).code,code.replaceAll('\n','\r\n'));
});

test('normal comments, literal protocol examples and nested Markdown remain unchanged', () => {
  for(const code of [
    '// 备注：这里记录次数\nint count = 0;',
    '/*\n'+footer+'\n*/\nint main(){return 0;}',
    'example = """\n'+footer+'\n"""\nprint(example)',
    'const char *s = R"note(\n'+footer+'\n)note";',
    '````markdown\n'+footer+'\n````',
    '{"file":"main.c","code":"hello"}',
    'print("qzy-focus")'
  ]) assert.equal(cleanMentorPaste(code).code,code,code);
});

test('multiple and malformed reserved footers are removed without inventing a highlight', () => {
  const result=cleanMentorPaste('print(1)\n'+footer+'\n```qzy-focus\n{invalid}\n```\n');
  assert.equal(result.removed,2);assert.equal(result.invalid,1);assert.equal(result.markers.length,1);
  assert(result.code.startsWith('print(1)'));
  const incomplete=cleanMentorPaste('print(1)\n```qzy-focus\n{"code":');
  assert.equal(incomplete.code,'print(1)\n');assert.equal(incomplete.invalid,1);
  assert.equal(cleanMentorPaste('~~~qzy-focus\n'+JSON.stringify(marker)+'\n~~~').removed,1);
});

test('editor paste replaces the selected range as one undoable edit; metadata alone never erases selection', () => {
  let edits=[],undo=0,prevented=0,notes;
  const control={getSelection:()=>({startLineNumber:1,endLineNumber:1,startColumn:1,endColumn:4}),pushUndoStop:()=>undo++,executeEdits:(_source,values)=>edits.push(...values)};
  const event=text=>({clipboardData:{getData:()=>text},preventDefault:()=>prevented++,stopImmediatePropagation(){}});
  assert.equal(pasteWithoutMentorNotes(event('int n=1;\n'+footer),control,value=>notes=value),true);
  assert.equal(edits.length,1);assert.equal(edits[0].text,'int n=1;\n');assert.equal(undo,2);assert.equal(prevented,1);assert.equal(notes.markers.length,1);
  edits=[];pasteWithoutMentorNotes(event(footer),control,()=>{});assert.equal(edits.length,0);
  assert.equal(pasteWithoutMentorNotes(event('// 普通备注\nint n=1;'),control,()=>{}),false);
});

test('prompt explicitly puts metadata after all teaching at the end, outside source comments', () => {
  const text=focusInstructions();assert(text.includes('整条回答最末尾'));assert(text.includes('空两行'));assert(text.includes('源码注释或字符串'));
});
