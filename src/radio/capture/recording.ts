export function createRecording() {
  const Recorder = window.MediaRecorder;
  const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find((value) =>
    Recorder?.isTypeSupported?.(value),
  );
  let prepared: MediaRecorder | undefined;

  function prepare(stream: MediaStream | null) {
    if (!stream || prepared) return;
    try {
      prepared = new Recorder(stream, { mimeType: mime });
    } catch {}
  }

  function start(stream: MediaStream, onFailure: () => void) {
    const recorder = prepared ?? new Recorder(stream, { mimeType: mime });
    prepared = undefined;
    const chunks: Blob[] = [];
    const recording = new Promise<Blob | null>((resolve) => {
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener(
        'stop',
        () => resolve(new Blob(chunks, { type: mime })),
        { once: true },
      );
      recorder.addEventListener(
        'error',
        () => {
          resolve(null);
          onFailure();
        },
        { once: true },
      );
    });
    recorder.start();
    return { recorder, recording };
  }

  return {
    supported: !!mime,
    prepare,
    start,
    reset: () => {
      prepared = undefined;
    },
  };
}
