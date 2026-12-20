import type { Point } from '../../../../simulation/types.ts';
import type { TerminalFootprint } from '../../../../render/types.ts';

// Manually traced massing from the public-domain NAIP tiles. Heights are art,
// not surveyed rooftop elevations. North/up in the trace, z positive south.
const world = ([x, y]: Point): Point => [-2100 + x * 2.5, -650 + y * 2.5];
const traced: [name: string, height: number, outline: Point[]][] = [
  [
    'main-terminal-loop',
    19,
    [
      [237, 339],
      [310, 315],
      [336, 287],
      [375, 283],
      [422, 298],
      [459, 317],
      [482, 347],
      [470, 370],
      [457, 375],
      [438, 395],
      [429, 421],
      [402, 446],
      [307, 466],
      [274, 458],
      [239, 444],
    ],
  ],
  [
    'international-main-hall',
    29,
    [
      [190, 370],
      [236, 349],
      [254, 395],
      [266, 439],
      [240, 465],
      [212, 464],
      [214, 430],
    ],
  ],
  [
    'boarding-west',
    16,
    [
      [249, 326],
      [216, 303],
      [175, 282],
      [145, 271],
      [129, 273],
      [103, 257],
      [84, 255],
      [79, 263],
      [88, 276],
      [117, 290],
      [135, 301],
      [151, 291],
      [208, 323],
      [232, 338],
    ],
  ],
  [
    'boarding-northwest',
    17,
    [
      [355, 287],
      [344, 239],
      [354, 210],
      [372, 174],
      [344, 160],
      [321, 176],
      [279, 155],
      [233, 135],
      [217, 140],
      [213, 151],
      [240, 173],
      [282, 194],
      [303, 192],
      [316, 208],
      [326, 248],
      [334, 282],
    ],
  ],
  [
    'boarding-north',
    17,
    [
      [400, 290],
      [424, 250],
      [424, 220],
      [442, 200],
      [461, 211],
      [460, 230],
      [452, 249],
      [435, 303],
    ],
  ],
  [
    'boarding-northeast',
    17,
    [
      [468, 331],
      [498, 307],
      [500, 285],
      [520, 274],
      [535, 285],
      [554, 302],
      [560, 321],
      [548, 334],
      [530, 336],
      [514, 329],
      [494, 346],
      [472, 359],
    ],
  ],
  [
    'boarding-east',
    16,
    [
      [453, 370],
      [478, 382],
      [505, 397],
      [523, 419],
      [509, 433],
      [485, 421],
      [461, 405],
      [436, 392],
    ],
  ],
  [
    'boarding-southeast',
    20,
    [
      [389, 432],
      [416, 423],
      [436, 458],
      [434, 485],
      [452, 514],
      [427, 554],
      [406, 599],
      [389, 615],
      [364, 616],
      [357, 603],
      [379, 575],
      [390, 540],
      [415, 506],
      [410, 466],
    ],
  ],
  [
    'boarding-southwest',
    18,
    [
      [322, 457],
      [308, 477],
      [286, 511],
      [269, 550],
      [253, 574],
      [240, 567],
      [250, 541],
      [265, 516],
      [274, 489],
      [286, 465],
    ],
  ],
  [
    'domestic-parking',
    14,
    [
      [324, 332],
      [347, 315],
      [382, 311],
      [406, 323],
      [421, 363],
      [412, 391],
      [387, 407],
      [355, 412],
      [330, 398],
      [308, 373],
    ],
  ],
  [
    'international-parking-west',
    12,
    [
      [123, 396],
      [171, 369],
      [195, 375],
      [207, 393],
      [176, 410],
      [134, 420],
      [118, 414],
    ],
  ],
  [
    'international-parking-east',
    12,
    [
      [131, 424],
      [197, 406],
      [212, 414],
      [216, 435],
      [184, 448],
      [152, 454],
      [130, 447],
    ],
  ],
];
export const SFO_TERMINALS: TerminalFootprint[] = traced.map(
  ([name, height, poly]) => ({ name, height, footprint: poly.map(world) }),
);
export function makeSfoTerminals(THREE) {
  const group = new THREE.Group();
  group.name = 'SFO terminal massing';
  const glass = new THREE.MeshStandardMaterial({
    color: 0x596b72,
    metalness: 0.25,
    roughness: 0.6,
    emissive: 0x383022,
    emissiveIntensity: 0.23,
  });
  const roofs = new THREE.MeshStandardMaterial({
    color: 0x989e9c,
    roughness: 0.88,
  });
  for (const { name, height, footprint } of SFO_TERMINALS) {
    const path = new THREE.Shape();
    footprint.forEach(([x, z], i) =>
      i ? path.lineTo(x, -z) : path.moveTo(x, -z),
    );
    path.closePath();
    const shell = new THREE.ExtrudeGeometry(path, {
      depth: height,
      steps: 1,
      bevelEnabled: false,
    });
    shell.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(shell, [roofs, glass]);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
