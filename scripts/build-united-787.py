"""Original 787-9 exterior mesh for Short Final. Blender 4.3+: blender -b -P scripts/build-united-787.py -- output.glb.
Geometry informed by Boeing 787 Airplane Characteristics for Airport Planning, §2.2.2; original artwork."""
import math, os, sys, pathlib, shutil, subprocess, tempfile
import bpy
from mathutils import Vector
from math import sin, cos, pi, sqrt
bpy.ops.wm.read_factory_settings(use_empty=True)
def material(name,color,rough=.48,metal=0):
    def lin(c):return ((c+.055)/1.055)**2.4 if c>.04045 else c/12.92
    rgb=[lin(int(color[i:i+2],16)/255) for i in (0,2,4)]
    m=bpy.data.materials.new(name);m.use_nodes=True
    b=m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value=(*rgb,1)
    b.inputs['Roughness'].default_value=rough
    b.inputs['Metallic'].default_value=metal
    return m
white=material('Pearl white fuselage','f5f7fc',.37)
belly=material('United Light Gray belly','c5cbd3')
stripe=material('Evo Blue sweep','165abd',.37)
blue=material('United Evo Blue','1260bd',.36)
navy=material('United titles','132e5b',.47)
globe=material('United tail globe','62b7f0',.42)
wing=material('Composite wing finish','c6ccd4',.45)
seam=material('Control surface gap','747f8e',.69)
metal=material('Intake polished metal','afb9bd',.27,.65)
glass=material('Blue gray cockpit glazing','203647',.24,.29)
gasket=material('Windshield seals and cabin glazing','323941',.47)
gray=material('Pressure seals','9ca7ae')
dark=material('Inlet and exhaust gas path','22282e',.72)
fan=material('Titanium fan blades','505a60',.47,.48)
rubber=material('Tire tread rubber','202327',.87)
steel=material('Strut steel','a3aab5',.43,.48)
black=material('Black hardware','181c21',.52)
red=material('Port navigation lens','dc1d36',.36)
green=material('Starboard navigation lens','27bf66',.36)
def mesh(name,vs,fs,mats,ids=None,smooth=True):
    d=bpy.data.meshes.new(name);d.from_pydata(vs,[],fs);d.update()
    o=bpy.data.objects.new(name,d);bpy.context.collection.objects.link(o)
    for m in mats:d.materials.append(m)
    for i,p in enumerate(d.polygons):
        p.use_smooth=smooth
        if ids:p.material_index=ids[i]
    return o
def segments(knots,q):
    for a,b in zip(knots,knots[1:]):
        if a[0]<=q<=b[0]:
            r=(q-a[0])/(b[0]-a[0]);return tuple(x+(y-x)*r for x,y in zip(a[1:],b[1:]))
    return tuple(knots[0 if q<knots[0][0] else -1][1:])
def paired_strip(name,pts,thickness,mat):
    # Broader surfaces keep textured markings visible at tower scale.
    return mesh(name,[v for a,b in pts for v in (a,b)],[(i,i+1,i+3,i+2) for i in range(0,2*len(pts)-2,2)],[mat],smooth=False)
def ribbons(name,paths,width,mat):
    vs=[];fs=[]
    for path in paths:
        if len(path)<2:continue
        i=len(vs);prev=None
        for j,p in enumerate(path):
            p=Vector(p);prev=Vector(path[max(j-1,0)]);nxt=Vector(path[min(j+1,len(path)-1)])
            D=(nxt-prev).normalized()
            k=D.cross(Vector((0,1,0))).normalized()*width/2
            vs.extend([p-k,p+k])
        fs.extend((j,j+1,j+3,j+2) for j in range(i,len(vs)-2,2))
    return mesh(name,vs,fs,[mat],smooth=False)
# station, half width, half height, centerline elevation (metres)
body=[(-31.405,.013,.019,6.83),(-30.95,.32,.22,6.77),(-29.7,.86,.57,6.65),(-28.0,1.29,.95,6.53),(-25.8,1.91,1.48,6.42),(-23,2.41,2.04,6.28),(-19,2.80,2.61,6.10),(-14,2.89,2.94,6.03),(19.2,2.89,2.94,6.03),(22.5,2.8,2.82,6.04),(25.0,2.48,2.53,6.08),(27.18,1.98,2.10,6.02),(29.0,1.49,1.59,5.93),(30.28,.94,.99,5.72),(31.02,.43,.41,5.52),(31.405,.013,.013,5.42)]
def bpoint(x,a,pad=0):
    w,h,z=segments(body,x);return (x,(w+pad)*sin(a),z+(h+pad)*cos(a))
