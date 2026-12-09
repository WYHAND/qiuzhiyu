import fs from 'node:fs/promises';
import { insideProject } from './project-utils.js';

const imageExtensions=/\.(?:png|jpe?g|gif|webp|bmp|ico|avif|svg)$/i;
const binaryExtensions=/\.(?:pdf|zip|7z|rar|gz|exe|dll|pdb|woff2?|ttf|otf|eot|mp[34]|wav|ogg|webm|mov|avi|docx?|xlsx?|pptx?|sqlite|db|glb|fbx|blend|class|wasm)$/i;
export function imageMime(bytes, filename='') {
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
  if(/^GIF8[79]a/.test(bytes.subarray(0,6).toString('ascii')))return 'image/gif';
  if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';
  if(bytes.subarray(0,2).toString()==='BM')return 'image/bmp';
  if(bytes.subarray(0,4).equals(Buffer.from([0,0,1,0])))return 'image/x-icon';
  if(bytes.subarray(4,8).toString()==='ftyp'&&/avif|avis/.test(bytes.subarray(8,32).toString()))return 'image/avif';
  if(/\.svg$/i.test(filename)&&/<svg(?:\s|>)/i.test(bytes.toString('utf8')))return 'image/svg+xml';
  return null;
}
export async function inspectProjectFile(root,relative){
  const file=await insideProject(root,relative,{existing:true}),stat=await fs.stat(file);
  if(!stat.isFile())throw new Error('请选择一个文件。');
  const result={filename:relative,size:stat.size};
  if(stat.size>20_000_000)return {...result,kind:'binary',message:'文件较大，暂不在编辑区打开；原文件保持不变。'};
  const data=await fs.readFile(file),mime=imageMime(data,relative);
  if(mime)return {...result,kind:'image',mime,url:'data:'+mime+';base64,'+data.toString('base64')};
  if(imageExtensions.test(relative))return {...result,kind:'binary',message:'图片格式无法识别或文件已损坏，未按代码打开。'};
  if(binaryExtensions.test(relative))return {...result,kind:'binary',message:'这是资源或二进制文件，不能作为代码编辑或运行。'};
  if(stat.size>2_000_000)return {...result,kind:'binary',message:'文本超过当前编辑区大小限制，未载入编辑器。'};
  let decoded;
  try{
    const encoding=data[0]===255&&data[1]===254?'utf-16le':data[0]===254&&data[1]===255?'utf-16be':'utf-8';
    decoded=new TextDecoder(encoding,{fatal:true}).decode(data);
  }catch{return {...result,kind:'binary',message:'这是二进制文件或暂不支持的文本编码，未按代码打开。'};}
  if(/[\x00-\x08\x0b\x0e-\x1f]/.test(decoded))return {...result,kind:'binary',message:'这是二进制文件，不能作为代码编辑或运行。'};
  return {...result,kind:'text'};
}
