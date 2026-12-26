import * as T from 'three';
import type { Airport } from '../airports/types.ts';
import type { Point } from '../simulation/types.ts';
import { axes, distance, type HoldMark } from './taxi-markings.ts';

type Board = {
  axis: ReturnType<typeof axes>;
  position: Point;
  label: string;
  location?: string;
  mandatory: boolean;
};

function directions(airport: Airport) {
  const network = airport.ground;
  if (!network) return [];
  const boards: Board[] = [];
  for (const [id, turns] of Object.entries(network.turns)) {
    const location = network.taxiways?.[id]?.at(-1);
    if (!location || network.crossings?.[id]) continue;
    const path = network.segments[id];
    const end = path.at(-1)!;
    const start = path.findLast((p) => distance(p, end) > 12);
    if (!start) continue;
    const approach = axes(start, end);
    const axis = axes(end, approach.point(distance(start, end) + 1));
    for (const turn of turns) {
      const name = network.taxiways?.[turn]?.[0];
      if (!name || name === location) continue;
      const next = network.segments[turn].find((p) => distance(p, end) > 5);
      if (!next) continue;
      const exit = axes(end, next);
      const cross = axis.dx * exit.dz - axis.dz * exit.dx;
      if (Math.abs(cross) < 0.28) continue;
      const label = cross < 0 ? '← ' + name : name + ' →';
      boards.push({
        position: axis.point(-23),
        axis,
        location,
        label,
        mandatory: false,
      });
      break;
    }
  }
  return boards;
}

export function signLayout(
  airport: Airport,
  holds: HoldMark[],
  clear: (p: Point) => boolean,
) {
  const boards: Board[] = [];
  const mandatory = holds.map((axis) => ({
    axis,
    position: axis.origin,
    label: axis.legend,
    location: axis.taxiway,
    mandatory: true,
  }));
  for (const plan of [...mandatory, ...directions(airport)]) {
    const { axis, position } = plan;
    const along = -distance(position, axis.origin);
    for (const offset of [-16, -19, -22, -25, 16, 19, 22, 25]) {
      const site = axis.point(along, offset);
      if (boards.some((b) => distance(site, b.position) < 10)) continue;
      if (![-2.5, 0, 2.5].every((d) => clear(axis.point(along, offset + d))))
        continue;
      boards.push({ ...plan, position: site });
      break;
    }
  }
  return boards;
}

type Corner = [number, number, number];
const cellW = 256,
  cellH = 64,
  columns = 4;
function face(
  ctx: CanvasRenderingContext2D,
  label: string,
  mandatory: boolean,
  location?: string,
) {
  const margin = location ? 73 : 0;
  ctx.fillStyle = '#131312';
  ctx.fillRect(0, 0, cellW, cellH);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = 'bold 44px Arial,sans-serif';
  if (location) {
    ctx.strokeStyle = ctx.fillStyle = '#ffcf19';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, margin - 8, cellH - 8);
    ctx.fillText(location, margin / 2, 34, margin - 15);
  }
  ctx.fillStyle = mandatory ? '#cb170e' : '#ffce15';
  ctx.fillRect(margin + 2, 2, cellW - margin - 4, cellH - 4);
  ctx.fillStyle = mandatory ? '#fffdf6' : '#110e09';
  ctx.fillText(label, (cellW + margin) / 2, 34, cellW - margin - 16);
}

export function buildSigns(scene: T.Scene, boards: Board[], holds: HoldMark[]) {
  const canvas = document.createElement('canvas');
  canvas.width = columns * cellW;
  canvas.height = cellH * Math.ceil((boards.length + holds.length) / columns);
  const ctx = canvas.getContext('2d')!;
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const bodies = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshStandardMaterial({ color: 0x24221d }),
    boards.length * 3,
  );
  bodies.name = 'Taxi sign housings';
  let tile = 0;
  function panels(name: string) {
    const vertices: number[] = [],
      uv: number[] = [],
      indices: number[] = [];
    function quad(
      corners: Corner[],
      label: string,
      mandatory: boolean,
      location?: string,
    ) {
      const x = (tile % columns) * cellW,
        y = Math.floor(tile / columns) * cellH;
      tile++;
      ctx.save();
      ctx.translate(x, y);
      face(ctx, label, mandatory, location);
      ctx.restore();
      const index = vertices.length / 3;
      for (const [i, p] of corners.entries()) {
        vertices.push(...p);
        uv.push(
          (x + (i % 2 ? cellW - 1 : 1)) / canvas.width,
          1 - (y + (i < 2 ? cellH - 1 : 1)) / canvas.height,
        );
      }
      indices.push(
        index,
        index + 1,
        index + 2,
        index + 2,
        index + 1,
        index + 3,
      );
    }
    function mesh() {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute(
        'position',
        new T.Float32BufferAttribute(vertices, 3),
      );
      geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const material = new T.MeshStandardMaterial({
        map: texture,
        emissiveMap: texture,
        emissive: 0xffffff,
        emissiveIntensity: 0,
      });
      const result = new T.Mesh(geometry, material);
      result.name = name;
      scene.add(result);
      return result;
    }
    return { quad, mesh };
  }
  const faces = panels('Illuminated taxi signs');
  const stamps = panels('Surface runway identifiers');
  for (const [
    i,
    {
      axis,
      position: [x, z],
      location,
      label,
      mandatory,
    },
  ] of boards.entries()) {
    const { dx, dz } = axis;
    const width = mandatory ? 4.7 : 3.5;
    const place = (
      slot: number,
      right: number,
      y: number,
      w: number,
      h: number,
      d: number,
    ) => {
      const matrix = new T.Matrix4().makeRotationY(Math.atan2(-dx, -dz));
      matrix.scale(new T.Vector3(w, h, d));
      matrix.setPosition(x - dz * right, y, z + dx * right);
      bodies.setMatrixAt(i * 3 + slot, matrix);
    };
    place(0, 0, 1.05, width + 0.12, 1.26, 0.28);
    place(1, -width * 0.37, 0.22, 0.14, 0.45, 0.14);
    place(2, width * 0.37, 0.22, 0.14, 0.45, 0.14);
    const corner = (side: number, y: number): Corner => [
      x - dx * 0.16 - (dz * side * width) / 2,
      y,
      z - dz * 0.16 + (dx * side * width) / 2,
    ];
    faces.quad(
      [corner(-1, 0.47), corner(1, 0.47), corner(-1, 1.63), corner(1, 1.63)],
      label,
      mandatory,
      location,
    );
  }
  for (const { point, legend } of holds) {
    const corner = (along: number, side: number): Corner => {
      const [x, z] = point(along, side);
      return [x, 0.115, z];
    };
    stamps.quad(
      [corner(-9, -10), corner(-9, -2), corner(-3, -10), corner(-3, -2)],
      legend,
      true,
    );
  }
  scene.add(bodies);
  const lit = faces.mesh();
  const ground = stamps.mesh();
  return {
    update(daylight: number) {
      lit.material.emissiveIntensity = 0.08 + 0.65 * (1 - daylight);
    },
    dispose() {
      for (const mesh of [lit, ground, bodies]) {
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      bodies.dispose();
      texture.dispose();
    },
  };
}