def side(x,z,s,pad=.023):
    w,h,c=segments(body,x);a=math.acos(max(-.995,min(.995,(z-c)/h)))
    return bpoint(x,a*s,pad)
def ring_obj(name,rings,mat,choose=None,caps=True):
    n=len(rings[0]);vs=[v for r in rings for v in r]
    fs=[];ids=[]
    for j in range(len(rings)-1):
        for k in range(n):
            m=(k+1)%n;fs.append((j*n+m,j*n+k,(j+1)*n+k,(j+1)*n+m))
            if choose:ids.append(choose(j,k))
    if caps:
        fs+=[tuple(range(n)),tuple((len(rings)-1)*n+k for k in reversed(range(n)))]
        if choose:ids.extend((0,0))
    return mesh(name,vs,fs,mat,ids)
def bands(x):
    # Paint follows the Evo Blue's lifted nose and tail rather than a straight decal.
    _,h,c=segments(body,x)
    s=4.64+.76*math.exp(-(x-29)**2/49)+.68*math.exp(-(x+29)**2/53)
    a=math.acos(max(-.99,min(.99,(s-c)/h)))
    return a,min(pi-.005,a+min(.22,.10/max(h,.16)))
xs=sorted(set([t[0] for t in body]+[-31.405+62.81*i/65 for i in range(66)]))
fn=20; mids=2; lower=10; n=2*(fn+mids+lower)
def angles(x):
    a,b=bands(x)
    l=[a*i/fn for i in range(fn)]+[a+(b-a)*i/mids for i in range(mids)]+[b+(pi-b)*i/lower for i in range(lower+1)]
    return l+[2*pi-p for p in l[-2:0:-1]]
def body_color(j,k):
    k=min(k,n-k-1);return 0 if k<fn else 1 if k<fn+mids else 2
ring_obj('787-9 continuous composite pressure shell',[[bpoint(x,a) for a in angles(x)] for x in xs],[white,stripe,belly],body_color)
# Separate fitted cockpit panes, with a visible dark gasket around each one.
def patch(name,pts,s,m,pad=.026):
    vs=[side(x,z,s,pad) for x,z in pts]
    fs=[tuple(range(len(vs))) if s<0 else tuple(reversed(range(len(vs))))]
    return mesh(name,vs,fs,[m],smooth=False)
for s in (-1,1):
    window=[[(29.96,6.11),(29.2,6.83),(28.52,7.02),(28.76,6.27)],
            [(28.64,6.28),(28.40,7.02),(27.10,7.47),(26.99,6.54)],
            [(26.86,6.55),(26.98,7.43),(25.68,7.65),(25.40,6.82)]]
    for pts in window:
        patch('Aerodynamic cockpit frame',pts,s,gasket,.025)
        x=sum(a[0] for a in pts)/4;z=sum(a[1] for a in pts)/4
        patch('Distinct cockpit glass pane',[(x+.89*(a-x),z+.77*(b-z)) for a,b in pts],s,glass,.046)
# Cabin windows and doors. Single mesh per material, not 100 draw calls.
def dots_grid(name,fspec,mat):
    vs=[];fs=[]
    for x,z,w,h,s in fspec:
        j=len(vs);vs.extend(side(x+w*cos(i*pi/4),z+h*sin(i*pi/4),s,.029) for i in range(8))
        fs.append(tuple(range(j,j+8)))
    return mesh(name,vs,fs,[mat],smooth=False)
doors=[-22.6,-11.4,7.85,21.45]
dots_grid('Individual cabin windows',[(x,6.64,.13,.18,s) for s in (-1,1) for k in range(55) if all(abs((x:=-20.8+k*.742)-p)>.63 for p in doors)],gasket)
paths=[]
for s in (-1,1):
    for x in doors:
        p=[(x-.46,5.11),(x-.55,5.24),(x-.55,6.91),(x-.44,7.08),(x+.43,7.08),(x+.55,6.92),(x+.55,5.24),(x+.46,5.11),(x-.46,5.11)]
        paths.append([side(xx,z,s,.033) for xx,z in p])
