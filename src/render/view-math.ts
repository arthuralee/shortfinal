export const TOWER_ZOOM = Object.freeze({ min: 0.5, max: 8 });
export const RADAR_ZOOM = Object.freeze({ min: 0.5, max: 12 });

type ScreenPoint = [number, number];
type RadarBounds = {
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
  rotation?: number;
};
export const clampViewZoom = (
  zoom: number,
  range: { min: number; max: number },
) => Math.max(range.min, Math.min(range.max, zoom));

export function radarAxes(rotation: number) {
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  return (x: number, z: number): ScreenPoint => [
    x * cos - z * sin,
    x * sin + z * cos,
  ];
}

// Bounds are in scope axes (+x east and +z south for the north-up air scope).
export function radarProjection(
  w: number,
  h: number,
  bounds: RadarBounds,
  { zoom = 1, dx = 0, dy = 0 } = {},
) {
  const margin = Math.min(10, Math.min(w, h) * 0.1);
  const cx = (bounds.xMin + bounds.xMax) / 2,
    cz = (bounds.zMin + bounds.zMax) / 2;
  const scale =
    Math.min(
      (w - margin * 2) / (bounds.xMax - bounds.xMin),
      (h - margin * 2) / (bounds.zMax - bounds.zMin),
    ) * zoom;
  const ox = w * (0.5 + dx),
    oy = h * (0.5 + dy);
  const sx = (x: number) => ox + (x - cx) * scale;
  const sz = (z: number) => oy + (z - cz) * scale;
  const rotation = bounds.rotation ?? 0;
  const axes = radarAxes(rotation);
  return {
    sx,
    sz,
    scale,
    rotation,
    project(x: number, z: number): ScreenPoint {
      const [u, v] = axes(x, z);
      return [sx(u), sz(v)];
    },
  };
}

// The cab is a ring of fixed, slightly flared mullions around the viewer.
// Project both ends with the same camera used for the scenery; a pan rotates
// continuous world bearings through the view rather than translating a HUD.
export function cabMullions({
  w,
  h,
  heading,
  tilt = 0,
  focal,
  cx = w / 2,
  cy = h / 2,
}: {
  w: number;
  h: number;
  heading: number;
  tilt?: number;
  focal: number;
  cx?: number;
  cy?: number;
}) {
  const cos = Math.cos(tilt),
    sin = Math.sin(tilt),
    out: ScreenPoint[][] = [];
  const levels = [
    { y: 11, r: 7.5 },
    { y: -11, r: 8.1 },
  ];
  for (let i = 0; i < 10; i++) {
    const a = 0.035 + (i * Math.PI) / 5 - heading;
    if (Math.cos(a) < 0.16) continue;
    const project = (
      angle: number,
      { y, r }: (typeof levels)[number],
    ): ScreenPoint | null => {
      const x = r * Math.sin(angle),
        z = r * Math.cos(angle);
      const depth = z * cos + y * sin;
      if (depth < 0.15) return null;
      return [
        cx + (focal * x) / depth,
        cy - (focal * (y * cos - z * sin)) / depth,
      ];
    };
    const projected = [
      project(a - 0.009, levels[0]),
      project(a + 0.009, levels[0]),
      project(a + 0.009, levels[1]),
      project(a - 0.009, levels[1]),
    ];
    // Clip a post if one end falls behind the pitched camera's near plane.
    // Extending that end outside the screen preserves a continuous silhouette.
    let points = projected.filter((p) => p !== null);
    if (points.length !== projected.length) {
      const edge = (
        angle: number,
        level: (typeof levels)[number],
      ): ScreenPoint => {
        const p = project(angle, level);
        if (p) return p;
        const z = level.r * Math.cos(angle),
          x = level.r * Math.sin(angle),
          near = 0.15;
        const y = (near - z * cos) / sin;
        return [
          cx + (focal * x) / near,
          cy - (focal * (y * cos - z * sin)) / near,
        ];
      };
      points = [
        edge(a - 0.009, levels[0]),
        edge(a + 0.009, levels[0]),
        edge(a + 0.009, levels[1]),
        edge(a - 0.009, levels[1]),
      ];
    }
    if (
      Math.min(...points.map((p) => p[0])) > w + 8 ||
      Math.max(...points.map((p) => p[0])) < -8
    )
      continue;
    out.push(points);
  }
  return out;
}

// Place each corner where its mullion meets the sill. The shoulders drop to
// the panel tops at the sides, so posts can enter and leave without a jump.
export function cabSill(
  posts: ScreenPoint[][],
  width: number,
  top: number,
  rise: number,
): ScreenPoint[] {
  const left = width * 0.22;
  const right = width - left;
  const corners: ScreenPoint[] = [];
  for (const [a, b, c, d] of posts) {
    const upperX = (a[0] + b[0]) / 2;
    const upperY = (a[1] + b[1]) / 2;
    const lowerX = (c[0] + d[0]) / 2;
    const lowerY = (c[1] + d[1]) / 2;
    if (upperY === lowerY) continue;

    const slope = (lowerX - upperX) / (lowerY - upperY);
    const topX = upperX + (top - upperY) * slope;
    if (topX >= left && topX <= right) {
      corners.push([topX, 0]);
      continue;
    }

    const atLeft = topX < left;
    const shoulderX = atLeft ? left : right;
    const edgeX = atLeft ? 0 : width;
    const fraction = (topX - shoulderX) / (edgeX - shoulderX - rise * slope);
    if (fraction >= 0 && fraction <= 1) {
      corners.push([topX + fraction * rise * slope, fraction * rise]);
    }
  }
  corners.sort(([x], [nextX]) => x - nextX);
  return [[0, rise], ...corners, [width, rise]];
}
