import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reception, receiverSettings } from '../playback/reception.ts';

test('distance and terminal masking affect reception only below the roofline', () => {
  const tower = { x: 0, y: 60, z: 0 },
    aircraft = { x: 1000, y: 0, z: 0, phase: 'holding' };
  const building = {
    height: 20,
    footprint: [
      [800, -50],
      [850, -50],
      [850, 50],
      [800, 50],
    ],
  } as const;
  const near = reception(tower, aircraft);
  const masked = reception(tower, aircraft, [building]);
  assert.ok(masked.loss > near.loss);
  assert.equal(
    reception(tower, aircraft, [{ ...building, height: 6 }]).loss,
    near.loss,
  );
  assert.ok(
    reception(tower, { ...aircraft, y: 80 }, [building]).loss < masked.loss,
  );
  assert.ok(reception(tower, { ...aircraft, x: 9000 }).loss > near.loss);
  const close = receiverSettings('a', near, 0.5),
    far = receiverSettings('a', masked, 0.5);
  assert.ok(far.hiss > close.hiss && far.gain < close.gain);
  assert.equal(close.high, far.high);
  assert.equal(close.ratio, far.ratio);
  assert.notEqual(close.high, receiverSettings('b', near, 0.5).high);
  assert.notEqual(close.squelch, receiverSettings('a', near, 0.25).squelch);
  assert.ok(
    receiverSettings('a', reception(tower, { ...aircraft, phase: 'goaround' }))
      .cabin > close.cabin,
  );
});
