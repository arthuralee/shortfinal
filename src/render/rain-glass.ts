import type { Conditions } from '../environment/conditions.ts';

export function rainGlass(canvas: HTMLCanvasElement) {
  let stamp = -1;
  function clear() {
    if (!canvas.hidden) canvas.hidden = true;
    stamp = -1;
  }
  function paint(c: Conditions, heading: number) {
    if (!c.rain) return clear();
    const tick = Math.round(c.seconds * 24);
    if (stamp === tick) return;
    stamp = tick;
    canvas.hidden = false;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const g = canvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, w, h);
    const slant =
      Math.sin(heading - (c.windDirection * Math.PI) / 180) *
      c.windSpeed *
      0.032;
    g.strokeStyle = 'rgba(212,229,244,' + 0.09 * c.rain + ')';
    g.beginPath();
    const count = Math.min(550, (w * h) / 2600) * c.rain;
    for (let i = 0; i < count; i++) {
      const speed = 450 + ((i * 491) % 605);
      const y = (i * 727 + speed * c.seconds) % (h + 28);
      const x = ((i * 349 + y * slant + 200) % (w + 80)) - 40;
      const length = speed * 0.017;
      g.moveTo(x, y);
      g.lineTo(x - length * slant, y - length);
    }
    g.stroke();
  }
  return { paint, clear };
}
