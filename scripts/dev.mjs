import {localPreviewHosts,previewHeaders,previewURL} from './preview-headers.mjs';
import {attachPreviewRealtime,connectRealtime} from './preview-realtime.mjs';
import {readFile} from 'node:fs/promises';
import http from 'node:http';
import {once} from 'node:events';
import {Readable} from 'node:stream';
if (!process.argv.includes('--prebuilt')) await import('./build.mjs');
const {default:worker}=await import('../dist/server/index.js');
const argv=process.argv.slice(2);const pin=argv.indexOf('--port'), hin=argv.indexOf('--host');
const port=Number(pin>=0?argv[pin+1]:process.env.PORT||4173);
const host=hin>=0?argv[hin+1]:'127.0.0.1';
const env = {
 OPENAI_API_KEY: process.env.OPENAI_API_KEY,
 RADIO_PLAYER_DAILY_LIMIT: process.env.RADIO_PLAYER_DAILY_LIMIT,
 RADIO_GLOBAL_DAILY_LIMIT: process.env.RADIO_GLOBAL_DAILY_LIMIT,
 RADIO_PLAYER_CONCURRENCY: process.env.RADIO_PLAYER_CONCURRENCY,
 RADIO_LIVE_TRANSCRIPTION: process.env.RADIO_LIVE_TRANSCRIPTION,
 RADIO_REALTIME_VOICE: process.env.RADIO_REALTIME_VOICE,
 RADIO_STREAM_PLAYBACK: process.env.RADIO_STREAM_PLAYBACK,
 RADIO_SPECULATIVE: process.env.RADIO_SPECULATIVE,
 RADIO_PRICE_USD: process.env.RADIO_PRICE_USD,
 connectRealtime,
};
if(env.OPENAI_API_KEY&&!localPreviewHosts.has(host))throw new Error('Voice-enabled local development must bind to localhost.');
const server=http.createServer(async(req,res)=>{
 const method=req.method, isPost=method==='POST';
 if(method!=='GET'&&method!=='HEAD'&&!isPost){res.writeHead(405);res.end();return;}
 try{
  const url=previewURL(req,port,env.OPENAI_API_KEY);
  if(!url){res.writeHead(403);res.end();return;}
  if(isPost&&!['/api/radio/transcribe','/api/radio/readback','/api/radio/reply'].includes(url.pathname)){res.writeHead(405);res.end();return;}
  if (!isPost && /^\/models\/(?:equipment\/[a-z0-9_-]+\.glb|(?:liveries|previews)\/[a-z0-9_-]+\.webp)$/.test(url.pathname)) {
   const bytes=await readFile(new URL('../dist/client'+url.pathname,import.meta.url)).catch(()=>null);
   res.writeHead(bytes?200:404,{'Content-Type':url.pathname.endsWith('.webp')?'image/webp':'model/gltf-binary','Cache-Control':'no-cache'});
   res.end(method==='HEAD'?undefined:bytes);
   return;
  }
  const headers=previewHeaders(req.headers);
  const abort = new AbortController();
  res.once('close', () => {
   if (!res.writableFinished) abort.abort();
  });
  const init = {
   method,
   headers,
   signal: abort.signal,
   ...(isPost ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
  };
  const r = await worker.fetch(new Request(url, init), env);
  if (res.destroyed) {
   await r.body?.cancel();
   return;
  }
  res.writeHead(r.status,Object.fromEntries(r.headers));
  if(!r.body||method==='HEAD')res.end();
  else{const out=Readable.fromWeb(r.body);res.once('close',()=>out.destroy());out.on('error',()=>res.destroy());out.pipe(res);}
 }catch{
  if(!res.headersSent)res.writeHead(500);res.end('Preview error');
 }
});
attachPreviewRealtime(server,worker,env,port);
server.listen(port,host);
await once(server,'listening');
console.log('Short Final preview listening at http://'+(host==='::1'?'[::1]':host)+':'+server.address().port);
