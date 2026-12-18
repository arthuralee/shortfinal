export const TOWER_ZOOM = Object.freeze({ min: 0.5, max: 8 });
export const RADAR_ZOOM = Object.freeze({ min: 0.5, max: 12 });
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
    out = [];
  const levels = [
    { y: 11, r: 7.5 },
    { y: -11, r: 8.1 },
  ];
  for (let i = 0; i < 10; i++) {
    const a = 0.035 + (i * Math.PI) / 5 - heading;
    // A post is either fully on the near side or fully behind the viewer.
    if (Math.cos(a) < 0.16) continue;
    const project = (angle, { y, r }) => {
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
      const edge = (angle, level) => {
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
