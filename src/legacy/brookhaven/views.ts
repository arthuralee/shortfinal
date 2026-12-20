import type { Point } from '../../simulation/types.ts';
import type { AirportScenery } from '../../render/scenery.ts';
import { renderCab, renderRadar } from '../../render/views.ts';
import type { WorldPoint } from '../../render/types.ts';

export const BROOKHAVEN_RADAR_BOUNDS = Object.freeze({
  xMin: -1140,
  xMax: 4900,
  zMin: -400,
  zMax: 520,
});

const rng = (x: number) => {
  const value = Math.sin(x * 778.1) * 43758.545;
  return value - Math.floor(value);
};

const field: AirportScenery['field'] = ({
  g,
  shape,
  L,
  dot,
  p,
  horizon,
  w,
  h,
}) => {
  const box = (x: number, z: number, a: number, b: number, color: string) =>
    shape(
      [
        [x, 0, z],
        [a, 0, z],
        [a, 0, b],
        [x, 0, b],
      ],
      color,
    );
  const land = g.createLinearGradient(0, horizon, 0, h);
  land.addColorStop(0, '#323f43');
  land.addColorStop(0.5, '#263740');
  land.addColorStop(1, '#151f29');
  g.fillStyle = land;
  g.fillRect(0, horizon + 16, w, h);
  for (let i = 0; i < 200; i++) {
    let x = (rng(i + 1000) - 0.5) * 6500,
      z = -120 - rng(i + 2100) * 3800,
      q = p(x, 0, z);
    if (!q) continue;
    const v = 0.6 + 2.2 * (1 - (q[1] - horizon) / (h * 0.52));
    dot(g, q, Math.max(0.35, v * 0.45), i % 11 === 0 ? '#ba9b7a' : '#53646a');
  }
  box(-1120, -43, 1120, 64, '#28363a');
  box(-1000, -25, 1000, 25, '#46505a');
  box(355, -172, 385, -24, '#404b54');
  box(355, -191, 545, -151, '#394550');
  L(
    [
      [370, 0.1, -27],
      [370, 0.1, -170],
      [495, 0.1, -170],
    ],
    '#b59a5a',
    1,
  );
  box(-1040, 119, 1010, 151, '#3c4851');
  box(-760, 240, 840, 365, '#394550');
  for (const x of [-720, -260, 370, 890]) {
    box(x - 15, -24, x + 15, 151, '#404b54');
    L(
      [
        [x, 0.1, 26],
        [x, 0.1, 132],
      ],
      '#b59a5a',
      1,
    );
    for (let i = 0; i < 5; i++)
      L(
        [
          [x - 12, 0.1, 50 + i * 2],
          [x + 12, 0.1, 50 + i * 2],
        ],
        i < 2 ? '#edbe68' : '#867454',
        1,
      );
  }
  for (const x of [-470, -260, 300, 610]) {
    box(x - 14, 147, x + 14, 266, '#404b54');
    L(
      [
        [x, 0.1, 136],
        [x, 0.1, 308],
      ],
      '#b39f59',
      1,
    );
  }
  L(
    [
      [-1030, 0.1, 135],
      [990, 0.1, 135],
    ],
    '#b3a15b',
    1,
  );
  for (const z of [-22, 22]) {
    L(
      [
        [-992, 0.15, z],
        [992, 0.15, z],
      ],
      '#afb1af',
      1,
    );
    for (let x = -980; x <= 990; x += 45) {
      const q = p(x, 0.4, z + Math.sign(z) * 6);
      dot(g, q, 0.75, '#fff1c3');
    }
  }
  for (let x = -840; x < 880; x += 91) box(x, -1.2, x + 40, 1.2, '#c2c6bc');
  for (const edge of [-1, 1])
    for (let k = 0; k < 6; k++) {
      const z = -18 + k * 6.5;
      box(
        Math.min(edge * 975, edge * 941),
        z,
        Math.max(edge * 975, edge * 941),
        z + 3,
        '#dadbd0',
      );
    }
  for (let x = -1030; x < 1050; x += 30) {
    dot(g, p(x, 0.5, 115), 0.9, '#5970c7');
    dot(g, p(x, 0.5, 155), 0.9, '#5970c7');
  }
  for (let i = 0; i < 40; i++) {
    const x = -1110 + i * 55;
    dot(
      g,
      p(x, 1, 182 + (i % 3) * 9),
      i % 5 === 0 ? 1.1 : 0.55,
      i % 5 === 0 ? '#a4cbe0' : '#6b889b',
    );
  }
  for (let i = 0; i < 18; i++) {
    const x = -718 + i * 81;
    L(
      [
        [x, 0.1, 260],
        [x, 0.1, 311],
      ],
      '#7f8171',
      0.8,
    );
    for (const z of [238, 364]) {
      const light = p(x, 1.5, z);
      dot(
        g,
        light,
        i % 4 === 0 ? 1.9 : 0.8,
        i % 4 === 0 ? '#e8c28b' : '#798a8a',
      );
    }
  }
  for (const x of [-635, 523, 700]) {
    const front: WorldPoint[] = [
      [x, 0, 323],
      [x + 84, 0, 323],
      [x + 84, 20, 323],
      [x, 20, 323],
    ];
    shape(front, '#333b4a');
    shape(
      [
        [x, 20, 323],
        [x + 84, 20, 323],
        [x + 84, 20, 378],
        [x, 20, 378],
      ],
      '#596172',
    );
    for (let i = 0; i < 6; i++)
      shape(
        [
          [x + 6 + i * 13, 7, 323],
          [x + 14 + i * 13, 7, 323],
          [x + 14 + i * 13, 12, 323],
          [x + 6 + i * 13, 12, 323],
        ],
        i % 3 === 0 ? '#dbb273' : '#756553',
      );
  }
};

