// Offline conversion only. This file never writes the game's active manifest.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
const dest='review/staging/',src='public/models/fleet/'
const {coverage}=JSON.parse(readFileSync(src+'manifest.json'))
const mappings={},hashes={}
mkdirSync(dest+'public/models',{recursive:true})
function save(path,b){
 writeFileSync(dest+path,b)
 hashes[path]=createHash('sha256').update(b).digest('hex')
}
function chunk(data,type){
 const c=Buffer.alloc(8+Math.ceil(data.length/4)*4,type==='JSON'?32:0)
 c.writeUInt32LE(c.length-8,0);c.write(type,4,'ascii');data.copy(c,8)
 return c
}
for(const {flight,type,paint,model} of coverage){
 const name=('sfo-'+paint+(model===type?'':'-'+model.split('_')[1])).toLowerCase()
 mappings[flight]={type,paint:paint.startsWith('SKW-')?'UnitedExpress':paint.split('-')[0],model:name,...(['B737','B738','B739'].includes(type)?{variant:'scimitar'}:model===type?{}:{variant:model.split('_')[1]})}
 const out='public/models/'+name+'.glb'
 if(hashes[out])continue
 const file=readFileSync(src+model+'.glb'),end=20+file.readUInt32LE(12)
 const g=JSON.parse(file.subarray(20,end))
 const jpg=await sharp(src+paint+'.webp').jpeg({quality:96,chromaSubsampling:'4:4:4'}).toBuffer()
 const bin=file.subarray(end+8)
 g.images=[{bufferView:g.bufferViews.length,mimeType:'image/jpeg'}]
 g.bufferViews.push({buffer:0,byteOffset:bin.length,byteLength:jpg.length})
 g.buffers[0].byteLength=bin.length+jpg.length
 g.textures=[{source:0}]
 for(const m of g.materials)m.pbrMetallicRoughness.baseColorTexture={index:0}
 const glb=Buffer.concat([file.subarray(0,12),chunk(Buffer.from(JSON.stringify(g)),'JSON'),chunk(Buffer.concat([bin,jpg]),'BIN\0')])
 glb.writeUInt32LE(glb.length,8)
 save(out,glb)
}
save('sfo-bank-assets.candidate.json',JSON.stringify(mappings,null,2))
save('sha256.json',JSON.stringify(hashes,null,2))
