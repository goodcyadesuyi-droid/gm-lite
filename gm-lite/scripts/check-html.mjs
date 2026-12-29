import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const html=readFileSync(join(root,'index.html'),'utf8');
if(!/<main\\b/.test(html)||!/<nav\\b/.test(html))throw new Error('App shell is missing its main view or navigation.');
const scripts=[...html.matchAll(/<script(?:\\s+type=["']module["'])?>([\\s\\S]*?)<\\/script>/gi)].map((m,i)=>({name:'inline-'+i+'.mjs',content:m[1]}));
const external=[...html.matchAll(/<script\\s+type=["']module["']\\s+src=["']([^"']+)["']/gi)].map(m=>m[1]);
for(const src of external){if(src.startsWith('http:')||src.startsWith('https:'))continue;scripts.push({name:src,content:readFileSync(join(root,src.replace(/^\\.\\//,'')),'utf8')});}
if(!scripts.length)throw new Error('No JavaScript found to validate.');
for(const script of scripts){const file=join(root,script.name);const result=spawnSync(process.execPath,['--check',file],{input:script.content,encoding:'utf8'});if(result.status!==0)throw new Error(result.stderr||('Syntax check failed: '+script.name));}
console.log('G.M LITE HTML shell and '+scripts.length+' JavaScript file(s) checked.');
