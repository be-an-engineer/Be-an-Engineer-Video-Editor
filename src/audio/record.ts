// Microphone recording → decoded AudioBuffer → WAV. Decoding through Web Audio
// sidesteps MediaRecorder's WebM files having no duration in their header.

import { wavFile } from './wav';

export interface Recording {
  /** Live input level 0..1 for a meter. */
  level: () => number;
  stop: () => Promise<File>;
  cancel: () => void;
}

export async function startRecording(name: string): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  });
  const ac = new AudioContext();
  const analyser = ac.createAnalyser();
  analyser.fftSize = 1024;
  ac.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);

  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(250);

  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    void ac.close();
  };

  return {
    level() {
      analyser.getFloatTimeDomainData(buf);
      let pk = 0;
      for (const v of buf) pk = Math.max(pk, Math.abs(v));
      return Math.min(1, pk * 1.4);
    },
    stop: () =>
      new Promise<File>((resolve, reject) => {
        rec.onstop = async () => {
          try {
            const blob = new Blob(chunks, { type: rec.mimeType });
            const decoder = new AudioContext();
            const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
            void decoder.close();
            resolve(wavFile(audio, name));
          } catch (e) {
            reject(e);
          } finally {
            release();
          }
        };
        rec.stop();
      }),
    cancel() {
      rec.onstop = null;
      if (rec.state !== 'inactive') rec.stop();
      release();
    },
  };
}
