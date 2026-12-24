import assert from 'node:assert/strict';
import { test } from 'node:test';
import practice from '../../airports/sfo/scenarios/practice.scenario.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { createTower } from '../../simulation/tower.ts';
import type { Aircraft, Shift } from '../../simulation/types.ts';
import { scopeInk, trackMetrics } from '../radar-style.ts';
import { groundTag } from '../radar-symbols.ts';
import { radar } from '../radar-view.ts';
import type { RadarMode } from '../surface-radar.ts';

globalThis.devicePixelRatio = 1;

function plot(state: Shift, mode: RadarMode, p: Aircraft, selected = false) {
  const labels = new Map<string, string>();
  const context = new Proxy(
    {
      fillStyle: '',
      measureText: (text: string) => ({ width: text.length * 6 }),
      fillText(text: string) {
        labels.set(text, this.fillStyle);
      },
    },
    { get: (obj, key) => obj[key] ?? (() => {}) },
  );
  const canvas = {
    clientWidth: 720,
    clientHeight: 420,
    getContext: () => context,
  } as unknown as HTMLCanvasElement;
  const hits = radar(canvas, state, selected ? p.id : null, {}, practice, mode);
  const hit = hits.find((h) => h.id === p.id);
  return {
    hit,
    label: labels.get(p.stripIdent!),
    detail: labels.get(
      mode === 'surface' ? groundTag(p) : trackMetrics(p).text,
    ),
  };
}

function practiceShift() {
  const host = createShiftHost(createTower(practice));
  const seat = host.connect('tower', 'local');
  host.start();
  function send(transcript: string) {
    assert.ok(seat.send({ transcript }).sequence, transcript);
  }
  function until(done: () => boolean) {
    while (!done() && !host.view.finished) host.advance(1);
    assert.ok(done());
  }
  send('Singapore 32 runway 28R cleared to land');
  return { state: host.view, send, until, host };
}

test('Departure retains a live, dim radar track until simulation stops updating it', () => {
  const { state, send, until, host } = practiceShift();
  const p = state.planes['UNITED 234'];
  until(() => p.phase === 'holding');
  send('United 234 runway 28L cleared for takeoff');
  until(() => p.phase === 'airborne');
  const before = plot(state, 'air', p);
  assert.ok(before.hit);
  send('United 234 contact departure');
  const after = plot(state, 'air', p);
  assert.ok(after.hit);
  assert.equal(after.hit.x, before.hit.x);
  assert.equal(after.label, scopeInk.transferred);
  assert.notEqual(after.label, before.label);
  assert.equal(after.detail, scopeInk.transferredDetail);
  assert.notEqual(after.detail, before.detail);
  assert.equal(plot(state, 'surface', p).hit, undefined);
  host.advance(5);
  const moved = plot(state, 'air', p);
  assert.ok(moved.hit);
  assert.notEqual(moved.hit.x, after.hit.x);
  assert.ok(moved.detail);
  const retired = { ...p, y: 1500 };
  assert.equal(
    plot({ ...state, planes: { [p.id]: retired } }, 'air', retired).hit,
    undefined,
  );
});

test('surface tracks dim on actual handoff and brighten on a return for crossing', () => {
  const { state, send, until } = practiceShift();
  const p = state.planes['SINGAPORE 32'];
  const surface = () => plot(state, 'surface', p);
  until(() => p.phase === 'vacated');
  assert.equal(plot(state, 'surface', p, true).label, scopeInk.selected);
  assert.equal(surface().label, scopeInk.label);
  send('Singapore 32 contact ground');
  assert.ok(surface().hit);
  assert.equal(surface().label, scopeInk.transferred);
  for (const controlMode of ['ground', 'combined'] as const)
    assert.equal(
      plot({ ...state, controlMode }, 'surface', p).label,
      scopeInk.label,
    );
  until(() => !!p.crossingRequest);
  assert.equal(surface().label, scopeInk.label);
  assert.equal(
    plot({ ...state, controlMode: 'ground' }, 'surface', p).label,
    scopeInk.transferred,
  );
  send('Singapore 32 cross runway 28L and contact ground');
  assert.equal(surface().label, scopeInk.label);
  until(() => p.controller === 'ground');
  assert.equal(surface().label, scopeInk.transferred);
  until(() => p.phase === 'parked');
  assert.equal(surface().hit, undefined);
});