ribbons('Eight flush passenger door outlines',paths,.026,gray)
# United title is real fitted geometry; letters follow the curvature of the shell.
def titles():
    path=tempfile.TemporaryDirectory(prefix='shortfinal-787-mark-')
    icon=pathlib.Path(path.name)/'united-lettering.png'
    subprocess.run([shutil.which('python3'),'-c',
       "import sys; from PIL import Image,ImageFont,ImageDraw; "
       "m=Image.new('RGBA',(1350,240)); "
       "f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',138); "
       "ImageDraw.Draw(m).text((20,0),'U N I T E D',fill=(19,46,91,255),font=f); "
       "b=m.getbbox(); m=m.crop((b[0]-8,b[1]-8,b[2]+8,b[3]+8)); "
       "m.thumbnail((512,96),Image.Resampling.LANCZOS); m.save(sys.argv[1])",str(icon)],check=True)
    m=material('Conformal United wordmark','ffffff');m.surface_render_method='BLENDED'
    image=bpy.data.images.load(str(icon));image.pack()
    nt=m.node_tree;tex=nt.nodes.new('ShaderNodeTexImage');tex.image=image
    bs=nt.nodes.get('Principled BSDF')
    nt.links.new(tex.outputs['Color'],bs.inputs['Base Color'])
    nt.links.new(tex.outputs['Alpha'],bs.inputs['Alpha'])
    for s in (-1,1):
        vs=[];fs=[];uv=[];nx,nz=40,6
        for k in range(nz+1):
            for i in range(nx+1):
                u,v=i/nx,k/nz
                x=1.25+20.15*(u if s<0 else 1-u);z=7.01+1.42*v
                vs.append(side(x,z,s,.033));uv.append((u,v))
        for k in range(nz):
            for i in range(nx):
                a=k*(nx+1)+i
                f=(a,a+1,a+nx+2,a+nx+1);fs.append(f if s>0 else tuple(reversed(f)))
        o=mesh('United aircraft titles on conformal decal',vs,fs,[m])
        layer=o.data.uv_layers.new()
        for p in o.data.polygons:
            for idx in p.loop_indices:layer.data[idx].uv=uv[o.data.loops[idx].vertex_index]
    path.cleanup()
titles()
# Smooth wing sections: sweep, washout, raked tip, and dihedral.
def airfoil(t):
    return 5*.11*(.2969*sqrt(t)-.126*t-.352*t*t+.285*t**3-.1036*t**4)
foil=[(1-.5*(1-cos(pi*i/16)),1) for i in range(17)] + [(.5*(1-cos(pi*i/16)),-1) for i in range(1,16)]
def wingletset(name,profile,mat):
    for sign in (-1,1):
        rr=[]
        for y,le,te,z,tw in profile:
            if len(profile)>6:z=4.25+(z-4.25)*.74
            q=[(le+(te-le)*t,sign*y,z+tw*t+(le-te)*airfoil(t)*k) for t,k in foil]
            rr.append(q if sign<0 else list(reversed(q)))
        ring_obj(name+(' port' if sign<0 else ' starboard'),rr,[mat])
        paths=[]
        for row_a,row_b in zip(profile,profile[1:]):
            if 4<row_a[0]<24 and len(profile)>6:
                vals=[]
                for y,le,te,z,tw in [row_a,row_b]:
                    if len(profile)>6:z=4.25+(z-4.25)*.74
                    t=.77;vals.append((le+(te-le)*t,sign*y,z+tw*t+(le-te)*airfoil(t)+.015))
                paths.append(vals)
        if paths:ribbons(name+' controls',paths,.038,seam)
