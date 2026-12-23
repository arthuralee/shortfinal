export function towerLens(w: number, h: number, perspective: boolean) {
  const narrow = perspective && w < 580;
  return {
    focal: (narrow ? Math.max(w, h * 1.25) : w) * 0.49,
    cy: h * (perspective ? (narrow ? 0.375 : 0.38) : 0.355),
  };
}

export const limitTilt = (pitch: number) =>
  Math.max(-0.42, Math.min(0.3, pitch));

// Hold the cursor's world ray fixed. WebGL pitches the camera, while the
// Canvas renderer shifts the horizon without rotating the projection plane.
export function anchoredZoom(
  camera: { pan: number; tilt: number; zoom: number },
  zoom: number,
  w: number,
  h: number,
  x: number,
  y: number,
  perspective: boolean,
) {
  const { cy, focal } = towerLens(w, h, perspective);
  const u = (x - w / 2) / focal,
    v = (cy - y) / focal;
  const before = camera.zoom;
  let tilt: number, delta: number;
  if (perspective) {
    const forward = before * Math.cos(camera.tilt) - v * Math.sin(camera.tilt);
    const up = before * Math.sin(camera.tilt) + v * Math.cos(camera.tilt);
    const elevation = up / Math.hypot(before, u, v);
    const sine = (elevation * Math.hypot(zoom, u, v)) / Math.hypot(zoom, v);
    tilt = limitTilt(
      Math.asin(Math.max(-1, Math.min(1, sine))) - Math.atan2(v, zoom),
    );
    delta =
      Math.atan2(u, forward) -
      Math.atan2(u, zoom * Math.cos(tilt) - v * Math.sin(tilt));
  } else {
    const elevation =
      (v + before * Math.tan(camera.tilt)) / Math.hypot(before, u);
    tilt = limitTilt(Math.atan((elevation * Math.hypot(zoom, u) - v) / zoom));
    delta = Math.atan2(u, before) - Math.atan2(u, zoom);
  }
  const pan = camera.pan + delta;
  return { zoom, tilt, pan: Math.atan2(Math.sin(pan), Math.cos(pan)) };
}
