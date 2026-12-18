import {mesh} from './mesh.mjs'
import {skin} from './skins.mjs'

// Each equipment entry owns a mesh. Paint recipes target a UV layout,
// independently of the operator or airport using the aircraft.
export async function buildFleet({equipment,liveries},save){
 const layouts=new Map()
 for(const [id,{shape,uv}] of Object.entries(equipment)){
  if(!layouts.has(uv))layouts.set(uv,shape)
  save('equipment/'+id+'.glb',await mesh(shape,false))
 }
 for(const [id,{scheme,uv,recipe}] of Object.entries(liveries)){
  const shape=layouts.get(uv)
  if(!shape)throw new Error('Missing template for '+uv)
  save('liveries/'+id+'.webp',await skin(recipe??scheme,shape))
 }
}