const scenery: Pick<AirportScenery, 'radar'> = {
  radar({ g, sx, sz, edge, secondary }) {
    const path = ([[x, z], ...points]: Point[], color: string) => {
      g.beginPath();
      g.moveTo(sx(x), sz(z));
      for (const [px, pz] of points) g.lineTo(sx(px), sz(pz));
      g.strokeStyle = color;
      g.stroke();
    };
    path(
      [
        [-1000, -25],
        [1000, -25],
        [1000, 25],
        [-1000, 25],
        [-1000, -25],
      ],
      edge,
    );
    path(
      [
        [-1040, 135],
        [1010, 135],
      ],
      secondary,
    );
    path(
      [
        [-760, 250],
        [790, 250],
      ],
      secondary,
    );
    path(
      [
        [370, -25],
        [370, -170],
        [510, -170],
      ],
      secondary,
    );
    for (const x of [-720, -260, 370, 890])
      path(
        [
          [x, 25],
          [x, 135],
        ],
        secondary,
      );
    for (const x of [-470, -260, 300, 610])
      path(
        [
          [x, 135],
          [x, 250],
        ],
        secondary,
      );
    g.setLineDash([4, 5]);
    path(
      [
        [1000, 0],
        [4880, 0],
      ],
      secondary,
    );
    g.setLineDash([]);
    g.font = '600 9px monospace';
    g.fillStyle = edge;
    g.fillText('09', sx(-990), sz(0) - 7);
    g.fillText('27', sx(955), sz(0) - 7);
  },
};

export function cab(
  canvas: Parameters<typeof renderCab>[0],
  shift: Parameters<typeof renderCab>[1],
  selected: Parameters<typeof renderCab>[2],
  camera: Parameters<typeof renderCab>[3],
) {
  return renderCab(
    canvas,
    shift,
    selected,
    {
      ...camera,
      pan: Math.max(-0.73, Math.min(0.73, camera.pan)),
    },
    {
      view: { x: 200, z: 550, height: 77 },
      field,
      isVisible: (aircraft) => Math.abs(aircraft.x) <= 3800,
    },
  );
}

export function radar(
  canvas: Parameters<typeof renderRadar>[0],
  shift: Parameters<typeof renderRadar>[1],
  selected: Parameters<typeof renderRadar>[2],
  view: Parameters<typeof renderRadar>[3],
) {
  return renderRadar(
    canvas,
    shift,
    selected,
    view,
    BROOKHAVEN_RADAR_BOUNDS,
    scenery,
  );
}
