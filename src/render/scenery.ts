import type { Frustum, Scene, WebGLRenderer } from 'three';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { Airport } from '../airports/types.ts';
import type { Conditions } from '../environment/conditions.ts';
import type { Point, Shift } from '../simulation/types.ts';
import { runwayDiagram } from './runway-diagram.ts';
import type { WorldPoint, TerminalFootprint } from './types.ts';

interface FieldView {
  g: CanvasRenderingContext2D;
  shape(points: WorldPoint[], fill?: string, stroke?: string): void;
  L(points: WorldPoint[], color: string, width?: number): void;
  dot(
    g: CanvasRenderingContext2D,
    p: Point | null,
    radius: number,
    color: string,
  ): void;
  p(x: number, y: number, z: number): Point | null;
  horizon: number;
  w: number;
  h: number;
}

export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RadarView {
  chartLabels?: LabelBox[];
  g: CanvasRenderingContext2D;
  sx(x: number): number;
  sz(z: number): number;
  w: number;
  h: number;
  edge: string;
  secondary: string;
}

export interface World {
  update(state: Shift, conditions: Conditions, view: Frustum): void;
  dispose(): void;
}

export interface AirportScenery {
  airport: Airport;
  field(view: FieldView): void;
  radarTerrain?(view: RadarView): void;
  radar(view: RadarView): void;
  surface?: {
    taxiways: number[][][][];
    aprons: number[][][][];
    labels: [string, number, number][];
  };
  buildings?: readonly TerminalFootprint[];
  camera?: { x: number; y: number; z: number };
  world?(
    scene: Scene,
    renderer: WebGLRenderer,
    airport: Airport,
  ): Promise<World | null>;
}

const scenery = new WeakMap<Airport, AirportScenery>();
export function setScenery(airport: Airport, scene?: AirportScenery) {
  if (scene?.airport === airport) scenery.set(airport, scene);
}

const basicScenes = new WeakMap<Airport, ReturnType<typeof basicScenery>>();

export function sceneryFor(airport: Airport): AirportScenery {
  const custom = scenery.get(airport);
  if (custom) return custom;
  const cached = basicScenes.get(airport);
  if (cached) return cached;
  const basic = basicScenery(airport);
  basicScenes.set(airport, basic);
  return basic;
}

function basicScenery(airport: Airport): AirportScenery {
  const runways = runwayDiagram(airport);
  const routes = createAirportGeometry(airport).taxiPaths();
  const atGround = ([x, z]: Point): WorldPoint => [x, 0, z];
  return {
    airport,
    field({ g, shape, L, horizon, w, h }) {
      g.fillStyle = '#28383b';
      g.fillRect(0, horizon + 16, w, h);
      for (const route of routes) L(route.map(atGround), '#536064', 3);
      for (const runway of runways) {
        shape(runway.outline.map(atGround), '#545f66', '#9da5a8');
        L([runway.a, runway.b].map(atGround), '#b2bbbe', 0.8);
      }
    },
    radar({ g, sx, sz, edge, secondary }) {
      g.strokeStyle = secondary;
      for (const [[x, z], ...points] of routes) {
        g.beginPath();
        g.moveTo(sx(x), sz(z));
        for (const [px, pz] of points) g.lineTo(sx(px), sz(pz));
        g.stroke();
      }
      g.strokeStyle = g.fillStyle = edge;
      g.font = '9px monospace';
      for (const { a, b, left, right, outline } of runways) {
        const [[x, z], ...corners] = outline;
        g.beginPath();
        g.moveTo(sx(x), sz(z));
        for (const [px, pz] of corners) g.lineTo(sx(px), sz(pz));
        g.closePath();
        g.stroke();
        g.fillText(left, sx(a[0]), sz(a[1]) - 5);
        g.fillText(right, sx(b[0]), sz(b[1]) - 5);
      }
    },
  };
}
