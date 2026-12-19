#!/usr/bin/env python3
"""Rebuild the SFO airfield overlay from the seven original chat PNGs."""
import argparse
from ast import literal_eval
from io import BytesIO
from pathlib import Path
import hashlib
import json
import re

import numpy as np
from PIL import Image, ImageCms, ImageDraw, ImageFilter
from scipy.ndimage import distance_transform_edt

ROOT = Path(__file__).resolve().parent.parent
SCALE = 1.1
X_MIN, Z_MIN = -2200, -1562
WIDTH, HEIGHT = 3550, 2820
SIZE = WIDTH, HEIGHT
BASE_CORNER = np.array([-3700, -2400])
BASE_SCALE = 1.6
BOUNDS = np.array([X_MIN, Z_MIN])
TERRAIN = ROOT / 'public' / 'terrain'
SCENERY = ROOT / 'src' / 'airports' / 'sfo' / 'scenery' / 'terrain'

# Source pixel centers to the original 1.6 m base mosaic. Fits use shared
# landmarks and the overlapping images. Hashes pin each transform to its PNG.
REGISTERED_IMAGES = (
    (
        "aeda42250511ce725b664b184abd08e5cc68c57939f7060012fa8d2a576940bd",
        ((0.68272508, -0.00091244, 1355.84619145),
         (-0.00036571, 0.68367448, 1630.78969265)),
    ),
    (
        "4429939a183fcd46fc6fc9f2f7a29fa52dbc1aae9c92f6e4b711357bf7a84eab",
        ((0.67031846, -0.0007382, 1754.57112835),
         (-0.00071391, 0.67116164, 541.32542431)),
    ),
    (
        "03efa3068e16fef89db8caec2f19ed7b1dce2534e3e4973c450f65944b2e8b9a",
        ((0.68970692, -0.00093975, 1544.37279346),
         (-0.00049692, 0.69153859, 1007.91960633)),
    ),
    (
        "867f7fb591edfc4a11d12ee412826d1d538505bb088e77df40064c3fa8c1d2b7",
        ((0.69172069, -0.00097649, 976.81124378),
         (-0.00036003, 0.69329766, 628.35634888)),
    ),
    (
        "1acf0d99bd1e032b8927dcf11390caeca200b60ff70075bbd4d4b1f36e7dd0f4",
        ((0.69843503, -0.00121051, 914.67538641),
         (-0.00041923, 0.70034171, 1106.4511592)),
    ),
    (
        "2923c904f32f6aecc6493e07154593e6e74661cc8ab1093c392848f3ec0e1589",
        ((0.64431444, -0.00118558, 937.82249284),
         (-0.0004506, 0.64604636, 1440.9203684)),
    ),
    (
        "df2fe8495d47ec0197609b6a85393c864d58c93d947bd84dd3c7eca85894444f",
        ((0.65231165, -0.0003269, 2201.53322235),
         (-0.00034721, 0.6533469, 1317.2068037)),
    ),
)


def smoothstep(values):
    values = values.clip(0, 1)
    return values**2 * (3 - 2 * values)


def distance_inside(mask):
    return distance_transform_edt(np.pad(mask, 1))[1:-1, 1:-1] * SCALE


def stitch(source_directory):
    accumulated_rgb = np.zeros((HEIGHT, WIDTH, 3), dtype=np.float32)
    total_weight = np.zeros((HEIGHT, WIDTH), dtype=np.float32)

    for index, (expected_hash, transform) in enumerate(REGISTERED_IMAGES, 1):
        path = source_directory / f'sfo-{index}.png'
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != expected_hash:
            raise ValueError(f'{path} does not match the PNG used for alignment')

        matrix = np.array(transform)
        # Registration uses pixel centers while Pillow transforms pixel edges.
        affine = matrix[:, :2] * BASE_SCALE / SCALE
        translation = (
            (BASE_SCALE * (matrix[:, 2] + .5) + BASE_CORNER - BOUNDS) / SCALE
            - affine @ np.full(2, .5)
        )
        inverse = np.linalg.inv(affine)
        coefficients = np.column_stack((inverse, -inverse @ translation)).ravel()
        with Image.open(BytesIO(raw)) as original:
            srgb = ImageCms.profileToProfile(
                original.convert('RGB'),
                BytesIO(original.info['icc_profile']),
                ImageCms.createProfile('sRGB'),
            )
            pixels = srgb.transform(SIZE, Image.Transform.AFFINE, coefficients, Image.Resampling.BICUBIC)
            footprint = Image.new('L', original.size, 255).transform(SIZE, Image.Transform.AFFINE, coefficients)

        weight = smoothstep(distance_inside(np.asarray(footprint) > 0) / 48).astype(np.float32)
        accumulated_rgb += np.asarray(pixels, dtype=np.float32) * weight[:, :, None]
        total_weight += weight

    pixels = np.round(accumulated_rgb / np.maximum(total_weight[:, :, None], 1e-7))
    return pixels.clip(0, 255).astype(np.uint8), total_weight > 0


