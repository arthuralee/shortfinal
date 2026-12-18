import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import {types} from './types.mjs'
globalThis.FileReader=class{
 async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
}
const {sin,cos,PI,sqrt}=Math
export async function mesh(type,far){
 const [L,S,H,W,Y,N,B,G,A,E,D,tip,C]=types[type],R=W/2,J=N+B
 const max=tip==='max',ng=/B73/.test(type),crj=type==='CRJ2',jumbo=type==='B748',superj=type==='A388',quad=jumbo||superj
 const dream=/B78/.test(type),ab=type.startsWith('A'),wide=W>5
 const group=new T.Group(),mat=new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.5})
 const n=far?8:40, palette=i=>[(64+i*108)/2048,956/1024]
 let v=[],uv=[],idx=[],copies=[]
 function finish(name){
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(v,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  // Compute the normals on welded geometry before restoring UV splits.
  const original=new Map(copies)
  geo.setIndex(idx.map(i=>original.get(i)??i));geo.computeVertexNormals();geo.setIndex(idx)
  const normals=geo.getAttribute('normal')
  for(let i=0;i<normals.count;i++)if(!normals.getX(i)&&!normals.getY(i)&&!normals.getZ(i))normals.setXYZ(i,0,1,0)
  for(const [to,from] of copies)normals.setXYZ(to,normals.getX(from),normals.getY(from),normals.getZ(from))
  copies=[]
  const m=new T.Mesh(geo,mat);m.name=name;group.add(m)
  v=[];uv=[];idx=[]
 }
 // stations aft of nose, height, transverse offset
 function surface(rows,cols,p,ink,flip=false){
  const start=v.length/3
  for(let i=0;i<=rows;i++)for(let j=0;j<=cols;j++){
   const a=p(i,j/cols),[x,y,z]=a
   v.push(L/2-x,y,z);uv.push(...(typeof ink==='function'?ink(...a):palette(ink)))
   if(i*j){
    const d=start+i*(cols+1)+j,c=d-1,b=d-cols-1,a=b-1
    idx.push(...(flip?[a,c,b,b,c,d]:[a,b,c,b,d,c]))
   }
  }
 }
 const hullUV=(x,y,s)=>[(s>0?2032-x/L*2016:16+x/L*2016)/2048,((s>0?384:128)-(y-Y)/R*(jumbo?73:82))/1024]
 const nose=R*(dream?3.65:type==='A359'?3.12:ab?2.65:ng||max?3.05:3.14)
 const visor=jumbo||ng||max||type==='A359'||type==='A321'
 const noseShape=jumbo?[[0,.01,-.205],[.027,.24,-.18],[.09,.55,-.104],[.16,.694,-.054],[.25,.766,-.046],[.30,.79,-.042],[.36,.829,-.018],[.415,.86,-.008],[.46,.889,0],[.58,.949,0],[.76,.993,0],[1,1,0]]:
 type==='A359'?[[0,.01,-.19],[.022,.25,-.165],[.07,.418,-.125],[.14,.57,-.095],[.236,.718,-.067],[.35,.838,-.042],[.47,.912,-.018],[.62,.966,0],[.76,.99,0],[1,1,0]]:
 ng||max?[[0,.01,-.21],[.03,.218,-.19],[.11,.409,-.155],[.2,.54,-.131],[.288,.64,-.122],[.34,.698,-.115],[.427,.78,-.083],[.485,.836,-.045],[.59,.914,-.016],[.76,.981,0],[1,1,0]]:
 ab?[[0,.01,-.19],[.025,.23,-.18],[.09,.43,-.14],[.22,.65,-.09],[.38,.81,-.06],[.56,.92,-.015],[.76,.99,0],[1,1,0]]:
 [[0,.01,-.24],[.035,.21,-.22],[.13,.43,-.17],[.26,.62,-.14],[.39,.76,-.1],[.57,.91,-.025],[.76,.985,0],[1,1,0]]
 if(!far)noseShape.splice(1,0,[.008,.107,ab?-.187:-.236])
 const rings=noseShape.map(([t,r,h])=>[t*nose,r,h])
 if(jumbo)rings.push([L*.25,1,0],[L*.29,1,0],[L*.32,1,0],[L*.36,1,0],[L*.4,1,0])
 for(const [t,r,h] of [[5.6,1,0],[4.9,.985,.015],[4,.93,.059],[3,.82,.14],[2,.64,.26],[1,.38,.41],[.28,.15,.53],[0,.04,.55]])rings.push([L-t*R,r,h])
 if(far)rings.splice(1,5,rings[3])
 if(far)rings.splice(-7,6,rings.at(-5),rings.at(-3))
 for(const s of [-1,1]){
  const vertexBase=v.length/3,first=idx.length
  surface(rings.length-1,n/2,(i,t)=>{
   const [x,r,h]=rings[i],a=PI*t,q=cos(a)
   let rise=superj?.31:crj?.04:.055
   if(jumbo){
    const u=x/nose
    const hump=u<.16?.068*u/.16:u<.30?.068+(u-.16)*.09:u<.46?.0806+(u-.30)*2.406:u<.76?.4655+(u-.46)*.295:.554
    rise+=hump*Math.max(0,Math.min(1,(L*.4-x)/(L*.12)))*Math.max(0,q)**1.6
   }
   return [x,Y+R*(h+q*r*(1+rise)),s*R*r*sin(a)]
  },(x,y)=>hullUV(x,y,s),s<0)
  // Duplicate only UV seam vertices. The crown uses station and polar angle
  // so glazing can span the centreline even on the 747's raised flight deck.
  if(visor){
   const remap=new Map()
   for(let j=first;j<idx.length;j+=3){
    const face=idx.slice(j,j+3)
    const sample=id=>[(L/2-v[id*3])/nose,((id-vertexBase)%(n/2+1))/(n/2)]
    const bounds=face.map(sample)
    if(bounds.some(([x,t])=>x>.76001||t>(far?.5:.4)+.00001))continue
    for(let c=0;c<3;c++){
     const id=face[c],[x,t]=bounds[c]
     if(!remap.has(id)){
      copies.push([v.length/3,id]);remap.set(id,v.length/3)
      v.push(...v.slice(id*3,id*3+3))
      uv.push((1812+220*x/.76)/2048,(531+345*t/(far?.5:.4))/1024)
     }
     idx[j+c]=remap.get(id)
    }
   }
  }
  const root=L-C-R*.47,top=L-C*.33,base=Y+R*.66
  const fin=[[root,base,L-R*.42],[root+C*.18,base+R*.32,L-R*.44],[top,H,L-C*.105],[top+.075*C,H,L-C*.115]]
  surface(3,far?1:6,(i,t)=>{
   const [x,y,b]=fin[i]
   return [x+(b-x)*t,y,s*R*(.02+.13*sin(t*PI))*(1-.19*i)]
  },(x,y)=>[((s>0?1020:20)+700*(x-root)/(L-root))/2048,(532+345*(H-y)/(H-base))/1024],s<0)
  function foil(stations,paint=2){
   const section=far?[[0,0],[.32,.053],[1,0]]:
   [[0,0],[.022,.025],[.09,.042],[.28,.057],[.52,.047],[.72,.03],[.86,.016],[1,0],[.75,-.012],[.32,-.031],[.08,-.027],[.015,-.012],[0,0]]
   surface(stations.length-1,section.length-1,(i,t)=>{
    const [z,x,y,c]=stations[i],[u,h]=section[Math.round(t*(section.length-1))]
    return [x+c*u,y+c*h,z*s]
   },paint,s>0)
  }
  const half=S/2,f=half-(tip==='plain'||tip==='rake'?0:tip==='fence'?.06:tip==='curl'?2.7:1.22)
  const rise=Y-R*.55,ch=(J-A)*1.48,sweep=wide?.62:crj?.46:.5
  const tx=A+sweep*(f-R)+(tip==='rake'?2.1:0),ty=rise+f*(dream?.145:.097),tc=ch*(tip==='rake'?.066:.17)
  const stations=[[R*.56,A,rise,ch],[R,A,rise,ch],[f*.36,A+sweep*(f*.36-R),rise+f*.023,ch*.74],[f*.75,A+sweep*(f*.75-R),rise+f*.059,ch*.39],[f*.91,A+sweep*(f*.91-R),rise+f*(dream?.108:.081),ch*.25],[f,tx,ty,tc]]
  foil(stations)
  if(!far)for(let i=1;i<5;i++){
   const [a,b]=stations.slice(i,i+2)
   for(const [u,h,w,k] of [[.015,.023,.038,3],[.72,.031,.006,4],[.859,.017,.007,4]]){
    surface(1,1,(i,t)=>{const [z,x,y,c]=[a,b][i];return [x+c*(u+t*w),y+h*c+.012,s*z]},k)
   }
   const [z,x,y,c]=b
   if(i<4)pod(x+c*.45,y-.024*c,s*z,.74*c,.018*ch,2)
  }
  if(tip==='split'){
   // Blended radius, near-vertical extension, swept cap and ventral strake.
   const tipSection=(span,aft,up,chord)=>[f+span*(half-f),tx+aft*tc,ty+up,tc*chord]
   foil([tipSection(0,0,0,1),tipSection(.4,.12,.09,.92),tipSection(.68,.24,.35,.81),
    tipSection(.8,.35,.81,.70),tipSection(.91,.75,2.17,.41),tipSection(.96,.94,2.38,.27),tipSection(1,1.29,2.54,.052)],1)
   foil([tipSection(.29,.31,.05,.65),tipSection(.62,.68,-.41,.43),tipSection(.89,1.1,-.81,.19),tipSection(.97,1.36,-.94,.035)],1)
  }else if(half>f){
   const ht=tip==='fence'?1:tip==='blade'?1.45:tip==='max'?2.14:tip==='curl'?2.56:W*.67
   foil([[f,tx,ty,tc],[f+.57*(half-f),tx+.28*tc,ty+ht*.24,tc*.79],[half,tx+tc,ty+ht,tc*.35]],1)
   if(['max','fence'].includes(tip))foil([[f,tx,ty,tc],[half,tx+tc*.86,ty-.98,tc*.37]],1)
  }
  const tz=crj?H-.18:Y+R*.83,ts=crj?3.9:ng||max?7.175:half*.395
  foil([[0,L-C*.69,tz,C*.57],[ts*.65,L-C*.37,tz+ts*.062,C*.31],[ts,L-C*.21,tz+ts*.096,C*.19]])
  for(let k=0;k<(quad?2:1);k++){
   const z=s*(E+k*half*.265),x=crj?L-7:A-D*(max?.49:.55)+k*half*.165
   const y=crj?Y+.39:D*.5+(wide?.83:ng||max?.48:.58)+k*.55
   const len=D*(type.endsWith('PW4000')?1.63:crj?2.03:1.48)
   if(crj)foil([[.9,x+.57,y-.08,2.1],[E,x+.67,y,1.7]])
   else surface(2,far?4:8,(i,t)=>[x+len*(.32+.32*i+.34*cos(2*PI*t)),[y+D*.23,y+D*.48,rise+.09*Math.abs(z)][i],z+.097*D*sin(2*PI*t)],2)
   // Distinct lip, inlet liner, fan case, reverser joints and core plug.
   // Profile columns are axial station, radius and paint on the following strip.
   const pw=type.endsWith('PW4000'),ge=type.endsWith('GE90')
   const shell=far?[[0,.438,3],[.035,.477,0],[.97,.417,4],[.97,.28,5],[.025,.39,3],[0,.438]]:
    [[0,.432,9],[.009,.452,3],[.041,.477,10],[.055,.481,0],
     [.211,.50,16],[.218,.50,0],[pw?.56:.61,.49,16],[pw?.57:.62,.489,0],
     [.87,ge?.467:.454,0],[.986,pw?.39:.415,4],[1,pw?.389:.414,5],
     [.988,.371,5],[.72,.34,5],[.36,.341,5],[.185,.364,11],[.08,.38,6],
     [.035,.394,3],[.009,.411,9],[0,.432]]
   for(let i=0;i<shell.length-1;i++){
    surface(1,n,(j,t)=>{
     const [l,r]=shell[i+j],a=t*PI*2
     const tooth=!far&&(max||dream||jumbo)&&l>.98?.038*cos(a*16):0
     const vertical=ng?Math.max(-.80,cos(a)):cos(a)
     return [x+(l+tooth)*len,y+D*r*vertical,z+D*r*sin(a)]
    },shell[i][2],i<(far?2:10))
   }
   const front=far?.065:.208
   surface(1,far?8:n,(i,t)=>[x+len*front,y+i*.379*D*cos(t*2*PI),z+i*.379*D*sin(t*2*PI)],12)
   if(!far){
    const core=[[.72,.24,4],[1.06,.216,10],[1.15,.187,4],[1.16,.184,12],[1.15,.152,5],[1.09,.13,6],[1.21,.111,4],[1.31,.02,5],[1.31,0]]
    for(let i=0;i<core.length-1;i++)surface(1,20,(j,t)=>{
     const [l,d]=core[i+j]
     return [x+len*l,y+D*d*cos(t*2*PI),z+D*d*sin(t*2*PI)]
    },core[i][2],true)
    const blades=ng?24:pw||ge?22:18
    for(let j=0;j<blades;j++)surface(4,2,(i,t)=>{
     const a=(j+t*.79+i*(ge?.41:.26)-.032*i*i)*2*PI/blades,d=D*(.071+.074*i)
     return [x+len*(.186-.028*t+.001*i),y+d*cos(a),z+d*sin(a)]
    },j%2?11:5)
    const cone=[[.069,.001],[.074,.034],[.094,.068],[.168,.091],[.19,.092]]
    surface(4,20,(i,t)=>[x+len*cone[i][0],y+D*cone[i][1]*cos(2*PI*t),z+D*cone[i][1]*sin(2*PI*t)],5,true)
    // Light identification spiral follows the taper of the spinner.
    surface(21,1,(i,t)=>{
     const d=.008+i*.003+t*.010,a=i*.31
     return [x+len*(.061+.029*(d/.08)**2),y+D*d*cos(a),z+D*d*sin(a)]
    },9)
   }
  }
 }
 function pod(x,y,z,l,r,color){
  surface(6,far?6:12,(i,t)=>[x+l*(1-cos(i*PI/6))/2,y+r*sin(i*PI/6)*cos(t*2*PI),z+r*sin(i*PI/6)*sin(t*2*PI)],color,true)
 }
 if(!far)pod(A-.54*R,Y-.72*R,0,(J-A)*1.93,R*.43,7)
 finish('airframe')
 function truck(x,z,nose=false,inner=false){
  const r=(wide?.64:crj?.32:.54)*(nose?.69:1),axles=nose?1:inner&&superj||type.startsWith('B772')?3:wide||type.startsWith('B75')?2:1
  const top=Y-R*(nose?.55:.48),out=Math.sign(z)||1
  function leg(x0,y0,z0,x1,y1,z1,rad,shade){
   const dir=new T.Vector3(x1-x0,y1-y0,z1-z0).normalize()
   const a=new T.Vector3(Math.abs(dir.x)<.88?1:0,Math.abs(dir.x)<.88?0:1,0).cross(dir).normalize()
   const b=dir.clone().cross(a)
   surface(1,8,(i,t)=>{
    const d=a.clone().multiplyScalar(rad*cos(2*PI*t)).addScaledVector(b,rad*sin(2*PI*t))
    return [x0+(x1-x0)*i+d.x,y0+(y1-y0)*i+d.y,z0+(z1-z0)*i+d.z]
   },shade)
  }
  if(far){
   surface(1,4,(i,t)=>[x+.16*r*sin(t*2*PI),r+i*(Y-R*.5-r),z+.16*r*cos(t*2*PI)],3)
   surface(1,8,(i,t)=>[x+r*axles*cos(t*2*PI),r+r*sin(t*2*PI),z+(i-.5)*r*1.6],8)
   for(const s of [-1,1])surface(1,8,(i,t)=>[x+i*r*axles*cos(t*2*PI),r+i*r*sin(t*2*PI),z+s*.8*r],8)
   return
  }
  const joint=Math.min(top*.83,r*2.12)
  leg(x,r,z,x,joint,z,.16*r,10)
  leg(x,joint*.93,z,x,top,z,.249*r,3)
  leg(x,joint*.88,z,x,joint,z,.294*r,4)
  leg(x,r,z,x+r*.51,r*1.45,z,.079*r,4)
  leg(x+r*.51,r*1.45,z,x,joint,z,.075*r,3)
  leg(x,nose?r*1.28:joint,z,x-(nose?-1:1)*2.22*r,top,z-out*(nose?0:r*.94),.097*r,10)
  if(!nose)leg(x,joint,z,x,top,z-out*1.65*r,.105*r,3)
  // Gear-door cheeks and nose bay lip, with clearance over tire crowns.
  for(const sign of nose?[-1,1]:[out]){
   const floor=nose?Math.max(r*2.17,top-.98):r*2.12
   surface(1,1,(i,t)=>[x+(t-.53)*r*(nose?2.26:1.59),floor+i*(top-floor),z+sign*r*(nose?.55:.48+i*.17)],2)
   leg(x-.77*r,floor,z+sign*r*.5,x+.72*r,floor,z+sign*r*.5,.037*r,4)
  }
  for(let a=0;a<axles;a++)for(const side of [-1,1]){
   const cx=x+(a-(axles-1)/2)*r*2.5
   const profile=[[0,.115],[.52,.115],[.89,.148],[.99,.24],[1,.32],[1,.63],[.97,.70],[.86,.763],[.65,.77],[.57,.738],[.535,.76],[.49,.775],[.448,.724],[.37,.69],[.25,.704],[.205,.78],[.164,.8],[0,.8]]
   for(const [lo,hi,color] of [[0,2,12],[2,8,8],[8,10,13],[10,12,9],[12,13,10],[13,14,4],[14,16,3],[16,17,6]])surface(hi-lo,16,(i,t)=>{
    const [d,w]=profile[lo+i];return [cx+d*r*cos(2*PI*t),r+d*r*sin(2*PI*t),z+side*r*w]
   },color,side<0)
   if(!nose&&side!==out)continue
   for(let k=0;k<8;k++){
    const theta=k*PI/4
    surface(1,5,(i,t)=>[cx+r*(.314*cos(theta)+i*.066*cos(t*2*PI)),r+r*(.314*sin(theta)+i*.066*sin(t*2*PI)),z+side*r*.733],5)
   }
  }
  for(let i=0;i<axles;i++){const u=x+(i-(axles-1)/2)*r*2.5;leg(u,r,z-r*.25,u,r,z+r*.25,r*.235,6)}
  if(axles>1)pod(x-axles*r*1.2,r, z,axles*r*2.4,r*.31,4)
 }
 truck(N,0,true)
 for(const s of [-1,1]){truck(J,s*G/2);if(quad)truck(J+3.3,s*2.1,false,true)}
 finish('landing-gear')
 const ext=new T.Box3().setFromObject(group)
 if(Math.abs(ext.min.y)>.002||Math.abs(ext.max.z-S/2)>.02||Math.abs(ext.max.x-L/2)>.02||Math.abs(ext.min.x+L/2)>.02)throw Error(type+JSON.stringify(ext))
 return Buffer.from(await new GLTFExporter().parseAsync(group,{binary:true}))
}