wingletset('Swept composite main wing',[(2.1,8.1,-7.0,4.25,.49),(3.3,6.7,-7.2,4.32,.44),(5.4,4.8,-7.5,4.50,.32),(8.5,2.0,-7.9,4.77,.27),(13.2,-1.5,-8.9,5.28,.20),(18.5,-4.8,-10,5.93,.11),(23.3,-8.4,-11.6,6.58,.10),(26.4,-11.2,-13.3,7.02,.04),(28.5,-13.1,-14.8,7.4,0),(30.06,-16.0,-16.28,7.75,0)],wing)
wingletset('Swept horizontal tailplane',[(.4,-20.9,-30.2,7.52,.20),(2.7,-22.0,-29.6,7.58,.11),(5.8,-24.0,-30.1,7.89,.09),(8.0,-26.05,-30.04,8.10,.04),(9.6,-27.6,-29.84,8.32,.00),(10.30,-29.01,-29.21,8.51,0)],wing)
finprofile=[(7.2,-18.0,-29.75,.52),(8.45,-19.9,-29.55,.46),(10.0,-21.8,-29.24,.40),(12.5,-24.05,-28.9,.31),(14.6,-25.74,-28.78,.24),(16.6,-27.08,-28.70,.14),(17.02,-27.43,-28.34,.046)]
def tailZ(x,z,s,pad=.014):
    le,te,t=segments(finprofile,z)
    c=max(.0005,min(.9995,(x-le)/(te-le)))
    return (x,(t*max(.035,airfoil(c)/.052)+pad)*s,z)
ring_obj('787 swept blue tail with rounded fin tips',[[tailZ(le+(te-le)*t,z,k,0) for t,k in foil] for z,le,te,_ in finprofile],[blue])
# Curved meridians and latitude strokes, tessellated and clipped on both sides.
for s in (-1,1):
    paths=[]
    def clipped(samples):
        path=[]
        for x,z in samples:
            le,te,_=segments(finprofile,z);valid=8.65<z<16.83 and te+.045<x<le-.065
            if valid:path.append(tailZ(x,z,s))
            elif path:
                if len(path)>1:paths.append(path)
                path=[]
        if len(path)>1:paths.append(path)
    for k in range(-2,3):
        clipped([(-25.25+k*.95-1.14*((z-12.9)/4.5)**2+.25*(z-12.85),z) for z in [8.5+.096*i for i in range(91)]])
    for k in range(5):
        clipped([(x,9.0+k*1.66+.056*(x+25.1)**2+.11*(x+25.1)) for x in [-30.1+.095*i for i in range(121)]])
    ribbons('Evo Blue globe meridians and parallels',paths,.117,globe)
# Blue cowls, chrome ring, fan blades and individual composite exhaust chevrons.
for sign in (-1,1):
    y=sign*9.83;z=3.56
    q=32
    outer=[(-5.10,1.52),(-4.65,1.67),(-3.86,1.81),(-2.22,1.99),(-.50,2.03),(1.85,1.99),(2.88,1.8),(3.17,1.72)]
    def eng(x,r,chev=0):
        return [(x+(chev if k%2 else 0),y+r*sin(2*pi*k/q),z+r*cos(2*pi*k/q)) for k in range(q)]
    ring_obj('Blue nacelle and serrated trailing edge',[eng(x,r,.23 if j==0 else 0) for j,(x,r) in enumerate(outer)],[blue],caps=False)
    ring_obj('Rounded polished inlet lip',[eng(x,r) for x,r in ((2.86,1.80),(3.13,1.73),(3.21,1.60),(3.12,1.54),(2.87,1.54))],[metal],caps=False)
    ring_obj('Deep open inlet duct',[eng(x,r) for x,r in ((2.89,1.54),(2.52,1.49),(1.96,1.47))],[dark],caps=False)
    vs=[];fs=[]
    for k in range(18):
        th=2*pi*k/18;i=len(vs)
        for x,r,dt in ((2.05,.31,.10),(2.05,.49,.28),(1.99,1.42,.155),(2.28,1.41,.013),(2.16,.67,-.033)):
            vs.append((x,y+r*sin(th+dt),z+r*cos(th+dt)))
        fs.append(tuple(range(i,i+5)))
    mesh('Eighteen swept fan blades',vs,fs,[fan],smooth=False)
    ring_obj('Conical spinner',[eng(x,r) for x,r in ((2.04,.35),(2.22,.35),(2.41,.24),(2.57,.09),(2.61,.007))],[black])
    ring_obj('Annular exhaust and turbine centrebody',[eng(x,r) for x,r in ((-5.37,.97),(-5.20,1.38),(-4.93,1.52))],[dark],caps=False)
    ring_obj('Exhaust plug',[eng(x,r) for x,r in ((-6.1,.12),(-5.81,.38),(-5.35,.82),(-4.98,.94))],[fan])
    ring_obj('Streamlined pylon', [[(x,y+yoff,h) for x,yoff,h in [(3.1,-w,4.18),(-4.65,-w,4.36),(-5.23,-w,5.45),(-1.6,-w,6.38),(2.2,-w,5.58)]] for w in (-.43,.43)],[wing])
