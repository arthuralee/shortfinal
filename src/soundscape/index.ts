import type { Airport } from '../airports/types.ts';
import type { Shift } from '../simulation/types.ts';
import { createAudioGraph, smooth } from './audio.ts';
import {
  audibleAircraft,
  MAX_AIRCRAFT_VOICES,
  type Listener,
  type WeatherSound,
  weatherGains,
} from './scene.ts';

const UPDATE_INTERVAL = 0.12;
const VOICE_RELEASE = 0.42;
const PAUSE_DELAY = 460;

function createMix(context: AudioContext) {
  const graph = createAudioGraph(context);
  const voices = Array.from({ length: MAX_AIRCRAFT_VOICES }, (_, index) => ({
    ...graph.engineVoice(index),
    id: undefined as string | undefined,
    availableAt: 0,
  }));
  let nextUpdate = 0;
  let level = 0;

  function setLevel(target: number, now: number, speed: number) {
    if (level === target) return;
    level = target;
    smooth(graph.master, target, now, speed);
  }

  return {
    update(
      state: Shift,
      listener: Listener,
      heading: number,
      conditions: WeatherSound,
      duck: boolean,
    ) {
      const now = context.currentTime;
      setLevel(duck ? 0.19 : 0.82, now, duck ? 0.045 : 0.22);
      if (now < nextUpdate) return;
      nextUpdate = now + UPDATE_INTERVAL;
      const playing = new Set(
        voices.flatMap(({ id }) => (id === undefined ? [] : [id])),
      );
      const aircraft = audibleAircraft(state, listener, heading, playing);
      for (const voice of voices) {
        if (!voice.id || aircraft.some(({ id }) => voice.id === id)) continue;
        voice.fade(now);
        voice.id = undefined;
        voice.availableAt = now + VOICE_RELEASE;
      }
      for (const sound of aircraft) {
        const voice =
          voices.find(({ id }) => id === sound.id) ??
          voices.find(
            ({ id, availableAt }) => id === undefined && availableAt <= now,
          );
        if (!voice) continue;
        voice.id = sound.id;
        voice.apply(sound, now);
      }
      const gains = weatherGains(conditions);
      graph.weather(gains.rain, gains.wind, now);
    },
    silence() {
      setLevel(0, context.currentTime, 0.075);
      nextUpdate = 0;
    },
    stop: graph.stop,
  };
}

export function createSoundscape() {
  let context: AudioContext | undefined;
  let mix: ReturnType<typeof createMix> | undefined;
  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  let resuming = false;
  let disposed = false;

  function resume() {
    if (!context || context.state === 'running' || resuming) return;
    resuming = true;
    void context
      .resume()
      .catch(() => {})
      .finally(() => {
        resuming = false;
      });
  }

  return {
    unlock() {
      if (disposed) return;
      if (!context) {
        const Context =
          globalThis.AudioContext ??
          (
            globalThis as typeof globalThis & {
              webkitAudioContext?: typeof AudioContext;
            }
          ).webkitAudioContext;
        if (!Context) return;
        try {
          context = new Context({ latencyHint: 'playback' });
          mix = createMix(context);
        } catch {
          void context?.close().catch(() => {});
          context = undefined;
          return;
        }
      }
      resume();
    },
    update(
      state: Shift,
      airport: Airport,
      heading: number,
      conditions: WeatherSound,
      duck: boolean,
      listener?: Listener,
    ) {
      if (!mix) return;
      clearTimeout(pauseTimer);
      pauseTimer = undefined;
      resume();
      const { x, z, height } = airport.view;
      mix.update(
        state,
        listener ?? { x, y: height, z },
        heading,
        conditions,
        duck,
      );
    },
    silence() {
      if (!context || pauseTimer !== undefined) return;
      mix?.silence();
      pauseTimer = setTimeout(() => {
        void context?.suspend().catch(() => {});
      }, PAUSE_DELAY);
    },
    dispose() {
      disposed = true;
      clearTimeout(pauseTimer);
      mix?.stop();
      mix = undefined;
      void context?.close().catch(() => {});
      context = undefined;
    },
  };
}
