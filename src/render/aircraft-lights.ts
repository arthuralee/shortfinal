import * as T from 'three';
import type { aircraftMotion } from './aircraft-motion.ts';
export function texture(
  draw: (g: CanvasRenderingContext2D, n: number) => void,
  size = 256,
) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}
export const softShadow = () =>
  texture((g, n) => {
    const r = g.createRadialGradient(
      n / 2,
      n / 2,
      n * 0.05,
      n / 2,
      n / 2,
      n * 0.5,
    );
    r.addColorStop(0, 'rgba(5,12,16,.57)');
    r.addColorStop(0.55, 'rgba(6,13,25,.37)');
    r.addColorStop(1, 'rgba(6,13,25,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, n, n);
  });
export const lampTexture = () =>
  texture((g, n) => {
    const r = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n * 0.5);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.17, 'rgba(255,255,255,.7)');
    r.addColorStop(0.38, 'rgba(255,255,255,.19)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, n, n);
  }, 64);
export const point = (c: T.ColorRepresentation, t: T.Texture) =>
  new T.Sprite(
    new T.SpriteMaterial({
      color: c,
      map: t,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
export function setLights(
  nav: T.Sprite[],
  pose: ReturnType<typeof aircraftMotion>,
) {
  const [left, right, landing, beacon] = nav;
  left!.material.color.setHex(pose.strobe ? 0xffffff : 0xff4635);
  right!.material.color.setHex(pose.strobe ? 0xffffff : 0x50edae);
  for (const light of [left!, right!])
    light.scale.setScalar((pose.strobe ? 7 : 3.8) * pose.lightScale);
  beacon!.visible = pose.beacon;
  beacon!.scale.setScalar(5 * pose.lightScale);
  landing!.visible = pose.landing;
  landing!.scale.setScalar(9 * pose.lightScale);
}
