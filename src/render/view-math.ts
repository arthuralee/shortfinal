export const TOWER_ZOOM = Object.freeze({ min: 0.5, max: 8 });
export const RADAR_ZOOM = Object.freeze({ min: 0.5, max: 12 });

type ScreenPoint = [number, number];
export const BROOKHAVEN_RADAR_BOUNDS = Object.freeze({
  xMin: -1140,
  xMax: 4900,
  zMin: -400,
  zMax: 520,
});
export const clampViewZoom = (zoom, range) =>
  Math.max(range.min, Math.min(range.max, zoom));
// A true plan view, with +x east and +z south. Fit the whole area at 1x;
// letterbox an unusually tall or wide scope rather than stretching runways.
export function radarProjection(
  w,
  h,
  bounds,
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
  return { sx: (x) => ox + (x - cx) * scale, sz: (z) => oy + (z - cz) * scale };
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
    // A post is either fully on the near side or fully behind the viewer.
    if (Math.cos(a) < 0.16) continue;
    const project = (angle, { y, r }): ScreenPoint | null => {
      const x = r * Math.sin(angle),
        z = r * Math.cos(angle);
      const depth = z * cos + y * sin;
      if (depth < 0.15) return null;
      return [
        cx + (focal * x) / depth,
        cy - (focal * (y * cos - z * sin)) / depth,
      ];
    };
    let points = [
      project(a - 0.009, levels[0]),
      project(a + 0.009, levels[0]),
      project(a + 0.009, levels[1]),
      project(a - 0.009, levels[1]),
    ];
    // Clip a post if one end falls behind the pitched camera's near plane.
    // Extending that end outside the screen preserves a continuous silhouette.
    if (points.some((p) => !p)) {
      const edge = (angle, level): ScreenPoint => {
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
