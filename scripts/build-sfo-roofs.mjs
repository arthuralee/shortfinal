import { resolve } from 'node:path';
import {
  baseTiles,
  loadImage,
  rawImage,
  textures,
  worldCrop,
} from './sfo-imagery.mjs';

// The atlas spans x=-1940 to -660 and z=-350 to 930 at one metre per pixel.
const westBounds = [-1940, -350, -700, 930];
const eastBounds = [-700, -350, -660, 930];
const apronBounds = [-1540, -350, -345, 915];
const apronCrop = [-1540, -350, -660, 915];
const width = 1280;
const height = 1280;
const westWidth = 1240;
const eastWidth = width - westWidth;
const apronWidth = 880;
const apronHeight = 1265;
const apronLeft = 400;

const [west, east, apron] = await Promise.all([
  ...baseTiles.map(([name]) => loadImage(resolve(textures, name + '.webp'))),
  loadImage(resolve(textures, 'sfo-detail-apron.webp'), true),
]);
const westPixels = worldCrop(
  west,
  baseTiles[0][1],
  westBounds,
  westWidth,
  height,
);
const eastPixels = worldCrop(
  east,
  baseTiles[1][1],
  eastBounds,
  eastWidth,
  height,
);
const apronPixels = worldCrop(
  apron,
  apronBounds,
  apronCrop,
  apronWidth,
  apronHeight,
);
const atlas = Buffer.alloc(width * height * 3);
for (let y = 0; y < height; y++) {
  westPixels.copy(
    atlas,
    y * width * 3,
    y * westWidth * 3,
    (y + 1) * westWidth * 3,
  );
  eastPixels.copy(
    atlas,
    (y * width + westWidth) * 3,
    y * eastWidth * 3,
    (y + 1) * eastWidth * 3,
  );
  if (y >= apronHeight) continue;
  for (let x = 0; x < apronWidth; x++) {
    const source = (y * apronWidth + x) * 4;
    const target = (y * width + apronLeft + x) * 3;
    const alpha = apronPixels[source + 3] / 255;
    for (let c = 0; c < 3; c++) {
      atlas[target + c] = Math.round(
        atlas[target + c] * (1 - alpha) + apronPixels[source + c] * alpha,
      );
    }
  }
}

// Keep the albedo variation while softening baked-in shadows and markings.
const neutral = [127, 130, 131];
for (let i = 0; i < atlas.length; i++)
  atlas[i] = Math.round(neutral[i % 3] * 0.56 + atlas[i] * 0.44);
await rawImage(atlas, width, height)
  .webp({ quality: 77, effort: 6 })
  .toFile(resolve(textures, 'sfo-terminal-roofs.webp'));
