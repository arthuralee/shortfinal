import { buildSigns, signLayout } from '../../../../render/taxi-signs.ts';
import { sceneryLines } from './sfo-paint.ts';
import { fieldBorders, standMarkings, signSite } from './borders.ts';
import { taxiLayout, paintTaxiways } from '../../../../render/taxi-markings.ts';
import * as T from 'three';
import type { Airport } from '../../../types.ts';
import { elevationAt } from './sfo-terrain.ts';
import { makeSfoSurfaceMaterial } from './sfo-surface.ts';
import { SFO_APRON_PAVEMENT, SFO_TAXI_PAVEMENT } from './sfo-pavement.ts';
import { SFO_SERVICE_APRON } from './sfo-service-apron.ts';
import { infields } from './sfo-infields.ts';
import { buildRunways } from './runways.ts';

function pave(
  scene: T.Scene,
  anisotropy: number,
  polygons: number[][][][],
  type: 'asphalt' | 'concrete' | 'infield',
) {
  const position: number[] = [],
    uv: number[] = [],
    index: number[] = [];
  for (const rings of polygons) {
    const [outline, ...holes] = rings.map((ring) =>
      ring.map(([x, z]) => new T.Vector2(x, -z)),
    );
    const offset = position.length / 3;
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(outline, holes)) {
      index.push(offset + a, offset + b, offset + c);
    }
    for (const { x, y } of [outline, ...holes].flat()) {
      position.push(
        x,
        Math.max(
          type === 'infield' ? -0.06 : 0.045,
          elevationAt(x, -y) - 0.245,
        ),
        -y,
      );
      uv.push(x, -y);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const pavement = new T.Mesh(
    geometry,
    makeSfoSurfaceMaterial(scene, type, anisotropy),
  );
  pavement.name = type;
  pavement.renderOrder = type === 'concrete' ? 0 : 1;
  scene.add(pavement);
}

export function buildPavement(
  scene: T.Scene,
  anisotropy: number,
  airport: Airport,
) {
  pave(
    scene,
    anisotropy,
    infields.map((ring) => [ring]),
    'infield',
  );
  pave(
    scene,
    anisotropy,
    [...SFO_APRON_PAVEMENT, ...SFO_SERVICE_APRON],
    'concrete',
  );
  pave(scene, anisotropy, SFO_TAXI_PAVEMENT, 'asphalt');
  buildRunways(scene, anisotropy, airport);
  const { paths, holds } = taxiLayout(airport, sceneryLines);
  scene.add(
    fieldBorders(airport),
    standMarkings(),
    ...paintTaxiways(paths, holds),
  );
  return buildSigns(
    scene,
    signLayout(airport, holds, signSite(airport)),
    holds,
  );
}
