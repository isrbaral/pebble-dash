import {readFileSync, writeFileSync, copyFileSync} from 'node:fs';
const read = name => readFileSync(name,'utf8');
const parser = read('parser.js')+'\n'+read('reddit.js').replace(/^import .*$/m,'');
writeFileSync('admin.html',read('admin.template.html').replace('/*PARSER*/',()=>parser));
copyFileSync('script.js','script.js.txt');
