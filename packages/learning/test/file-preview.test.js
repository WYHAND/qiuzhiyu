import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectProjectFile } from '../src/file-preview.js';

test('image files return a read-only image descriptor without altering bytes',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'qzy-image-'));
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=','base64');
  try{
    await fs.writeFile(path.join(root,'hero.png'),png);
    const value=await inspectProjectFile(root,'hero.png');assert.equal(value.kind,'image');assert.equal(value.mime,'image/png');assert.equal(value.url,'data:image/png;base64,'+png.toString('base64'));
    assert.deepEqual(await fs.readFile(path.join(root,'hero.png')),png);
    await fs.writeFile(path.join(root,'logo.svg'),'<svg xmlns="http://www.w3.org/2000/svg"><path/></svg>');assert.equal((await inspectProjectFile(root,'logo.svg')).kind,'image');
    await fs.writeFile(path.join(root,'fake.png'),'<script>alert(1)</script>');assert.equal((await inspectProjectFile(root,'fake.png')).kind,'binary');
    await assert.rejects(inspectProjectFile(root,'../outside.png'));
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('binary files and bad encodings are blocked while real source and BOM text remain editable',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'qzy-types-'));
  try{
    for(const [name,bytes,kind]of [['main.js',Buffer.from('console.log("学习");'),'text'],['utf16.txt',Buffer.concat([Buffer.from([255,254]),Buffer.from('中文','utf16le')]),'text'],['data.bin',Buffer.from([0,1,2,255]),'binary'],['bad.txt',Buffer.from([0xff,0x80]),'binary'],['test.pdf',Buffer.from('%PDF-1.7'),'binary'],['empty.txt',Buffer.alloc(0),'text']]){
      await fs.writeFile(path.join(root,name),bytes);assert.equal((await inspectProjectFile(root,name)).kind,kind,name);
    }
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
