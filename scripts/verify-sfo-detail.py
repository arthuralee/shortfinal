#!/usr/bin/env python3
"""Verify asset hashes, feather and alignment; render before/after crop plates."""
import hashlib, json, pathlib
import numpy as np
from scipy.ndimage import gaussian_filter
from scipy.signal import fftconvolve
from PIL import Image, ImageDraw
p=pathlib.Path(__file__).resolve().parent.parent
out=p/'public'/'terrain'
qa=p/'raw'/'detail';qa.mkdir(parents=True,exist_ok=True)
records=json.loads((p/'src/airports/sfo/scenery/terrain/sfo-detail.ts').read_text().split('SFO_DETAIL=')[1].rstrip(';\n'))
def crop_world(im,bounds,crop,sz):
 x0,z0,x1,z1=bounds;ax,az,bx,bz=crop
 cut=((ax-x0)/(x1-x0)*im.width,(az-z0)/(z1-z0)*im.height,(bx-x0)/(x1-x0)*im.width,(bz-z0)/(z1-z0)*im.height)
 return im.resize(sz,Image.Resampling.BICUBIC,box=cut)
features={
 'apron':(-1150,440,-840,710),
 'threshold':(960,440,1320,650),
 'intersection':(-340,-160,-20,90),
}
for d in records:
 a=out/pathlib.Path(d['url']).name
 assert a.stat().st_size==d['bytes'] and hashlib.sha256(a.read_bytes()).hexdigest()==d['sha256']
 im=Image.open(a);assert im.mode=='RGBA' and im.size==(d['width'],d['height'])
 A=np.array(im.getchannel('A'));assert max(A[0].max(),A[-1].max(),A[:,0].max(),A[:,-1].max())==0
 assert 0.62<(A==255).mean()<.91
 scope=a.stem.split('-')[-1];x0,z0,x1,z1=d['xMin'],d['zMin'],d['xMax'],d['zMax']
 b=features[scope]; dims=(700,round(700*(b[3]-b[1])/(b[2]-b[0])))
 new=crop_world(im,(x0,z0,x1,z1),b,dims)
 side='northwest' if b[2]<=-700 else 'airfield'
 old=crop_world(Image.open(out/('sfo-'+side+'.webp')),( -3700 if side=='northwest' else -700,-2400,-700 if side=='northwest' else 2300,1800),b,dims)
 updated=old.convert('RGBA');updated.alpha_composite(new);updated=updated.convert('RGB')
 # Align common spatial frequency band; raw nearest-pixel sums are sensitive
 # to contrast, different sampling kernels and baked shadows.
 def bands(i):
  a=np.array(i.convert('L'),dtype=float)
  return gaussian_filter(a,2.)-gaussian_filter(a,11.)
 x,y=bands(old),bands(updated)
 rho=fftconvolve(x,y[::-1,::-1],mode='full')
 i,j=np.unravel_index(rho.argmax(),rho.shape)
 mx=(j-x.shape[1]+1)*(b[2]-b[0])/dims[0];mz=(i-x.shape[0]+1)*(b[3]-b[1])/dims[1]
 assert abs(mx)<2.5 and abs(mz)<2.5,(scope,mx,mz)
 sheet=Image.new('RGB',(2*dims[0]+8,dims[1]+26),(22,26,30));sheet.paste(old,(0,26));sheet.paste(updated,(dims[0]+8,26))
 draw=ImageDraw.Draw(sheet);draw.text((8,7),'BEFORE: 1.6 m sampling',fill='white');draw.text((dims[0]+16,7),'AFTER: 0.75 m output; same USGS mosaic', fill='white')
 sheet.save(qa/(scope+'-before-after.jpg'),quality=92)
 print(scope,'alignment shift (meters)',round(mx,2),round(mz,2),'verified bytes',d['bytes'])