# Gear packaged as a discrete scene node for flight visibility and a simulator-ready pivot.
bpy.ops.object.empty_add();gear=bpy.context.object;gear.name='landing-gear'
def rod(a,b,r,m,n='Strut and hydraulic linkage'):
    a,b=Vector(a),Vector(b);D=b-a
    bpy.ops.mesh.primitive_cylinder_add(vertices=14,radius=r,depth=D.length,location=(a+b)/2)
    obj=bpy.context.object;obj.rotation_mode='QUATERNION';obj.rotation_quaternion=D.to_track_quat('Z','Y');obj.data.materials.append(m);obj.parent=gear;obj.name=n
    for f in obj.data.polygons:f.use_smooth=len(f.vertices)==4
def wheel(x,y,r,w):
    # Lathe in the wheel's axle axis; shoulders are round, rims recessed.
    a=[(-w*.51,r*.70),(-w*.52,r*.89),(-w*.35,r),(.35*w,r),(.52*w,r*.89),(.51*w,r*.70)]
    rings=[[(x+R*sin(pi*2*k/18),y+d,r+R*cos(pi*2*k/18)) for k in range(18)] for d,R in a]
    o=ring_obj('Rounded tire',rings,[rubber]);o.parent=gear
    rod((x,y-w*.54,r),(x,y+w*.54,r),r*.54,steel,'Wheel hubs')
    rod((x,y-w*.56,r),(x,y+w*.56,r),r*.245,fan,'Hub centercaps')
for s in (-1,1):
    y=s*4.91;x=-1.7
    rod((x+.2,y-s*.55,4.35),(x,y,1.57),.23,fan)
    rod((x,y,1.75),(x-.15,y,.78),.17,steel)
    rod((x+2.4,y-s*.88,4.20),(x+.03,y,1.68),.10,steel)
    rod((x-.22,y+s*.18,.94),(x+.64,y+s*.18,2.33),.045,black,'Hydraulic hose')
    rod((x-.91,y,.70),(x+.89,y,.70),.19,fan,'Main truck frame')
    for dx in (-.83,.83):
        rod((x+dx,y-.67,.67),(x+dx,y+.67,.67),.105,steel,'Main truck axle')
        for r in (-.39,.39):wheel(x+dx,y+r,.67,.42)
x=23.0
rod((x-.13,0,3.72),(x,0,.91),.108,fan)
rod((x,0,1.05),(x+.1,0,.45),.078,steel)
rod((x-1.23,0,3.38),(x,0,1.04),.078,steel)
rod((x+.1,-.38,.46),(x+.1,.38,.46),.067,fan,'Nose axle')
for y in (-.178,.178):wheel(x+.1,y,.46,.24)
for s,m in ((-1,red),(1,green)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8,ring_count=4,radius=.12,location=(-16.09,s*29.93,6.86));bpy.context.object.data.materials.append(m)
    # Finite underside anti-collision shape; no runtime lighting dependencies.
# Merge fixed groups by primary material to keep draw count low while preserving gear hierarchy.
for parent in (None,gear):
    groups={}
    for o in bpy.context.scene.objects:
        if o.type=='MESH' and o.parent==parent:groups.setdefault(tuple(m.name for m in o.data.materials),[]).append(o)
    for names,objs in groups.items():
        if len(objs)<2:continue
        bpy.ops.object.select_all(action='DESELECT')
        for obj in objs:obj.select_set(True)
        bpy.context.view_layer.objects.active=objs[0];bpy.ops.object.join()
        bpy.context.object.name=names[0]+' geometry'
args=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
if len(args)>1 and args[1]=='--blend':bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('united-b787-editable.blend'))
out=os.path.abspath(args[0] if args else 'public-assets/models/united-b787.glb')
bpy.ops.export_scene.gltf(filepath=out,export_format='GLB',export_animations=False)
