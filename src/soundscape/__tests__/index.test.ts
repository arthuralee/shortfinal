import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Airport } from '../../airports/types.ts';
import type { Shift } from '../../simulation/types.ts';
import { createSoundscape } from '../index.ts';

class Param {
  value = 0;
  events: number[] = [];
  cancelScheduledValues() {}
  setTargetAtTime(value: number) {
    this.events.push(value);
  }
}

class Node {
  gain = new Param();
  frequency = new Param();
  pan = new Param();
  Q = new Param();
  starts = 0;
  stops = 0;
  connect(target: Node | Param) {
    return target;
  }
  disconnect() {}
  setPeriodicWave() {}
  start() {
    this.starts++;
  }
  stop() {
    this.stops++;
  }
}

test('waits for unlock, ducks during a transmission, pauses, resumes, and disposes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const nodes: Node[] = [];
  const contexts: Context[] = [];
  class Context {
    state = 'suspended';
    currentTime = 0;
    sampleRate = 5_000;
    destination = new Node();
    constructor() {
      contexts.push(this);
    }
    createGain() {
      const node = new Node();
      nodes.push(node);
      return node;
    }
    createBuffer(_: number, length: number) {
      return { getChannelData: () => new Float32Array(length) };
    }
    createBufferSource = this.createGain;
    createBiquadFilter = this.createGain;
    createOscillator = this.createGain;
    createStereoPanner = this.createGain;
    createPeriodicWave() {}
    async resume() {
      this.state = 'running';
    }
    async suspend() {
      this.state = 'suspended';
    }
    async close() {
      this.state = 'closed';
    }
  }

  const original = globalThis.AudioContext;
  t.after(() => {
    globalThis.AudioContext = original;
  });
  globalThis.AudioContext = Context as unknown as typeof AudioContext;

  const soundscape = createSoundscape();
  const update = (duck: boolean) =>
    soundscape.update(
      { planes: {} } as Shift,
      { view: { x: 0, z: 0, height: 0 } } as Airport,
      0,
      { rain: 1, windSpeed: 20 },
      duck,
    );

  update(false);
  assert.equal(contexts.length, 0);
  soundscape.unlock();
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].state, 'running');
  await Promise.resolve();
  await Promise.resolve();
  const master = nodes[0].gain;
  update(false);
  update(true);
  assert.ok(master.events[0] > master.events[1]);

  soundscape.silence();
  assert.equal(master.events.at(-1), 0);
  t.mock.timers.tick(500);
  assert.equal(contexts[0].state, 'suspended');
  update(false);
  assert.equal(contexts[0].state, 'running');
  assert.equal(master.events.at(-1), master.events[0]);

  soundscape.dispose();
  assert.equal(contexts[0].state, 'closed');
  assert.ok(nodes.some(({ starts }) => starts > 0));
  assert.ok(nodes.every(({ starts, stops }) => starts === stops));
  soundscape.unlock();
  assert.equal(contexts.length, 1);
});
