import { receiverSettings } from './reception.ts';
import { createVhfRadio } from './vhf.ts';
import {
  DEFAULT_RADIO_TEMPO,
  pilotRadioTempo,
  withRadioTempo,
} from './radio-tempo.ts';
import type { RadioCue, TowerRadioCallbacks } from '../types.ts';
import type { ReadbackPcm } from '../scheduling/readback-pcm.ts';
import { feedPcm, pcmDuration } from './pcm.ts';

export interface DecodeAttempt {
  context: AudioContext;
  buffer?: AudioBuffer;
  failed?: boolean;
  retry?: boolean;
  readyAt?: number;
}

type Timer = ReturnType<typeof setTimeout> | number;
interface Playback {
  audio: ReturnType<ReturnType<typeof createVhfRadio>['play']>;
  complete(reason?: string): void;
  timer: Timer;
}

export function createRadioPlayback({
  needsAudio,
  reception,
  onReady,
  onVoiceSource,
}: {
  needsAudio(): boolean;
  reception?: TowerRadioCallbacks['reception'];
  onReady(): void;
  onVoiceSource?: TowerRadioCallbacks['onVoiceSource'];
}) {
  const vhf = createVhfRadio((state) => {
    if (state === 'running') {
      audioPending = false;
      if (playing && audioNotice) {
        audioNotice = false;
        onVoiceSource?.('openai');
      }
      onReady();
    } else if (state === 'closed' && playing) {
      stop('audio_closed');
      onReady();
    } else waitingForAudio();
  });
  let playing: Playback | null = null;
  let audioPending = false;
  let audioAttempt = 0;
  let audioWaitTimer: Timer = 0;
  let audioNotice = false;

  function waitingForAudio() {
    if (audioPending || audioNotice || (!playing && !needsAudio())) return;
    audioNotice = true;
    onVoiceSource?.('unavailable', 'audio_needs_tap');
  }

  function unlock() {
    const attempt = ++audioAttempt;
    audioPending = true;
    audioNotice = false;
    const pending = vhf.unlock();
    function settle() {
      if (attempt !== audioAttempt) return;
      clearTimeout(audioWaitTimer);
      audioPending = false;
      if (vhf.context?.state === 'running') onReady();
      else waitingForAudio();
    }
    clearTimeout(audioWaitTimer);
    audioWaitTimer = setTimeout(settle, 850);
    void pending.then(settle);
  }

  function decode(context: AudioContext, wav: ArrayBuffer): DecodeAttempt {
    const decoded: DecodeAttempt = { context };
    const settle = (buffer?: AudioBuffer) => {
      decoded.buffer = buffer;
      decoded.failed = !buffer;
      decoded.retry = !buffer && context.state !== 'running';
      decoded.readyAt = performance.now();
      onReady();
    };
    try {
      void context.decodeAudioData(wav.slice(0)).then(settle, () => settle());
    } catch {
      queueMicrotask(() => settle());
    }
    return decoded;
  }

  function stop(reason: string) {
    if (!playing) return;
    const playback = playing;
    playing = null;
    clearTimeout(playback.timer);
    playback.audio.stop();
    vhf.silence();
    playback.complete(reason);
  }

  function silence(reason: string) {
    audioNotice = false;
    stop(reason);
    vhf.silence();
  }

  function reset() {
    audioAttempt++;
    clearTimeout(audioWaitTimer);
    audioPending = false;
  }

  function play(
    cue: RadioCue,
    context: AudioContext,
    buffer: AudioBuffer,
    complete: Playback['complete'],
    onSpeech?: (audible: boolean) => void,
  ) {
    const filtered = cue.station !== 'tower' && cue.station !== 'ground';
    const tempo = filtered ? pilotRadioTempo(cue.id) : DEFAULT_RADIO_TEMPO;
    const playable =
      withRadioTempo(
        context,
        buffer,
        tempo,
        filtered ? { peak: 0 } : undefined,
      ) ?? buffer;
    const audio = vhf.play(playable, {
      filtered,
      onSpeech,
      receiver: filtered
        ? receiverSettings(cue.id, reception?.(cue.id))
        : undefined,
    });
    trackPlayback(context, audio, complete, filtered, playable.duration);
  }

  function playPcm(
    cue: RadioCue,
    context: AudioContext,
    pcm: ReadbackPcm,
    complete: Playback['complete'],
    onSpeech: (audible: boolean) => void,
  ) {
    const filtered = cue.station !== 'tower' && cue.station !== 'ground';
    const tempo = filtered ? pilotRadioTempo(cue.id) : DEFAULT_RADIO_TEMPO;
    const audio = vhf.stream({
      filtered,
      onSpeech,
      receiver: filtered
        ? receiverSettings(cue.id, reception?.(cue.id))
        : undefined,
    });
    const feed = feedPcm(context, pcm, tempo, audio, filtered);
    const playback = trackPlayback(
      context,
      audio,
      complete,
      filtered,
      pcmDuration(pcm),
    );
    return () => {
      if (playing !== playback) return;
      try {
        feed();
      } catch {
        stop('playback_failed');
        onReady();
      }
    };
  }

  function trackPlayback(
    context: AudioContext,
    audio: Playback['audio'],
    complete: Playback['complete'],
    filtered: boolean,
    duration: number,
  ) {
    audioNotice = false;
    const playback: Playback = (playing = {
      audio,
      complete,
      timer: setTimeout(
        () => {
          stop('playback_timeout');
          onReady();
        },
        5000 + Math.max(duration * 1000, 20_000),
      ),
    });
    void audio.done.then(() => {
      if (playing !== playback) return;
      clearTimeout(playback.timer);
      if (context.state === 'closed') {
        stop('audio_closed');
        onReady();
        return;
      }
      playback.timer = setTimeout(
        () => {
          playing = null;
          onReady();
        },
        filtered ? 112 : 45,
      );
      complete();
    });
    return playback;
  }

  return {
    get playing() {
      return !!playing;
    },
    get context() {
      return vhf.context;
    },
    key: vhf.key,
    overlap: vhf.overlap,
    unlock,
    reset,
    silence,
    stop,
    play,
    playPcm,
    decode,
    waitingForAudio,
  };
}
