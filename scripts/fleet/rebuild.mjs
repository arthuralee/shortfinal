import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {equipment,liveries} from '../../src/aircraft/catalog.ts';
import {buildFleet} from './src/build.mjs';

const root=resolve(import.meta.dirname,'../..');
const write=process.argv.includes('--write');
const dir=write?resolve(root,'public/models'):mkdtempSync(resolve(root,'node_modules/.fleet-'));
const manifest=resolve(import.meta.dirname,'sha256.json');
const hashes={};
const hash=data=>createHash('sha256').update(data).digest('hex');
for(const kind of ['equipment','liveries'])mkdirSync(resolve(dir,kind),{recursive:true});
await buildFleet({equipment,liveries},(file,bytes)=>{
 writeFileSync(resolve(dir,file),bytes);
 hashes[file]=hash(bytes);
 if(!write)assert.equal(hash(readFileSync(resolve(root,'public/models',file))),hashes[file],file);
});
if(write)writeFileSync(manifest,JSON.stringify(hashes,null,2)+'\n');
else assert.deepEqual(hashes,JSON.parse(readFileSync(manifest)));
console.log(Object.keys(hashes).length,'fleet resources',write?'written':'verified');
