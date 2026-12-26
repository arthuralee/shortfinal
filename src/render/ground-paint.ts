import * as T from 'three';
import type { Point } from '../simulation/types.ts';

type Stop = [offset: number, opacity: number];

// Offsets are metres to the right of travel in the east/south world frame.
export class GroundPaint {
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  band(path: Point[], color: number, stops: Stop[]) {
    const points = path.filter(
      ([x, z], i) => !i || x !== path[i - 1][0] || z !== path[i - 1][1],
    );
    if (points.length < 2) return;
    const normals = points.slice(1).map(([x, z], i) => {
      const dx = x - points[i][0],
        dz = z - points[i][1];
      const length = Math.hypot(dx, dz);
      return [-dz / length, dx / length];
    });
    const closed =
      points[0][0] === points.at(-1)![0] && points[0][1] === points.at(-1)![1];
    const tint = new T.Color(color);
    const n = stops.length;
    for (const [i, [x, z]] of points.entries()) {
      const a = normals[i - 1] ?? (closed ? normals.at(-1)! : normals[0]);
      const b = normals[i] ?? (closed ? normals[0] : normals.at(-1)!);
      // Cap mitres at acute turns and very short apron spurs.
      const scale = Math.max(0.6, 1 + a[0] * b[0] + a[1] * b[1]);
      const nx = (a[0] + b[0]) / scale,
        nz = (a[1] + b[1]) / scale;
      for (let j = 0; j < n; j++) {
        const [offset, opacity] = stops[j];
        const k = this.positions.length / 3;
        this.positions.push(x + nx * offset, 0, z + nz * offset);
        this.colors.push(tint.r, tint.g, tint.b, opacity);
        if (i && j) this.indices.push(k - n - 1, k - n, k - 1, k - 1, k - n, k);
      }
    }
  }

  stripe(path: Point[], color: number, width: number, opacity = 1, offset = 0) {
    this.band(path, color, [
      [offset - width / 2, opacity],
      [offset + width / 2, opacity],
    ]);
  }

  mesh(name: string, height: number, order: number) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute(
      'position',
      new T.Float32BufferAttribute(this.positions, 3),
    );
    geometry.setAttribute(
      'color',
      new T.Float32BufferAttribute(this.colors, 4),
    );
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    const material = new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -0.25,
      polygonOffsetUnits: -1,
    });
    const mesh = new T.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.y = height;
    mesh.renderOrder = order;
    return mesh;
  }
}

export function reciprocal(label: string) {
  const match = /^(\d{1,2})([LCR]?)$/.exec(label);
  if (!match) return;
  const other = ((Number(match[1]) + 17) % 36) + 1;
  return (
    String(other).padStart(2, '0') +
    (match[2] === 'L' ? 'R' : match[2] === 'R' ? 'L' : match[2])
  );
}
