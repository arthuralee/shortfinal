import type { Mission } from '../../../scenarios/scenario.ts';
import type { RadioUpload } from '../../radio-input.ts';
import { generateReply, type DialogueContext } from './dialogue.ts';
import { createOpenAIRequest } from './request.ts';
import { synthesize, type SynthesisLine } from './synthesis.ts';
import { transcribe } from './transcription.ts';

export { speakModel } from './synthesis.ts';
export { transcribeModel } from './transcription.ts';
export { providerErrorCode } from './request.ts';

export function createOpenAIRadio(
  options: Parameters<typeof createOpenAIRequest>[0],
) {
  const request = createOpenAIRequest(options);
  return {
    generateReply: (context: DialogueContext) =>
      generateReply(request, context),
    synthesize: (line: SynthesisLine) => synthesize(request, line),
    transcribe: (upload: RadioUpload, mission: Mission, stream: boolean) =>
      transcribe(request, upload, mission, stream),
  };
}
