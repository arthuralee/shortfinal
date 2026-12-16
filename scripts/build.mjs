import fs from 'node:fs/promises';
const assets={};
const binary={'.webm':'audio/webm','.glb':'model/gltf-binary','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg'};
async function indexAssets(dir,prefix=''){
 for(const entry of await fs.readdir(dir,{withFileTypes:true})){
  const {name}=entry,key=prefix+'/'+name,src=dir+'/'+name;
  if(entry.isDirectory()){await indexAssets(src,key);continue;}
  const ext=name.slice(name.lastIndexOf('.'));
  if(binary[ext]){assets[key]=[binary[ext],(await fs.readFile(src)).toString('base64'),1];continue;}
  const types={'.html':'text/html','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.txt':'text/plain'};
  if(types[ext])assets[key]=[types[ext]+'; charset=utf-8',await fs.readFile(src,'utf8')];
 }
}
await indexAssets('public-assets');
assets['/']=assets['/index.html'];
const performance=(await fs.readFile('public-assets/radio-performance.mjs','utf8')).replace(/^export /gm,'');
const roster=(await fs.readFile('public-assets/sfo-roster.mjs','utf8')).replace(/^export /gm,'');
const catalog=(await fs.readFile('public-assets/pilot-radio.mjs','utf8')).replace(/^import .*;\n/gm,'').replace(/^export /gm,'');
const controller=(await fs.readFile('public-assets/controller-radio.mjs','utf8')).replace(/^import .*;\n/gm,'').replace(/^export /gm,'');
const grammar=(await fs.readFile('public-assets/phraseology.mjs','utf8')).replace(/^import .*;\n/gm,'').replace(/^export \{.*\} from .*;\n/gm,'').replace(/^export /gm,'');
const voice=(await fs.readFile('worker/voice.mjs','utf8')).replace(/^import .*;\n/gm,'').replace('export {authorizeCue,wav};','').replace('export async function voiceAPI','async function voiceAPI');
const worker=performance+'\n'+roster+'\n'+catalog+'\n'+controller+'\nconst OPS="AIRPORT 4";\n'+grammar+'\n'+voice+'\nconst assets = '+JSON.stringify(assets)+';\n'+
`export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 if(path.startsWith('/api/radio/'))return voiceAPI(request,env);
 const a=Object.hasOwn(assets,path)?assets[path]:null;
 if(!a)return new Response('Not found',{status:404});
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
 return new Response(request.method==='HEAD'?null:a[2]?Uint8Array.from(atob(a[1]),c=>c.charCodeAt(0)):a[1],{headers:{'Content-Type':a[0],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}});
}};\n`;
await fs.rm('dist',{recursive:true,force:true});
await fs.mkdir('dist/server',{recursive:true});
try {
 const manifest=await fs.readFile('.openai/hosting.json');
 await fs.mkdir('dist/.openai',{recursive:true});
 await fs.writeFile('dist/.openai/hosting.json',manifest);
} catch(e) {
 if(e.code!=='ENOENT')throw e; // Public/local copies do not include private hosting metadata.
}
await fs.writeFile('dist/server/index.js',worker);
