import {bankAssets} from '../game/sfo-bank.ts';
import type {Aircraft, Point, Shift} from '../game/types.ts';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {SFO_RUNWAYS,sfoTaxiPaths} from '../game/sfo.ts';
import {buildSfoWorld} from './sfo-world-3d.ts';
const files={SINGAPORE:'singapore-a350',JETBLUE:'jetblue-a320',AMERICAN:'american-a320',DELTA:'delta-a320'};
const templates=new Map<string, Promise<T.Group | null>>();
const maxLiveryAnisotropy=12;
const gltf=new GLTFLoader();
const model=(p)=>p.flight?bankAssets[p.flight]?.model:p.id.startsWith('UNITED ')?(p.airframe==='widebody'?'united-b787':'united-b737'):files[p.id.split(' ')[0]];
function loadAircraft(p: Pick<Aircraft, 'id' | 'airframe' | 'flight'>){
 return loadModel(model(p));
}
export async function prepareBank(models:string[]){
 const loaded=await Promise.all(models.map(loadModel));
 return loaded.every(scene=>scene&&!new T.Box3().setFromObject(scene).isEmpty());
}
function loadModel(name:string){
 if(!name)return Promise.resolve(null);
 if(!templates.has(name))templates.set(name,gltf.loadAsync('./models/'+name+'.glb').then(item=>{
  const s=item.scene;
  s.traverse(o=>{
   if(!(o instanceof T.Mesh))return;
   o.castShadow=true;
   if(o.material){
    for(const m of Array.isArray(o.material)?o.material:[o.material]){
     if(m instanceof T.MeshStandardMaterial){m.roughness=Math.max(.37,m.roughness||.40);m.envMapIntensity=.28;if(m.map)m.map.anisotropy=maxLiveryAnisotropy;}
    }
   }
  });
  return s;
 }).catch(()=>null));
 return templates.get(name);
}
function renderer(canvas: HTMLCanvasElement){
 const r=new T.WebGLRenderer({canvas,alpha:false,antialias:true,powerPreference:'high-performance'});
 r.outputColorSpace=T.SRGBColorSpace;r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.11;
 return r;
}
function lighting(s,site){
 const hemi=new T.HemisphereLight(site?0xc5dbfa:0xe7f2ff,site?0x55504a:0x697783,site?1.62:2.3);
 s.add(hemi);
 const sun=new T.DirectionalLight(site?0xffd6a8:0xffebd5,site?2.58:2.8);
 sun.position.set(site?-600:40,site?335:60,site?550:-75);
 s.add(sun);
 const bounce=new T.DirectionalLight(0xb5daff,site?.46:1.3);bounce.position.set(85,25,60);s.add(bounce);
}
function resize(r: T.WebGLRenderer, el: HTMLCanvasElement, pixelBudget: number): Point | null{
 const w=el.clientWidth,h=el.clientHeight;
 if(!w||!h)return null;
 const a=r.getSize(new T.Vector2());
 // Never downsample a normal desktop canvas below CSS resolution. Retina is
 // capped by pixel area to leave room for antialiasing and the rest of the desk.
 const dpr=Math.max(1,Math.min(devicePixelRatio||1,2,Math.sqrt(pixelBudget/(w*h))));
 if(r.getPixelRatio()!==dpr)r.setPixelRatio(dpr);
 if(a.x!==w||a.y!==h)r.setSize(w,h,false);
 return [w,h];
}
function texture(draw,size=256){
 const c=document.createElement('canvas');c.width=c.height=size;draw(c.getContext('2d'),size);
 const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;return t;
}
const softShadow=()=>texture((g,n)=>{
 const r=g.createRadialGradient(n/2,n/2,n*.05,n/2,n/2,n*.5);
 r.addColorStop(0,'rgba(5,12,16,.57)');r.addColorStop(.55,'rgba(6,13,25,.37)');r.addColorStop(1,'rgba(6,13,25,0)');
 g.fillStyle=r;g.fillRect(0,0,n,n);
});
const lampTexture=()=>texture((g,n)=>{
 const r=g.createRadialGradient(n/2,n/2,0,n/2,n/2,n*.5);
 r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.17,'rgba(255,255,255,.7)');
 r.addColorStop(.38,'rgba(255,255,255,.19)');r.addColorStop(1,'rgba(255,255,255,0)');
 g.fillStyle=r;g.fillRect(0,0,n,n);
},64);
const point=(c: T.ColorRepresentation,t: T.Texture)=>new T.Sprite(new T.SpriteMaterial({color:c,map:t,transparent:true,depthWrite:false,blending:T.AdditiveBlending}));
const unavailable=()=>({ready:false as const});
export function createSfo3D(canvas: HTMLCanvasElement){
 let r;
 try{r=renderer(canvas);}catch{return unavailable();}
 let lost=false;
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
 canvas.addEventListener('webglcontextrestored',()=>{lost=false;});
 const s=new T.Scene(),c=new T.PerspectiveCamera(42,1,3,46000),objects=new Map();
 let mapsReady=false;buildSfoWorld(s,r,{runways:SFO_RUNWAYS,paths:sfoTaxiPaths()}).then(ok=>{mapsReady=ok;});lighting(s,true);
 const shadows=softShadow(),lights=lampTexture();
 // Static apron detail uses the same correctly scaled art, but is not interactive traffic.
 for(const [id,x,z,heading] of [['JETBLUE EXHIBIT',-956,-194,2.24],['UNITED EXHIBIT',-577,168,-2.54],
                                ['SINGAPORE EXHIBIT',-1570,265,-.62],['UNITED DISPLAY',-1441,-242,.7]] as const){
  loadAircraft({id,airframe:id==='UNITED EXHIBIT'?'widebody':undefined}).then(asset=>{
   if(!asset)return;
   const a=asset.clone(true),floor=new T.Mesh(new T.PlaneGeometry(67,45),new T.MeshBasicMaterial({map:shadows,transparent:true,opacity:.54,depthWrite:false}));
   a.position.set(x,.14,z);a.rotation.y=-heading;s.add(a);
   floor.position.set(x+2,.15,z-2);floor.rotation.set(-Math.PI/2,0,heading);s.add(floor);
  });
 }

 const labelProjector=new T.Vector3();
 const cameraBase={x:-1064.5,z:269.4,y:67};
 function make(p: Aircraft){
  const frame=new T.Group(),moving=new T.Group(),shadow=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:shadows,transparent:true,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;shadow.renderOrder=2;frame.add(moving,shadow);s.add(frame);
  const nav=[point(0xff4635,lights),point(0x50edae,lights),point(0xfff2bc,lights),point(0xff4030,lights)];
  for(const l of nav)moving.add(l);
  const item={frame,moving,shadow,nav,mesh:null,bounds:null};objects.set(p.id,item);
  loadAircraft(p).then(asset=>{
   if(!asset||!objects.has(p.id)||objects.get(p.id)!==item)return;
   item.mesh=asset.clone(true);moving.add(item.mesh);
   item.bounds=new T.Box3().setFromObject(item.mesh);
   const b=item.bounds;
   nav[0].position.set(-3,2,b.min.z+.2);nav[1].position.set(-3,2,b.max.z-.2);nav[2].position.set(b.max.x*.83,2.5,0);nav[3].position.set(1,b.min.y+5.2,0);
   for(const l of nav)l.scale.setScalar(5);
  });
  return item;
 }
 let paneCamera=null;
 return {ready:true as const,paneCamera:()=>paneCamera,tag(p: Aircraft): Point | null{
  const {x,y,z}=labelProjector.set(p.x,p.y+19,p.z).project(c);
  if(x>1||x< -1||y>1||y< -1||z>1||z< -1)return null;
  return [(x+1)*50,(1-y)*50];
 },render(state: Shift,pan: number,zoom: number,track: string | null,tilt=0){
  if(lost||!mapsReady)return false;
  const size=resize(r,canvas,3_200_000);if(!size)return false;
  const [w,h]=size;
  c.position.set(cameraBase.x,cameraBase.y,cameraBase.z);
  const target=track&&state.planes[track];
  if(target)zoom=Math.min(24,zoom*Math.max(1,Math.min(4,c.position.distanceTo(new T.Vector3(target.x,target.y,target.z))/700)));
  const basis=target?w:(w<580?Math.max(w,h*1.25):w),focal=basis*.49*zoom;
  const offsetX=target?-w*.13:0,offsetY=target?h*.065:(w<580?h*.125:h*.12);
  c.fov=2*Math.atan(h/(2*focal))*180/Math.PI;c.aspect=w/h;
  c.setViewOffset(w,h,offsetX,offsetY,w,h);
  const heading=target?Math.atan2(target.x-cameraBase.x,cameraBase.z-target.z):pan;
  const pitch=target?Math.atan2(target.y+4-cameraBase.y,Math.hypot(target.x-cameraBase.x,target.z-cameraBase.z)):tilt;
  paneCamera={w,h,heading,tilt:pitch,focal,cx:w/2-offsetX,cy:h/2-offsetY};
  if(target)c.lookAt(target.x,target.y+4,target.z);
  else c.lookAt(cameraBase.x+Math.sin(pan)*1000,cameraBase.y+Math.tan(tilt)*1000,cameraBase.z-Math.cos(pan)*1000);
  for(const [id,o] of objects)if(!state.planes[id]){s.remove(o.frame);o.shadow.geometry.dispose();o.shadow.material.dispose();for(const l of o.nav)l.material.dispose();objects.delete(id);}
  for(const p of Object.values(state.planes)){
   const o=objects.get(p.id)||make(p);
   o.frame.visible=!!o.mesh&&!['parked','resequence'].includes(p.phase)&&!(p.phase==='departed'&&p.y<1);
   if(!o.frame.visible)continue;
   o.frame.position.set(p.x,p.y,p.z);o.moving.rotation.y=-p.heading;
   if(p.phase==='final')o.moving.rotation.z=.018;
   else if(['rolling','airborne','departed'].includes(p.phase)&&p.y>1)o.moving.rotation.z=.079;
   else o.moving.rotation.z=0;
   const b=o.bounds;
   const gear=o.mesh.getObjectByName('landing-gear');
   if(gear)gear.visible=p.y<18||p.phase==='final'&&p.y<205;
   o.shadow.visible=p.y<150;o.shadow.position.set(p.y*.4+.7,-p.y+.17,-p.y*.22);
   o.shadow.rotation.z=p.heading;o.shadow.scale.set(b.max.x-b.min.x+9,b.max.z-b.min.z+5,1);
   o.shadow.material.opacity=Math.max(0,1-p.y/155)*.64;
   o.nav[3].visible=state.t%1.27<.14;o.nav[2].visible=['final','rolling'].includes(p.phase);
   o.nav[2].scale.setScalar(p.phase==='final'?10:6);
  }
  r.render(s,c);return true;
 }};
}
export function createAircraftInspector(canvas: HTMLCanvasElement){
 let r;
 try{r=renderer(canvas);}catch{return unavailable();}
 let lost=false;
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
 canvas.addEventListener('webglcontextrestored',()=>{lost=false;});
 const s=new T.Scene(),c=new T.PerspectiveCamera(34,1,.2,650);
 // Neutral ramp daylight, not the dark tower's display tint. Keep apron
 // detail broad and calm so the aircraft, not a technical grid, is the subject.
 s.background=new T.Color(0xb6cadb);s.fog=new T.FogExp2(0xb6cadb,.0047);
 s.add(new T.HemisphereLight(0xe5f2ff,0xb2a69b,1.78));
 const keyLight=new T.DirectionalLight(0xfff0d9,2.72);keyLight.position.set(46,63,38);s.add(keyLight);
 const rimLight=new T.DirectionalLight(0xc6e3fb,1.24);rimLight.position.set(-22,34,-75);s.add(rimLight);
 new T.TextureLoader().load('./terrain/hangar-light.webp',env=>{
  env.mapping=T.EquirectangularReflectionMapping;env.colorSpace=T.SRGBColorSpace;
  s.environment=env;s.environmentIntensity=.20;draw();
 },undefined,()=>{});
 const pavement=texture((g,n)=>{
  g.fillStyle='#9c9b92';g.fillRect(0,0,n,n);
  let seed=5123;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let k=0;k<5600;k++){
   const q=random(),a=.012+random()*.035;
   g.fillStyle=q<.52?'rgba(37,41,43,'+a+')':'rgba(238,230,207,'+a+')';
   g.fillRect(random()*n,random()*n,1+random()*2.5,1+random()*2);
  }
  g.fillStyle='#777972';g.fillRect(0,0,n,1);g.fillRect(0,0,1,n);
  g.fillStyle='#a8a69c';g.fillRect(0,1,n,1);g.fillRect(1,0,1,n);
 },256);
 pavement.wrapS=pavement.wrapT=T.RepeatWrapping;pavement.repeat.set(39,39);pavement.anisotropy=8;
 const floor=new T.Mesh(new T.PlaneGeometry(660,660),new T.MeshStandardMaterial({color:0xf1ede6,map:pavement,roughness:.94}));
 floor.rotation.x=-Math.PI/2;floor.position.y=-.025;s.add(floor);
 const paintLine=(x,z,w,l,color)=>{
  const m=new T.Mesh(new T.PlaneGeometry(w,l),new T.MeshBasicMaterial({color}));
  m.rotation.x=-Math.PI/2;m.position.set(x,.011,z);s.add(m);
 };
 // Offset ramp guidance and service lanes; no stripes under the fuselage.
 paintLine(-16,-35,114,.20,0xc4ac64);paintLine(-16,-35.65,114,.14,0x5f6059);
 for(let x=-85;x<=84;x+=14)paintLine(x,44,7,.18,0xbcbdb4);
 const shadow=new T.Mesh(new T.PlaneGeometry(70,47),new T.MeshBasicMaterial({map:softShadow(),transparent:true,depthWrite:false,opacity:.74}));
 shadow.rotation.x=-Math.PI/2;shadow.position.set(-4,.045,-3);s.add(shadow);
 let current: T.Group | null=null, key: string | null=null, theta=.9, elevation=.24;
 const draw=()=>{
  if(!current||lost)return false;
  const size=resize(r,canvas,1_200_000);if(!size)return false;
  c.aspect=size[0]/size[1];c.updateProjectionMatrix();
  const b=current.userData.bounds,max=Math.max(b.max.x-b.min.x,b.max.z-b.min.z);
  const dist=max*(size[0]<390?1.13:.87)/(Math.min(1.25,c.aspect)*Math.tan(c.fov/2*Math.PI/180)*2);
  c.position.set(Math.cos(theta)*dist*Math.cos(elevation),4+Math.sin(elevation)*dist,Math.sin(theta)*dist*Math.cos(elevation));c.lookAt(0,3.7,0);
  shadow.scale.set((b.max.x-b.min.x)/60,(b.max.z-b.min.z)/38,1);
  r.render(s,c);return true;
 };
 return {ready:true as const,async show(p: Aircraft,angle=.93){
  theta=angle;
  if(key===p.id&&current)return draw();
  key=p.id;if(current){s.remove(current);current=null;}
  const template=await loadAircraft(p);
  if(!template||key!==p.id)return false;
  current=template.clone(true);current.userData.bounds=new T.Box3().setFromObject(current);s.add(current);return draw();
 },orbit(angle: number,tilt?: number){theta=angle;elevation=tilt??elevation;return draw();},draw};
}
