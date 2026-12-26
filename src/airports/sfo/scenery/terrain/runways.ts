import * as T from 'three';
import type { Airport } from '../../../types.ts';
import type { Point } from '../../../../simulation/types.ts';
import { GroundPaint, reciprocal } from '../../../../render/ground-paint.ts';
import { makeSfoSurfaceMaterial } from './sfo-surface.ts';

function numberMark(label: string, [x, z]: Point, direction: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f6f4e8';
  ctx.textAlign = 'center';
  ctx.font = 'bold 152px sans-serif';
  ctx.fillText(label.replace(/^0/, '').replace(/[LRC]$/, ''), 64, 122, 120);
  ctx.fillText(label.match(/[LRC]$/)?.[0] ?? '', 64, 250, 69);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new T.Mesh(
    new T.PlaneGeometry(19, 44),
    new T.MeshStandardMaterial({ map, transparent: true, depthWrite: false }),
  );
  mesh.position.set(x, 0.1, z);
  mesh.rotation.set(-Math.PI / 2, 0, -direction + Math.PI / 2);
  mesh.renderOrder = 3;
  return mesh;
}

export function buildRunways(
  scene: T.Scene,
  anisotropy: number,
  airport: Airport,
) {
  const paint = new GroundPaint();
  const white = 0xf3f0de;
  for (const [
    id,
    {
      start: [x, z],
      end: [a, b],
      width = 45,
    },
  ] of Object.entries(airport.pavements)) {
    const length = Math.hypot(a - x, b - z);
    const ux = (a - x) / length,
      uz = (b - z) / length;
    const angle = Math.atan2(uz, ux);
    const at = (along: number, across = 0): Point => [
      x + ux * along - uz * across,
      z + uz * along + ux * across,
    ];
    const surface = new T.Mesh(
      new T.PlaneGeometry(length, width),
      makeSfoSurfaceMaterial(
        scene,
        'runway',
        anisotropy,
        new T.Vector2(length, width),
      ),
    );
    surface.position.set((x + a) / 2, 0.065, (z + b) / 2);
    surface.rotation.set(-Math.PI / 2, 0, -angle);
    surface.renderOrder = 1.5;
    surface.name = 'Runway ' + id;
    scene.add(surface);
    const directions = Object.entries(airport.directions).filter(
      ([, d]) => d.pavement === id,
    );
    const ends = directions.map(([label, d]) => ({
      label,
      reverse: !!d.reverse,
      offset: d.layout?.threshold ?? airport.layout.threshold,
    }));
    if (ends.length === 1) {
      const label = reciprocal(ends[0].label);
      if (label) ends.push({ label, reverse: !ends[0].reverse, offset: 0 });
    }
    for (const { label, reverse, offset } of ends) {
      const sign = reverse ? 1 : -1;
      const threshold = reverse ? offset : length - offset;
      const end = (d: number, side = 0) => at(threshold + sign * d, side);
      scene.add(numberMark(label, end(69), angle + (reverse ? Math.PI : 0)));
      for (const side of [-1, 1]) {
        for (let k = 3; k < width / 2 - 1; k += 3.5)
          paint.stripe(
            [end(6, k * side), end(36, k * side)],
            white,
            1.75,
            0.94,
          );
        paint.stripe(
          [end(300, side * 12), end(345, side * 12)],
          white,
          5.5,
          0.9,
        );
        for (let q = 150; q < length / 2 - offset - 60 && q <= 900; q += 150) {
          if (q === 300) continue;
          for (let j = 0; j < Math.ceil((1050 - q) / 300); j++)
            paint.stripe(
              [end(q, side * (10 + j * 3)), end(q + 22, side * (10 + j * 3))],
              white,
              1.75,
              0.85,
            );
        }
      }
      for (let q = 60; q < offset - 15; q += 60)
        paint.stripe(
          [end(-q + 13, -3), end(-q + 24), end(-q + 13, 3)],
          white,
          1.1,
        );
    }
    const from = ends.find((e) => e.reverse)?.offset ?? 0;
    const to = length - (ends.find((e) => !e.reverse)?.offset ?? 0);
    for (let q = from + 112; q < to - 140; q += 62)
      paint.stripe([at(q), at(q + 36)], white, 0.95);
    for (const side of [-1, 1])
      paint.stripe(
        [at(0), at(length)],
        white,
        0.93,
        0.86,
        side * (width / 2 - 1.5),
      );
  }
  scene.add(paint.mesh('Runway paint', 0.095, 3));
}
