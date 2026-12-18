// Offline click exercise. Apply the simulator overlay only to a disposable
// browser-test copy. Never start the app's API server or write to src/public.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync,mkdtempSync,readFileSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {build,preview} from 'vite';
import {chromium} from 'playwright';

const dir=import.meta.dirname,repo=resolve(dir,'../..');
const check=process.argv.includes('--check');
const work=mkdtempSync(resolve(dir,'.sfo-click-'));
const copy=(from,to)=>cpSync(from,resolve(work,to),{recursive:true});
for(const f of ['src','public','index.html','tsconfig.json'])copy(resolve(repo,f),f);
const manifest='sfo-bank-assets.candidate.json';
const hashes=JSON.parse(readFileSync(resolve(dir,'sha256.json')));
assert.equal(Object.keys(hashes).length,37);
for(const [path,digest] of Object.entries(hashes)){
 assert(path===manifest||/^public\/models\/sfo-[a-z0-9-]+\.glb$/.test(path));
 const file=resolve(dir,path);
 assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),digest,path);
 copy(file,path===manifest?'src/game/data/sfo-bank-assets.json':path);
}
copy(resolve(dir,'__tests__/sfo-bank.ts'),'src/game/sfo-bank.ts');
copy(resolve(dir,'__tests__/sfo-bank.test.ts'),'src/game/__tests__/sfo-bank.test.ts');
execFileSync('git',['apply','--no-index','--directory='+relative(repo,work).replaceAll('\\','/'),resolve(dir,'click-only.diff')],{cwd:repo});
if(check){
 execFileSync(process.execPath,[resolve(repo,'node_modules/typescript/bin/tsc'),'--noEmit'],{cwd:work,stdio:'inherit'});
 execFileSync(process.execPath,['--test','src/game/__tests__/sfo-bank.test.ts'],{cwd:work,stdio:'inherit'});
}
// In test mode only, advance the existing physics between pointer actions.
const options={root:work,configFile:false,envFile:false,appType:'mpa',logLevel:'error'};
await build({...options,plugins:check?[{name:'exercise-clock',enforce:'pre',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
  window.advanceTo = seconds => {
    while(s.t < seconds && !s.finished) sfoStep(s,Math.min(.05,seconds-s.t));
    update();
  };`;
}}]:[]});
const server=await preview({...options,preview:{host:'127.0.0.1',port:check?0:4317,
 headers:{'Content-Security-Policy':"connect-src 'self' blob: data:"}},
 plugins:[{name:'offline',configurePreviewServer(s){
  s.middlewares.use('/api/',(req,res)=>{
   res.setHeader('Content-Type','application/json');
   if(req.url!=='/radio/status')res.statusCode=404;
   res.end('{"enabled":false}');
  });
 }}]});
const url='http://127.0.0.1:'+server.httpServer.address().port+'/';
if(!check)console.log('Private click review at '+url+' — choose SFO · September 30, 2026');
else{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1120,height:720}});
  page.setDefaultTimeout(60000);
  const models=new Set(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.ok()&&r.url().includes('/models/sfo-'))models.add(r.url());});
  await page.goto(url);
  await page.click('[data-mission=sfoHistorical]');
  assert.equal(models.size,36);
  await page.click('#start');
  await page.waitForSelector('#cab3d.ready');
  const step=t=>page.evaluate(t=>window.advanceTo(t),t);
  const select=id=>page.locator('.strip:enabled').filter({hasText:id}).click();
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await step(16);await select('UAL1243');await click('Inspect 3D');
  await page.waitForSelector('#inspect-webgl.ready');await page.click('#inspect-close');
  await click('Clear to land');
  for(const [id,t] of [['SAS936',225],['UAL751J',480]]){
   await step(t);await select(id);await click('Hold short');await click('Line up & wait');
   await step(t+30);await click('Clear for takeoff');await step(t+65);await click('Contact departure');
   assert.equal(await page.locator('.strip').filter({hasText:id}).count(),0);
  }
  await step(3600);await select('FFT4157');await click('Clear to land');
  await step(3820);await click('Contact ground');await step(3960);
  await page.waitForSelector('#debrief[open]');assert.deepEqual(errors,[]);
  console.log('PASS 36 real GLBs, inspector, 01R and 01L, opening and final arrivals');
 }finally{await browser.close();await server.close();}
}
