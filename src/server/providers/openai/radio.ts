import { radioFeatures } from '../../realtime.ts';
import { synthesizeRealtime, realtimeSpeech } from './realtime-synthesis.ts';
import { VoiceError } from './request.ts';
export {
  realtimePilotModel,
  realtimeControllerModel,
} from './realtime-synthesis.ts';
export {
  serveLiveTranscription,
  liveTranscribeModel,
} from './live-transcription.ts';
import type { RadioMission as Mission } from '../../../scenarios/radio.ts';
import type { RadioUpload } from '../../radio-input.ts';
import { generateReply, type DialogueContext } from './dialogue.ts';
import { createOpenAIRequest } from './request.ts';
import { speakModel, synthesize, type SynthesisLine } from './synthesis.ts';
import { transcribe } from './transcription.ts';

export { speakModel };
export { transcribeModel } from './transcription.ts';
export { providerErrorCode } from './request.ts';

export function createOpenAIRadio(
  options: Parameters<typeof createOpenAIRequest>[0],
) {
  const request = createOpenAIRequest(options);
  let speechModel = speakModel;
  return {
    get speechModel() {
      return speechModel;
    },
    generateReply: (context: DialogueContext) =>
      generateReply(request, context),
    async synthesize(line: SynthesisLine) {
      if (radioFeatures(options.env).realtimeVoice) {
        try {
          const audio = await synthesizeRealtime(options, line);
          speechModel = realtimeSpeech(line).model;
          return audio;
        } catch (error) {
          // Only retry when the upgrade failed before the model could speak.
          if (
            !(error instanceof VoiceError) ||
            error.code !== 'provider_upgrade_failed'
          )
            throw error;
        }
      }
      speechModel = speakModel;
      return synthesize(request, line);
    },
    transcribe: (upload: RadioUpload, mission: Mission, stream: boolean) =>
      transcribe(request, upload, mission, stream),
  };
}
