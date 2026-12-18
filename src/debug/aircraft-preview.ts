export const previewAngles = 12;
export const previewColumns = 4;
export const defaultOrbit = Math.PI / 3;
export const defaultTilt = 0.24;
export const defaultMagnification = 1.18;
const fullTurn = 2 * Math.PI;

export function previewFrame(angle: number, tilt: number) {
  if (tilt > 1) return previewAngles;
  const frame = Math.round((angle / fullTurn) * previewAngles);
  return ((frame % previewAngles) + previewAngles) % previewAngles;
}

export function drawAircraftPreview(
  canvas: HTMLCanvasElement,
  sheet: HTMLImageElement,
  angle: number,
  tilt: number,
  magnification: number,
) {
  const frame = previewFrame(angle, tilt);
  const frameWidth = sheet.naturalWidth / previewColumns;
  const frameHeight =
    sheet.naturalHeight / Math.ceil((previewAngles + 1) / previewColumns);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(w / frameWidth, h / frameHeight) * magnification;
  const width = frameWidth * scale;
  const height = frameHeight * scale;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.drawImage(
    sheet,
    (frame % previewColumns) * frameWidth,
    Math.floor(frame / previewColumns) * frameHeight,
    frameWidth,
    frameHeight,
    (w - width) / 2,
    (h - height) / 2,
    width,
    height,
  );
}
