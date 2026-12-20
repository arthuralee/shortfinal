import {readFile} from 'node:fs/promises';
import http from 'node:http';
import {once} from 'node:events';
import {Readable} from 'node:stream';
import './build.mjs';
const {default:worker}=await import('../dist/server/index.js');
const argv=process.argv.slice(2);const pin=argv.indexOf('--port'), hin=argv.indexOf('--host');
const port=Number(pin>=0?argv[pin+1]:process.env.PORT||4173);
const host=hin>=0?argv[hin+1]:'127.0.0.1';
const env={OPENAI_API_KEY:process.env.OPENAI_API_KEY};
const local=new Set(['localhost','127.0.0.1','[::1]','::1']);
if(env.OPENAI_API_KEY&&!local.has(host))throw new Error('Voice-enabled local development must bind to localhost.');
const server=http.createServer(async(req,res)=>{
 const method=req.method, isPost=method==='POST';
 if(method!=='GET'&&method!=='HEAD'&&!isPost){res.writeHead(405);res.end();return;}
 try{
  const hostOrigin=new URL('http://'+(req.headers.host||('localhost:'+port)));
  const url=new URL(req.url,hostOrigin);
  if(url.origin!==hostOrigin.origin||(env.OPENAI_API_KEY&&!local.has(url.hostname))){res.writeHead(403);res.end();return;}
  if(isPost&&!['/api/radio/transcribe','/api/radio/readback','/api/radio/reply'].includes(url.pathname)){res.writeHead(405);res.end();return;}
  if (!isPost && /^\/models\/(?:equipment\/[a-z0-9_-]+\.glb|(?:liveries|previews)\/[a-z0-9_-]+\.webp)$/.test(url.pathname)) {
   const bytes=await readFile(new URL('../dist/client'+url.pathname,import.meta.url)).catch(()=>null);
   res.writeHead(bytes?200:404,{'Content-Type':url.pathname.endsWith('.webp')?'image/webp':'model/gltf-binary','Cache-Control':'no-cache'});
   res.end(method==='HEAD'?undefined:bytes);
   return;
  }
  const headers=new Headers();
  for(const name of ['content-type','content-length','origin','sec-fetch-site','accept']){
   if(typeof req.headers[name]==='string')headers.set(name,req.headers[name]);
  }
  headers.set('oai-authenticated-user-id','local-preview');
  const r=await worker.fetch(new Request(url,{method,headers,...(isPost?{body:Readable.toWeb(req),duplex:'half'}:{})}),env);
  res.writeHead(r.status,Object.fromEntries(r.headers));
  if(!r.body||method==='HEAD')res.end();
  else{const out=Readable.fromWeb(r.body);res.once('close',()=>out.destroy());out.on('error',()=>res.destroy());out.pipe(res);}
 }catch{
  if(!res.headersSent)res.writeHead(500);res.end('Preview error');
 }
});
server.listen(port,host);
await once(server,'listening');
console.log('Short Final preview listening at http://'+(host==='::1'?'[::1]':host)+':'+server.address().port);
