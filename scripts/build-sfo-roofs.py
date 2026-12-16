"""Build the georeferenced roof atlas from the already credited SFO NAIP imagery."""
from pathlib import Path
from PIL import Image

folder = Path(__file__).resolve().parents[1] / 'public-assets' / 'terrain'
# Coordinate rect and resolution match SFO_ROOF below (world x east, z south).
size = (1280, 1280)
extent = (-1940, -660, -350, 930)

def project(name, bounds, mode):
    image = Image.open(folder / name).convert(mode)
    x0, x1, z0, z1 = bounds
    l, r, t, b = extent
    sx, sy = image.width / (x1-x0), image.height / (z1-z0)
    return image.transform(size, Image.Transform.AFFINE,
                           (sx,0,(l-x0)*sx,0,sy,(t-z0)*sy),
                           resample=Image.Resampling.BICUBIC)

west = project('sfo-northwest.webp', (-3700,-700,-2400,1800), 'RGB')
east = project('sfo-airfield.webp', (-700,2300,-2400,1800), 'RGB')
west.paste(east.crop((1240,0,1280,1280)), (1240,0))
apron = project('sfo-detail-apron.webp', (-1540,-345,-350,915), 'RGBA')
west.paste(apron, (0,0), apron)
# Aerial shadows and apron edges should not read as dark paint on elevated roofs.
# Preserve photographed variation, but limit its contrast like an albedo map.
west = Image.blend(Image.new('RGB', size, (127,130,131)), west, 0.44)
west.save(folder / 'sfo-terminal-roofs.webp', quality=77, method=6)
