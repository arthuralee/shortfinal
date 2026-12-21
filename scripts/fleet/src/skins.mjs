import sharp from 'sharp'
import {types} from './types.mjs'
import {paints} from '../../../src/aircraft/paint.ts'
const pearl='f7f9fb',navy='102954',red='e21a3f',blue='1052a8',gold='dbad56'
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
 case 'JBU':
  for(let i=0;i<10;i++) for(let j=0;j<6;j++)
   v+=rect(77*i,72*j,76,71,['0d3275','144fbd','28bbee','7198e5','164496'][(i*3+j*j+j*i)%5])
  return v
 case 'WJA':return path('M0 372L585 0H720L285 390Z','00b4ad')+path('M171 400L685 0H742L389 400Z','128792')+path('M331 385L545 97 502 212 589 168 451 310Z',pearl)
 case 'EVA':return circle(443,195,107,pearl)+circle(443,195,95,'00815c')+path('M348 196Q430 93 538 196Q445 293 348 196M443 98Q345 204 443 292Q541 201 443 98',pearl)+path('M462 65L490 161 583 191 491 216 462 313 438 214 342 188 438 162Z','ff9525')
 case 'TAI':return path('M70 400Q590 187 645 0Q583 242 401 400Z','fb5238')+path('M249 400Q533 288 620 87L484 400Z','ad0032')
 case 'AMX':return path('M265 303L322 138 481 66 578 134 493 119 532 193 466 153 510 215 455 191 488 263 402 309 340 303 401 242 386 169 352 228 380 223 348 275Z',pearl)+path('M372 143L464 99 423 145 405 220Z','112d51')
 case 'ANA':return text(300,235,113,'ANA',pearl,'font-style="italic"')+path('M546 267L612 96H641L578 267Z','13c9ed')
 case 'BAW':return path('M0 0H720V98Q312 104 32 384Z',navy)+path('M0 223Q429 9 719 228L709 355Q325 72 0 251Z',red)+path('M105 402Q407 131 720 260V398Z','223473')+path('M45 156L579 393H692L200 123Z',pearl)+path('M0 97L657 391H695L0 60Z',red)
 case 'CPA':return path('M241 283Q386 180 612 54Q508 174 393 218Q538 192 602 245Q448 217 241 283',pearl)
 case 'JAL':return circle(450,198,116,'cb0026')+path('M329 131L422 237 446 137 488 119 458 151 462 218 572 120 539 193 489 233 525 221 493 255H397L350 195 402 229Z',pearl)+text(407,282,42,'JAL',pearl,'font-style="italic"')
 case 'KAL':return circle(440,195,109,pearl)+path('M338 196A102 102 0 0 1 542 196C509 139 462 160 434 195Q371 257 338 196',red)+path('M340 212Q394 267 449 203Q511 146 539 207A101 101 0 0 1 340 212','16459a')
 case 'SIA':return path('M200 307L380 281 550 65 526 159 396 307ZM300 260L379 238 514 76 476 106 369 219ZM457 284Q549 231 513 186L428 301 550 300 582 277Z','f5bd4b')
 case 'AAR':return path('M0 390L526 0H637L174 390Z',gold)+path('M142 390L606 0H704L321 390Z','f19726')+path('M285 390L702 0V224L433 390Z',navy)+path('M393 390L712 150V390Z','7b838b')
 case 'ABX':return text(302,228,104,'ABX',pearl,'font-style="italic"')+path('M204 274L606 237 443 277Z',red)
 case 'AFR':return path('M125 388L438 0H513L237 388ZM272 388L551 0H607L387 388Z',navy)+path('M418 388L643 0H710L525 388Z',red)
 case 'AIC':return path('M101 389Q525 287 615 0H717Q632 360 115 389',gold)+path('M302 390Q553 341 704 84V390Z','621c48')
 case 'AIH':return path('M150 352L490 65 579 302 450 175Z','ed513c')+path('M154 371L451 197 533 303 431 260Z','39aed4')
 case 'ANZ':return path('M50 390Q342 219 484 95C603 -4 651 237 492 247C384 262 406 129 476 157Q534 180 469 209C550 227 597 98 499 128Q332 225 206 390Z',pearl)
 case 'ATN':return path('M251 174Q418 273 580 136Q469 319 251 174M501 134Q554 111 596 122L571 195 565 140Z','12b6e7')
 case 'CAL':case 'CSN':case 'SCX':
  for(let j=0;j<5;j++)v+='<g transform="translate(443 195) rotate('+j*72+')">'+path('M0 0Q-91 -94 -13 -126L0 -116 13 -126Q91 -94 0 0',a==='CAL'?'ec87ac':a==='CSN'?'e21a3f':pearl)+'</g>'
  return v+circle(443,195,31,a==='SCX'?'f97613':pearl)
 case 'CCA':return path('M198 357L487 74Q562 51 515 128L318 304 542 143Q612 112 577 194L420 324 587 212 535 298 311 369 536 184 268 359 469 133Z',red)
 case 'CSB':return rect(125,173,555,9,'d40511')+rect(125,198,555,9,'d40511')+rect(125,223,555,9,'d40511')+rect(311,129,258,140,'ffce00')+text(324,236,98,'DHL','d40511','font-style="italic"')
 case 'FBU':return path('M406 317Q492 58 580 96Q628 163 406 317Q344 172 414 162Q460 174 406 317',pearl)
 case 'FDX':return text(284,236,93,'Fed',pearl)+text(466,236,93,'Ex','ff7819')
 case 'FJI':
  for(let j=0;j<8;j++)v+='<g transform="translate(444 201) rotate('+j*45+')">'+path('M0 0L-31 -94 0 -123 31 -94ZM0 -53L11 -91 0 -104 -11 -91',pearl)+'</g>'
  return v
 case 'ITY':return path('M105 386L605 0H690L228 386Z','009658')+path('M228 386L690 0H763L340 386Z',pearl)+path('M340 386L763 0V102L454 386Z',red)
 case 'KLM':
  for(let j=0;j<4;j++)v+=circle(390+j*39,147,14,'00a1df')
  return v+rect(389,167,120,16,'00a1df')+rect(439,84,16,44,'00a1df')+rect(425,98,44,16,'00a1df')+text(340,260,83,'KLM','00a1df')
 case 'LOT':return circle(446,195,110,pearl)+circle(446,195,100,navy)+path('M324 143L426 185 528 115 463 196 554 222 422 210Z',pearl)
 case 'MXY':return path('M165 384L593 5 485 209Z','0acee8')+path('M311 389L550 173 600 300Z','9ce8f6')
 case 'PAL':return path('M40 390L632 0H714V390Z','d91833')+path('M90 390L526 0H629L360 390Z',pearl)+path('M282 374L396 132 402 243 546 42 466 250 609 160 490 311 643 301 478 390Z','ffce36')
 case 'POE':
  for(let i=0;i<8;i++)for(let j=0;j<5;j++)v+=circle(i*86+40,j*82+28,19+(i+j)%3*6,'aac5cf')
  return v
 case 'ROU':return tail('ACA').replaceAll('16191b',pearl).replaceAll(red,'a31c3b')
 case 'SJX':return path('M132 362L572 50 463 211 661 125 359 361 441 230Z','bf8b4e')
 case 'SWR':return rect(337,167,220,66,pearl)+rect(414,90,66,220,pearl)
 case 'TAP':return path('M263 391L419 0H551L401 391Z','008350')+path('M420 391L570 0H706L571 391Z',red)
 case 'THY':return circle(446,195,110,pearl)+path('M347 216Q435 255 464 100Q516 175 453 218L551 185 377 269Z','d61e32')
 case 'TZP':return path('M297 292L568 86 396 290Z','9bcc42')+path('M309 247L567 56 396 224Z',pearl)
 case 'VIR':return '<g transform="rotate(-27 438 192)">'+text(287,223,91,'Virgin',pearl,'font-style="italic"')+path('M300 271L570 231 329 252Z',pearl)+'</g>'
 default:throw new Error('Missing tail artwork for '+a)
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
 const freighter=['FDX','ATN','CSB','AIH','ABX'].includes(a)
 const unit=2016/L,sy=164/W,wide=W>5,ua=a==='UAL'||a==='SKW',big=type==='A388',hump=type==='B748'
 let svg='<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">'
 for(let side=0;side<2;side++){
  svg+='<g transform="translate('+(side?2048:0)+' '+side*256+') scale('+(side?-1:1)+' 1)">'+rect(0,0,2048,256,body)
  if(ua)svg+=path('M0 167Q1170 208 2048 100V256H0Z',blue)+path('M0 170Q1170 212 2048 104V256H0Z',belly)
  else if(a==='CFG'){for(let x=96;x<2048;x+=242)svg+=rect(x,0,122,256,'159e94')}
  else if(a==='SWA')svg+=path('M0 193Q1540 260 2048 12V256H0Z','ffc63a')+path('M0 197Q1540 266 2048 25V256H0Z',red)
  else svg+=rect(0,big?219:171,2048,85,belly)
  if(a==='EVA')svg+=path('M0 165H1460Q1800 165 2048 22V256H0Z','ff8f26')+path('M0 173H1460Q1800 173 2048 32V256H0Z',belly)
  if(a==='ANA')svg+=path('M0 136H1200L2010 51V174H0Z','0052a0')+path('M0 150H1190L2010 92V166H0Z','15b7e4')
  if(a==='SIA')svg+=rect(0,99,2048,41,'eaba53')+rect(0,105,2048,29,navy)
  if(a==='CCA'||a==='CSN')svg+=rect(0,140,2048,9,navy)+rect(0,155,2048,5,navy)
  if(a==='KLM')svg+=rect(0,166,2048,6,navy)
  if(a==='TZP')svg+=rect(0,158,2048,9,'9bcc42')
  if(['JBU','WJA','ANZ','MXY','TAI','FBU','SJX','ATN','VIR','SCX'].includes(a))svg+=path('M1220 256Q1620 218 1780 0H2048V256Z',fin)
  if(a==='ATN')svg+=path('M1260 256Q1610 212 1750 0H1790Q1680 200 1380 256Z','25b4e4')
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
   if(freighter&&(y===wy||!hump)){
    svg+='<rect x="1270" y="50" width="159" height="111" rx="8" stroke="#78858e" stroke-width="2" fill="none"/>'
    continue
   }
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
  const size=hump?34:freighter?(word.length>9?56:76):ua?(a==='SKW'?51:60):a==='SAS'?68:word.length>12?36:49
  const start=a==='ACA'?(side?2048-357:357):side?2048-307:307
  const titleScale=ua&&a!=='SKW'?1.39:1.19
  const width=(word.length*.73+(ua?1:0))*size*titleScale
  svg+='<g transform="translate('+(side?start-width:start)+' '+(side*256+(big?90:hump?123:freighter?138:96))+')">'
  if(a==='AAL')svg+='<g transform="translate('+(side?-45:395)+' -59)">'+path('M0 0H32L52 28H31Z','2884bf')+path('M16 25H48L60 53H33Z','d61d32')+path('M14 43Q9 14 53 24Q29 24 14 43','8494a2')+'</g>'
  if(a==='DAL')svg+=path('M-64 0L-36 -48 -7 0 -36 -13Z',red)
  if(a==='FDX')svg+=text(0,0,size,'Fed',ink)+text(148,0,size,'Ex','ff6600')
  else svg+=text(0,0,size,word,ink,(ua?'letter-spacing="9"':a==='ASA'||a==='SAS'||a==='FFT'?'font-style="italic"':''),titleScale)
  if(a==='SKW')svg+=text(36,62,19,'E X P R E S S',ink)
  svg+='</g>'
 }
 svg+=rect(0,512,800,392,fin)+'<svg x="20" y="520" width="760" height="380" overflow="hidden"><g transform="translate(0 12)">'+tail(a)+'</g></svg>'
 svg+=rect(1000,512,800,392,fin)+'<svg x="1020" y="520" width="760" height="380" overflow="hidden"><g transform="'+(['SAS','ANA','JAL','ABX','CSB','FDX','KLM','VIR'].includes(a)?'translate(829 12) scale(-1 1)':'translate(0 12)')+'">'+tail(a)+'</g></svg>'
 if(hump||type==='A359'||type==='A321'||/^B73|^B3.M/.test(type))svg+=windshield(type,a,body)
 ;[engine,fin,'bec6d0','a5adb3','555f66','171d27','525e6a',belly,'21232b','e3e9ec','8898a5','444f5a','090e14','30343b','2e3d4e','5f727d','647487'].forEach((c,i)=>svg+=rect(10+108*i,904,108,120,c))
 return sharp(Buffer.from(svg+'</svg>')).webp({quality:95,smartSubsample:true}).toBuffer()
}
