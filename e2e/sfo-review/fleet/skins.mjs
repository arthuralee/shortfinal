import sharp from 'sharp'
import {types} from './types.mjs'
const pearl='f7f9fb',silver='c4cbd2',navy='102954',red='e21a3f',blue='1052a8',gold='dbad56'
// title, fin, ink, engines, belly, hull
const paints={
 UAL:['UNITED','08378e','103c92','0843b2','c5ccd4'],
 SKW:['UNITED','08378e','103c92','0843b2','c5ccd4'],
 AAL:['American',silver,'263a50','ccd1d7','bac4cd','dce2e8'],
 ASA:['Alaska','153757','103662',pearl,pearl],
 DAL:['DELTA','121b45','172753','152449','18264b'],
 SWA:['Southwest','2846a7',pearl,'264dbd','e52032','2a4ebc'],
 ACA:['AIR CANADA','16191b','191b1d','16191b','16191b'],
 APZ:['AIR PREMIA','112b51','112b51',pearl,pearl],
 CFG:['Condor',pearl,'172743','f6f8fa',pearl],
 CMP:['CopaAirlines','112d67','122c61',pearl,silver],
 DLH:['Lufthansa','091d3d','091d3d',pearl,pearl],
 EIN:['Aer Lingus','00646b','00646b',pearl,pearl],
 FFT:['FRONTIER','bad5dd','087760',pearl,pearl],
 FLE:['flair.','101215','131518','111113',pearl],
 HVN:['Vietnam Airlines','006880',gold,'006880','e8ddc0','00778a'],
 SAS:['SAS','123ea7','768493','1743ae','e3e7eb','e3e7eb'],
 UAE:['Emirates',pearl,'b28531',pearl,red]
}
const path=(d,c)=>'<path d="'+d+'" fill="#'+c+'"/>'
const rect=(x,y,w,h,c,r=0)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="#'+c+'"/>'
const circle=(x,y,r,c)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#'+c+'"/>'
const text=(x,y,size,str,c,style='',scale=1)=>'<text transform="translate('+x+' '+y+') scale('+scale+' 1)" font-family="DejaVu Sans" font-size="'+size+'" font-weight="bold" '+style+' fill="#'+c+'">'+str+'</text>'
function tail(a){
 let v=''
 switch(a){
 case 'SKW':case 'UAL':{
  // A cropped globe wraps from the leading edge into the foot of the fin.
  // The latitude bands broaden away from the pole and stop at the limb.
  const ink='28acec'
  let grid=''
  for(let i=0;i<9;i++){
   const z=i/8,ex=40+z*610
   grid+='<path d="M305 117 Q'+(278+z*344)+' '+(153+z*9)+' '+ex+' 390" stroke="#'+ink+'" stroke-width="'+(14+z*7)+'" fill="none"/>'
  }
  for(const [x,y,w] of [[298,142,6],[304,158,8],[289,181,10],[264,208,11],[228,243,12],[174,286,13],[140,345,15]]){
   const r=y-116
   grid+='<path d="M'+(x-95)+' '+(y-r*.27)+' Q'+(x+r*1.45)+' '+(y+r*.48)+' '+(329+1.45*r)+' '+(y-r*.40)+'" stroke="#'+ink+'" stroke-width="'+w+'" fill="none"/>'
  }
  return '<defs><linearGradient id="uaTail" x2="0%" y2="100%"><stop stop-color="#0555c2"/><stop offset=".46" stop-color="#032382"/><stop offset="1" stop-color="#0046b3"/></linearGradient><clipPath id="uaDisc"><path d="M310 114Q652 192 610 395H-10V110Z"/></clipPath></defs><rect x="-10" y="-20" width="770" height="425" fill="url(#uaTail)"/><g clip-path="url(#uaDisc)">'+grid+'</g><path d="M310 114Q652 192 610 395" stroke="#'+ink+'" stroke-width="12" fill="none"/>'
 }
 case 'CMP':
  v='<g transform="translate(678 48) rotate(33)" fill="none" stroke="#'+(a==='CMP'?gold:'53b9fa')+'" stroke-width="10">'
  for(let j=0;j<7;j++)v+='<ellipse rx="'+(318-47*j)+'" ry="318"/>'
  for(let j=-300;j<=300;j+=60){
   const b=Math.sqrt(318**2-j*j)
   v+='<path d="M-'+b+' '+j+' q'+b+' '+(b*.52)+' '+2*b+' 0"/>'
  }
  return v+'</g>'
 case 'DAL':return path('M150 348L530 38 635 347 466 248Z','b50936')+path('M150 348L530 38 466 248Z',red)+path('M180 370L467 268 644 370Z','83102f')
 case 'AAL':
  for(let i=0;i<13;i++)v+=rect(30,520+i*27-520,670,27,['cc1835','ec3241','b90e2c','e8eef1'][i%4])
  return v+path('M0 100L702 280V450H0Z','146699')+path('M0 124L702 310V369L0 192Z','48a4d7')+path('M0 208L702 376V420L0 272Z',navy)
 case 'SWA':return path('M0 88Q430 126 720 4V400H0Z',pearl)+path('M0 92Q430 132 720 9V400H0Z','ffbe25')+path('M0 168Q460 230 720 69V400H0Z',pearl)+path('M0 173Q460 235 720 75V400H0Z','e71d36')
 case 'ASA':return path('M180 339Q260 183 429 79Q603 9 605 200L601 325 543 273 497 367 453 294 347 350 381 266 257 300Z',pearl)+path('M350 239Q354 106 473 110Q569 126 530 230Q449 354 350 239Z','123454')+path('M376 167Q414 107 469 152L510 144 516 186 484 175 468 185 494 194 485 209 451 209 476 218 509 211Q452 285 389 214L406 199 383 193 426 183Z',pearl)+path('M399 165L445 178 416 181ZM412 211Q452 227 474 224Q445 249 412 211','123454')
 case 'EIN':
  for(let j=0;j<3;j++)v+='<g transform="translate(429 211) rotate('+(j*108-90)+')">'+path('M0 0C-146 -61 -47 -141 0 -99C79 -153 126 -55 0 0',j?'68c768':'96d563')+'</g>'
  return v+path('M420 208Q512 270 472 346L492 350Q536 248 420 208','78d773')
 case 'UAE':return path('M0 0H720V400H0Z','008e51')+path('M0 0Q355 61 720 274V390H0Z',pearl)+path('M0 68Q400 152 720 378V400H0Z','15171c')+path('M0 112Q380 148 550 400H0Z','ee1b34')
 case 'SAS':return text(274,251,127,'SAS',pearl,'font-style="italic"')
 case 'FLE':return circle(484,123,67,'80ef50')+circle(350,258,65,'ce9ef5')
 case 'DLH':return circle(440,194,115,pearl)+circle(440,194,108,'091d3d')+path('M320 146L405 193Q469 212 513 161L448 157 535 146 493 196Q465 246 390 195Z',pearl)
 case 'CFG':return rect(155,-20,121,500,'159e94')+rect(431,-20,121,500,'159e94')+circle(456,198,95,pearl)+circle(456,198,84,navy)+circle(456,198,76,pearl)+path('M379 170L449 216 529 144 451 249Z',navy)
 case 'ACA':return circle(447,186,110,red)+path('M447 95L469 139 488 129 477 185 509 151 513 166 540 164 525 190 536 199 480 234 488 245 451 240 451 284H442V240L402 246 410 234 360 193 371 189 362 161 386 167 392 149 419 182 409 128 428 140Z','16191b')
 case 'APZ':return path('M250 358Q420 320 650 6L580 240 417 358Z','ce926a')+path('M400 358L648 76 646 180 528 358Z','ecb992')
 case 'HVN':
  for(let j=-3;j<=3;j++)v+='<g transform="translate(437 271) rotate('+j*23+')">'+path('M0 0Q-53 -97 0 -166Q53 -97 0 0',gold)+'</g>'
  return v
 case 'FFT':return path('M217 349L315 214 357 62 425 140 497 123 577 56 562 194 598 315 485 392Z','5d7076')+path('M346 196L365 110 401 157 476 174 557 97 524 224 548 279 479 333 411 308Z','dee2df')+path('M372 190L440 216 477 198 535 171 475 239 445 295 420 240Z','879292')+circle(412,216,9,navy)+circle(487,213,9,navy)+path('M420 268H476L445 295Z','192731')
 }
}
function windshield(type,a,body){
 const jumbo=type==='B748',bus=type.startsWith('A'),mask=type==='A359'||a==='ACA'
 // Local x increases aft and y follows the surface from crown to cheek.
 const panes=jumbo?['M93 6L126 6 139 99 104 105Z','M108 116L142 111 162 161 129 171Z','M134 182L166 173 184 196 173 215Z']:
 bus?['M77 6L108 6 123 109 95 118Z','M99 129L126 119 158 202 127 214Z','M132 224L163 212 183 252 163 278Z']:
 ['M84 6L119 6 131 118 100 130Z','M104 141L136 129 159 205 130 219Z','M135 229L164 216 180 258 159 280Z']
 let out=rect(1800,514,248,386,body)+'<g transform="translate(1812 531)">'
 if(mask)out+=path('M65 -4L120 -4Q127 82 141 120L190 235Q207 274 165 300Q149 299 129 263L91 146Q73 91 65 -4','101721')
 for(const [i,d] of panes.entries()){
  out+='<path d="'+d+'" stroke="#'+(mask?'b3c6d5':'314959')+'" stroke-width="'+(mask?5:2)+'" stroke-linejoin="round" fill="#'+(mask?['34546a','46667c','2e4b63'][i]:['132733','223844','1d303c'][i])+'"/>'
 }
 return out+'</g>'
}
export async function skin(a,type){
 const [L,S,H,W,Y]=types[type],[word,fin,ink,engine,belly,body=pearl]=paints[a]
 const unit=2016/L,sy=164/W,wide=W>5,ua=a==='UAL'||a==='SKW',big=type==='A388',hump=type==='B748'
 let svg='<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">'
 for(let side=0;side<2;side++){
  svg+='<g transform="translate('+(side?2048:0)+' '+side*256+') scale('+(side?-1:1)+' 1)">'+rect(0,0,2048,256,body)
  if(ua)svg+=path('M0 167Q1170 208 2048 100V256H0Z',blue)+path('M0 170Q1170 212 2048 104V256H0Z',belly)
  else if(a==='CFG'){for(let x=96;x<2048;x+=242)svg+=rect(x,0,122,256,'159e94')}
  else if(a==='SWA')svg+=path('M0 193Q1540 260 2048 12V256H0Z','ffc63a')+path('M0 197Q1540 266 2048 25V256H0Z',red)
  else svg+=rect(0,big?219:171,2048,85,belly)
  if(a==='HVN'||a==='CMP')svg+=rect(0,166,2048,5,gold)
  if(['DLH','EIN','SAS','FLE','ASA','UAE'].includes(a))svg+=path('M1520 256Q1710 180 1640 0H2048V256Z',a==='UAE'?'e51b2a':fin)
  if(a==='ASA')svg+=path('M1340 256Q1770 147 1590 0H1650Q1790 159 1490 256Z','80bf42')+path('M1490 256Q1790 159 1650 0H1700Q1810 197 1570 256Z','15a3c7')
  const ab=type.startsWith('A'),cx=(ab?1.75:2.06)*unit+16
  if(!hump&&type!=='A359'&&type!=='A321'&&!/^B73|^B3.M/.test(type)){
  svg+='<g transform="translate('+cx+' '+(hump?68:94)+') scale('+unit/42+' '+sy/42+')">'
  if(type==='A359'||a==='ACA')svg+=rect(-22,-19,99,38,'101724',16)
  svg+=path(ab?'M-11 -5L8 -12 20 6H-6ZM12 -13H39L43 5 23 6ZM43 -13L64 -6 57 3 46 5Z':'M-10 0L14 -13 21 5 2 10ZM17 -14H38L39 4 25 5ZM41 -14L60 -11 56 3 42 4Z','182534')+'</g>'
  }
  if(a==='ACA')svg+='<g transform="translate('+(310)+' 76) scale(.21 .24) translate(-447 -186)">'+tail('ACA').replaceAll('16191b',pearl)+'</g>'
  let doors=[L*.116,L*.825]
  if(wide||L>44)doors.splice(1,0,L*.312,L*.63)
  else if(type!=='CRJ2'&&type!=='E75L')doors.splice(1,0,L*.466,L*.493)
  const wy=big?151:hump?142:119
  for(const y of [wy,...(big||hump?[wy-66]:[])]){
   for(let m=doors[0]+.96;m<(y===wy||big?doors.at(-1)-.62:L*.3);m+=.78){
    if(doors.some(d=>Math.abs(d-m)<.59))continue
    const x=16+m*unit,w=.31*unit,h=sy*.44
    svg+=rect(x-w/2-.8,y-h/2-.8,w+1.6,h+1.6,'9fa8ad',w*.49)+rect(x-w/2,y-h/2,w,h,'233344',w*.48)+rect(x-w*.32,y-h*.31,w*.64,h*.28,'45596a',2)
   }
   for(const d of doors){
    if(y!==wy&&hump&&d>L*.3)continue
    const exit=!wide&&Math.abs(d/L-.48)<.04,w=unit*(exit?.55:.88),h=sy*(exit?1.05:1.94),x=16+d*unit
    svg+='<rect x="'+(x-w/2)+'" y="'+(y-.39*h)+'" width="'+w+'" height="'+h+'" rx="5" stroke="#78858e" stroke-width="1.6" fill="none"/>'+rect(x-2,y,5,6,'263444',2)+rect(x-6,y+8,11,2,'869097')
   }
  }
  svg+='</g>'
  const size=hump?34:ua?(a==='SKW'?51:60):a==='SAS'?68:word.length>12?36:49
  const start=a==='ACA'?(side?2048-357:357):side?2048-307:307
  const titleScale=ua&&a!=='SKW'?1.39:1.19
  const width=(word.length*.73+(ua?1:0))*size*titleScale
  svg+='<g transform="translate('+(side?start-width:start)+' '+(side*256+(big?90:hump?123:96))+')">'
  if(a==='AAL')svg+='<g transform="translate('+(side?-45:395)+' -59)">'+path('M0 0H32L52 28H31Z','2884bf')+path('M16 25H48L60 53H33Z','d61d32')+path('M14 43Q9 14 53 24Q29 24 14 43','8494a2')+'</g>'
  if(a==='DAL')svg+=path('M-64 0L-36 -48 -7 0 -36 -13Z',red)
  svg+=text(0,0,size,word,ink,(ua?'letter-spacing="9"':a==='ASA'||a==='SAS'||a==='FFT'?'font-style="italic"':''),titleScale)
  if(a==='SKW')svg+=text(36,62,19,'E X P R E S S',ink)
  svg+='</g>'
 }
 svg+=rect(0,512,800,392,fin)+'<svg x="20" y="520" width="760" height="380" overflow="hidden"><g transform="translate(0 12)">'+tail(a)+'</g></svg>'
 svg+=rect(1000,512,800,392,fin)+'<svg x="1020" y="520" width="760" height="380" overflow="hidden"><g transform="'+(a==='SAS'?'translate(829 12) scale(-1 1)':'translate(0 12)')+'">'+tail(a)+'</g></svg>'
 if(hump||type==='A359'||type==='A321'||/^B73|^B3.M/.test(type))svg+=windshield(type,a,body)
 ;[engine,fin,'bec6d0','a5adb3','555f66','171d27','525e6a',belly,'21232b','e3e9ec','8898a5','444f5a','090e14','30343b','2e3d4e','5f727d','647487'].forEach((c,i)=>svg+=rect(10+108*i,904,108,120,c))
 return sharp(Buffer.from(svg+'</svg>')).webp({quality:95,smartSubsample:true}).toBuffer()
}
