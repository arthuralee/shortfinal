#!/usr/bin/env python3
"""Fetch USDA NAIP/SFO ortho and USGS elevation, then package WebGL map assets.
Requires Python Pillow, system GDAL Python (osgeo), NumPy. Use --offline for rebuilds.
"""
import base64, hashlib, json, math, pathlib, sys, urllib.request, urllib.parse
import numpy as np
from PIL import Image, ImageDraw
from osgeo import gdal
root=pathlib.Path(__file__).resolve().parent.parent
raw=root/'raw'; raw.mkdir(exist_ok=True)
out=root/'public'/'terrain'; out.mkdir(parents=True,exist_ok=True)
offline='--offline' in sys.argv
lat=37+37.115/60; lon=-(122+22.375/60); r=6378137
lon_scale=math.cos(math.radians(lat))*r*math.pi/180
lat_scale=r*math.pi/180
def bbox(x0,z0,x1,z1):
 return [lon+x0/lon_scale,lat-z1/lat_scale,lon+x1/lon_scale,lat-z0/lat_scale]
def query(endpoint,bounds,size,**extra):
 return endpoint+'?'+urllib.parse.urlencode(dict(bbox=','.join(map(str,bbox(*bounds))),bboxSR=4326,imageSR=4326,size=','.join(map(str,size)),**extra))
def get(url):
 with urllib.request.urlopen(url,timeout=50) as r: return r.read()
flights=[
 ((-1805,-1128),(1390,561)),((-1779,-856),(1284,764)),
 ((-716,1362),(512,-973)),((-882,1187),(203,-878)),
]
arc='https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export'
dem_arc='https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage'
metadata=[]
for name,x0,x1 in [('sfo-northwest',-3700,-700),('sfo-airfield',-700,2300)]:
 z0,z1=-2400,1800
 url=query(arc,(x0,z0,x1,z1),(2304,3226),format='jpg',compressionQuality=86,f='json')
 jpg=raw/(name+'.jpg'); meta=raw/(name+'.json')
 if not offline:
  desc=json.loads(get(url)); assert 'extent' in desc,desc
  jpg.write_bytes(get(desc.pop('href')))
  meta.write_text(json.dumps(desc,indent=2)+'\n')
 ext=json.loads(meta.read_text())['extent']
 west,south,east,north=bbox(x0,z0,x1,z1)
 im=Image.open(jpg).convert('RGB')
 def uv(lon,lat):
  return (lon-ext['xmin'])/(ext['xmax']-ext['xmin'])*im.width,(ext['ymax']-lat)/(ext['ymax']-ext['ymin'])*im.height
 target=(*uv(west,north),*uv(east,south))
 assert all(-.01<=p<=im.size[i%2]+.01 for i,p in enumerate(target)),target
 im=im.resize((1875,2625),Image.Resampling.LANCZOS,box=tuple(max(0,min(im.size[i%2],p)) for i,p in enumerate(target)))
 quality=74 if name=='sfo-northwest' else 81
 final=out/(name+'.webp'); im.save(final,quality=quality,method=6)
 metadata.append(dict(url='/terrain/'+final.name,xMin=x0,xMax=x1,zMin=z0,zMax=z1,width=im.width,height=im.height,bytes=final.stat().st_size,sha256=hashlib.sha256(final.read_bytes()).hexdigest()))
 check=im.copy();check.thumbnail((600,840)); d=ImageDraw.Draw(check)
 for a,b in flights:
  f=lambda q:((q[0]-x0)/(x1-x0)*check.width,(q[1]-z0)/(z1-z0)*check.height)
  d.line([f(a),f(b)], fill=(251,56,24),width=1)
 check.save(raw/(name+'-alignment.jpg'))
# Include 3DEP data for the adjacent hills. No bathymetry is implied.
dem=raw/'sfo-3dep.tif'
if not offline:dem.write_bytes(get(query(dem_arc,(-3700,-2400,2300,1800),(384,269),format='tiff',pixelType='F32',interpolation='RSP_BilinearInterpolation',f='image')))
ds=gdal.Open(str(dem)); gt=ds.GetGeoTransform(); src=ds.ReadAsArray()
x=np.linspace(-3700,2300,121); z=np.linspace(-2400,1800,85)
i=(lon+x/lon_scale-gt[0])/gt[1]-.5
j=(lat-z/lat_scale-gt[3])/gt[5]-.5
jj,ii=np.meshgrid(np.clip(j,0,src.shape[0]-1.001),np.clip(i,0,src.shape[1]-1.001),indexing='ij')
ix,iz=ii.astype(int),jj.astype(int); fx,fz=ii-ix,jj-iz
src=np.where(np.isfinite(src)&(src>-25)&(src<1000),src,0)
sample=(1-fz)*((1-fx)*src[iz,ix]+fx*src[iz,ix+1])+fz*((1-fx)*src[iz+1,ix]+fx*src[iz+1,ix+1])
# Aircraft/cab/taxi mesh use the engine's flattened airport datum, not NAVD88.
# Blend into real elevation west of the airfield, avoiding floating runway decks.
threshold=np.interp(z,[-2400,-1400,-900,-550,250,850,1800],[-1700,-2000,-2200,-1950,-1770,-1350,-1230])
alpha=np.clip((threshold[:,None]-x[None,:])/400,0,1); alpha=alpha**2*(3-2*alpha)
sample=np.maximum(0,sample-3)*alpha
payload=np.round(sample*10).astype('<u2').tobytes()
info=dict(xMin=-3700,xMax=2300,zMin=-2400,zMax=1800,columns=len(x),rows=len(z),scale=.1,peakMeters=float(np.max(sample)),encoding='uint16le-base64')
(root/'src/airports/sfo/scenery/terrain/sfo-terrain.ts').write_text('// Generated with scripts/build-sfo-terrain.py; see SFO-TERRAIN.md.\n'+
 'export const SFO_ORTHO='+json.dumps(metadata,indent=2)+';\n'+
 'export const SFO_DEM='+json.dumps(info,indent=2)+';\n'+
 'const heights="'+base64.b64encode(payload).decode()+'";\n'+
 '''let decoded;
export function elevationAt(x,z){
 const m=SFO_DEM;
 if(x<m.xMin||x>m.xMax||z<m.zMin||z>m.zMax)return 0;
 if(!decoded){
  const bytes=Uint8Array.from(atob(heights),c=>c.charCodeAt(0));
  decoded=new DataView(bytes.buffer);
 }
 const u=(x-m.xMin)/(m.xMax-m.xMin)*(m.columns-1);
 const v=(z-m.zMin)/(m.zMax-m.zMin)*(m.rows-1);
 const i=Math.min(m.columns-2,Math.floor(u)),j=Math.min(m.rows-2,Math.floor(v));
 const h=(a,b)=>decoded.getUint16((b*m.columns+a)*2,true)*m.scale;
 return (1-(v-j))*((1-(u-i))*h(i,j)+(u-i)*h(i+1,j))+(v-j)*((1-(u-i))*h(i,j+1)+(u-i)*h(i+1,j+1));
}
''')
print(json.dumps({'images':metadata,'dem':info},indent=2))