def airfield_alpha(coverage):
    pavement_source = (SCENERY / 'sfo-pavement.ts').read_text()
    airport_source = (SCENERY.parents[1] / 'airport.ts').read_text()
    taxiways = literal_eval(pavement_source.split('SFO_TAXI_PAVEMENT=', 1)[1].split(';', 1)[0])
    aprons = literal_eval(pavement_source.split('SFO_APRON_PAVEMENT=', 1)[1].split(';', 1)[0])
    runways = re.findall(
        r"'(\w+)': \{ start: (\[[^\]]+\]), end: (\[[^\]]+\]), width: (\d+) \}",
        airport_source,
    )
    if len(runways) != 4:
        raise ValueError('Expected four runway pavements in the SFO airport definition')

    def raster(point):
        return (point[0] - X_MIN) / SCALE, (point[1] - Z_MIN) / SCALE

    mask = Image.new('L', SIZE)
    brush = ImageDraw.Draw(mask)
    for outer, *holes in taxiways + aprons:
        brush.polygon([raster(point) for point in outer], fill=255)
        for hole in holes:
            brush.polygon([raster(point) for point in hole], fill=0)
    for _, start, end, width in runways:
        brush.line([raster(json.loads(start)), raster(json.loads(end))], fill=255, width=round(int(width) / SCALE))

    distance_from_pavement = distance_transform_edt(np.asarray(mask) == 0) * SCALE
    airfield = 1 - smoothstep((distance_from_pavement - 42) / 108)
    footprint = smoothstep(distance_inside(coverage) / 85)
    return np.round(255 * airfield * footprint).astype(np.uint8)


def match_base_edges(mosaic, coverage, alpha, x_max, z_max):
    base = Image.new('RGB', (3750, 2625))
    for index, name in enumerate(('sfo-northwest', 'sfo-airfield')):
        with Image.open(TERRAIN / f'{name}.webp') as tile:
            base.paste(tile, (1875 * index, 0))
    corner = (np.array([x_max, z_max]) - BASE_CORNER) / BASE_SCALE
    box = (*((BOUNDS - BASE_CORNER) / BASE_SCALE), *corner)
    base = base.resize(SIZE, Image.Resampling.BICUBIC, box=box)

    def low_frequency(image):
        return np.asarray(image.filter(ImageFilter.GaussianBlur(30))).astype(np.int16)

    # Apply color matching in the feather to preserve the new pavement colors.
    opacity = alpha.astype(np.float32) / 255
    edge_weight = np.minimum(opacity * 3, 1) * (1 - opacity)
    filled = Image.fromarray(np.where(coverage[:, :, None], mosaic, np.asarray(base)))
    delta = (low_frequency(base) - low_frequency(filled)).clip(-35, 35)
    rgb = np.round(mosaic + edge_weight[:, :, None] * delta).clip(0, 255).astype(np.uint8)
    result = Image.fromarray(rgb)
    result.putalpha(Image.fromarray(alpha))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source_directory', type=Path, help='Directory containing sfo-1.png through sfo-7.png')
    args = parser.parse_args()

    x_max = round(X_MIN + WIDTH * SCALE)
    z_max = round(Z_MIN + HEIGHT * SCALE)
    mosaic, coverage = stitch(args.source_directory)
    alpha = airfield_alpha(coverage)
    overlay = match_base_edges(mosaic, coverage, alpha, x_max, z_max)
    target = TERRAIN / 'sfo-airfield-update.webp'
    overlay.save(target, quality=86, alpha_quality=88, method=6)
    data = target.read_bytes()
    record = dict(
        url=f'/terrain/{target.name}', xMin=X_MIN, xMax=x_max, zMin=Z_MIN, zMax=z_max,
        width=WIDTH, height=HEIGHT, metersPerTexel=SCALE, embeddedAlpha=True,
        bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
    )
    body = ''.join(
        f'  {key}: {value!r},\n' if isinstance(value, str) else f'  {key}: {json.dumps(value)},\n'
        for key, value in record.items()
    )
    (SCENERY / 'sfo-airfield-update.ts').write_text(
        '// Generated by scripts/build-sfo-airfield-update.py.\n'
        f'export const SFO_AIRFIELD_UPDATE = {{\n{body}}};\n'
    )


if __name__ == '__main__':
    main()
