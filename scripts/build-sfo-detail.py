#!/usr/bin/env python3
"""Stage feathered, higher-resolution NAIP texture overlays.
Requires NumPy and Pillow. Use --offline to reuse downloaded rasters.
"""
import concurrent.futures, hashlib, io, json, math, pathlib, sys, urllib.parse, urllib.request
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
r=pathlib.Path(__file__).resolve().parent.parent
raw=r/'raw'/'detail';raw.mkdir(parents=True,exist_ok=True)
out=r/'public'/'terrain';out.mkdir(parents=True,exist_ok=True)
metro=math.pi*6378137/180; lat=37+37.115/60; lon=-(122+22.375/60)
k=math.cos(math.radians(lat))*metro
bbox=lambda x0,z0,x1,z1:[lon+x0/k,lat-z1/metro,lon+x1/k,lat-z0/metro]
service='https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer'
ca_service='https://gis.wildlife.ca.gov/images/rest/services/Base_Remote_Sensing/NAIP_2022/ImageServer'
is_ca='--ca' in sys.argv
identifier='cdfw2022' if is_ca else 'usgs'
offline='--offline' in sys.argv
layers=[
 ('sfo-detail-apron',(-1540,-350,-345,915),[1594,1687],96,89),
 ('sfo-detail-threshold',(500,95,1530,948),[1374,1138],86,90),
 ('sfo-detail-intersection',(-505,-410,665,350),[1560,1014],96,89),
]
runways=[
 ((-1805,-1128),(1390,561)),((-1779,-856),(1284,764)),
 ((-716,1362),(512,-973)),((-882,1187),(203,-878)),
]
def get(url):
 with urllib.request.urlopen(url,timeout=35) as f:return f.read()
def tile(layer):
 name,bounds,sz,feather,q=layer
 x0,z0,x1,z1=bounds
 b=bbox(*bounds)
 size=(round(sz[1]*(b[2]-b[0])/(b[3]-b[1])),sz[1])
 p=dict(bbox=','.join(map(str,b)),bboxSR=4326,imageSR=4326,size=','.join(map(str,size)),f='json',format='jpg',compressionQuality=95)
 url=(ca_service+'/exportImage' if is_ca else service+'/export')+'?'+urllib.parse.urlencode(p)
 src=raw/(identifier+'-'+name+'.jpg')
 descfile=raw/(identifier+'-'+name+'.json')
 if not offline:
  d=json.loads(get(url)); assert 'extent' in d,d
  src.write_bytes(get(d.pop('href')))
  descfile.write_text(json.dumps(d,indent=2)+'\n')
 ext=json.loads(descfile.read_text())['extent']
 im=Image.open(src).convert('RGB')
 uv=lambda lng,lt:((lng-ext['xmin'])/(ext['xmax']-ext['xmin'])*im.width,(ext['ymax']-lt)/(ext['ymax']-ext['ymin'])*im.height)
 box=(*uv(b[0],b[3]),*uv(b[2],b[1]))
 assert all(-.02<=p<=im.size[i%2]+.02 for i,p in enumerate(box)),box
 def clamp(p,i):return max(0,min(im.size[i%2],p))
 im=im.resize(sz,Image.Resampling.LANCZOS,box=tuple(clamp(p,i) for i,p in enumerate(box)))
 # Match low-frequency colors to the base before adding only fine detail.
 # Same vintage is preferable; color matching doesn't fix changed terrain.
 detail=np.array(im).astype(np.float32)
 fused=Image.new('RGB',sz)
 for stem,t0,t1 in [('sfo-northwest',-3700,-700),('sfo-airfield',-700,2300)]:
  a=max(t0,x0);c=min(t1,x1)
  if a>=c:continue
  base=Image.open(out/(stem+'.webp')).convert('RGB')
  ix=round((a-x0)/(x1-x0)*sz[0]);ex=round((c-x0)/(x1-x0)*sz[0])
  cut=((a-t0)/(t1-t0)*base.width,(z0+2400)/4200*base.height,(c-t0)/(t1-t0)*base.width,(z1+2400)/4200*base.height)
  fused.paste(base.resize((ex-ix,sz[1]),Image.Resampling.BICUBIC,box=cut),(ix,0))
 low=lambda image:np.array(image.filter(ImageFilter.GaussianBlur(16))).astype(np.float32)
 delta=np.clip(low(fused)-low(im),-26,26)
 im=Image.fromarray(np.clip(detail+delta,0,255).astype(np.uint8),'RGB')
 cx=np.linspace(0,x1-x0,sz[0]);cz=np.linspace(0,z1-z0,sz[1]);dst=np.minimum(np.minimum(cx,x1-x0-cx)[None,:],np.minimum(cz,z1-z0-cz)[:,None])
 d=np.clip(dst/feather,0,1);d=d*d*(3-2*d)
 im.putalpha(Image.fromarray(np.round(d*255).astype(np.uint8),'L'))
 preview=fused.convert('RGBA');preview.alpha_composite(im);preview.thumbnail((620,720))
 draw=ImageDraw.Draw(preview)
 v=lambda p:((p[0]-x0)/(x1-x0)*preview.width,(p[1]-z0)/(z1-z0)*preview.height)
 for a,b in runways:draw.line([v(a),v(b)],fill=(247,75,28,255),width=1)
 preview.convert('RGB').save(raw/(name+'-qa.jpg'),quality=91)
 dst=out/(name+'.webp');im.save(dst,quality=q,alpha_quality=84,method=6)
 return dict(url='/terrain/'+dst.name,xMin=x0,xMax=x1,zMin=z0,zMax=z1,width=sz[0],height=sz[1],metersPerTexel=round((x1-x0)/sz[0],3),edgeFeatherMeters=feather,embeddedAlpha=True,bytes=dst.stat().st_size,sha256=hashlib.sha256(dst.read_bytes()).hexdigest(),source=identifier)
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool: records=list(pool.map(tile,layers))
source=dict(agency='USDA National Agriculture Imagery Program; USGS National Map' if not is_ca else 'USDA National Agriculture Imagery Program; California Department of Fish and Wildlife',serviceUrl=service if not is_ca else ca_service,retrieved='2026-12-14',acquisition='Exact SFO image acquisition dates not verified; endpoint copyright reports June 2024 refresh.' if not is_ca else '2022',license='Public Domain (underlying USDA imagery)',licenseUrl='https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map' if not is_ca else 'https://catalog.data.gov/dataset/national-agriculture-imagery-program-naip-imagery',originLat=lat,originLon=lon,horizontalReference='Local equirectangular meters based on WGS84 radius and longitude scale at origin, x east, z south; export EPSG:4326 corrected to returned extent',totalBytes=sum(d['bytes'] for d in records))
(r/'src/airports/sfo/scenery/terrain/sfo-detail.ts').write_text('// Generated by scripts/build-sfo-detail.py. Alpha is already feathered.\nexport const SFO_DETAIL_SOURCE='+json.dumps(source,indent=2)+';\nexport const SFO_DETAIL='+json.dumps(records,indent=2)+';\n')
print(json.dumps(records,indent=2));print('Total bytes:',sum(d['bytes'] for d in records))
