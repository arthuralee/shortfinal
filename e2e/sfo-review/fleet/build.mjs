import {types} from './types.mjs'
import {mesh} from './mesh.mjs'
import {writeFileSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const root='public/models/fleet/',hashes={}
function save(name,data){
 writeFileSync(root+name,data);hashes[name]=createHash('sha256').update(data).digest('hex')
}
for(const t in types)for(const far of [false,true])save(t+(far?'-far':'')+'.glb',await mesh(t,far))
import sharp from 'sharp'
import {skin} from './skins.mjs'
const {operations,pairs}=JSON.parse(readFileSync('src/game/data/sfo-busy-hour.json'))
for(const {carrier,type} of pairs){
 const name=carrier+'-'+type,full=await skin(carrier,type==='B772'?'B772_GE90':type)
 save(name+'.webp',full)
 save(name+'-far.webp',await sharp(full).resize(512).webp({quality:85}).toBuffer())
}
const coverage=operations.map(({operation,flight,type,carrier})=>({
 operation,flight,type,carrier,marketing:carrier==='SKW'?'UAL':carrier,
 model:type==='B772'?(flight==='UAL507'?'B772_GE90':'B772_PW4000'):type,paint:carrier+'-'+type
}))
save('manifest.json',JSON.stringify({types,hashes,coverage},null,2))
