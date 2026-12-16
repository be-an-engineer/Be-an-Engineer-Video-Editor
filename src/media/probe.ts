import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import type { Asset } from '../core/types';

export class UnsupportedMediaError extends Error {}

const IMAGE = /^image\/(png|jpe?g|webp|gif|avif|bmp)$/;

/** Read container metadata without decoding the whole file. */
export async function probeFile(file: File, id: string): Promise<Asset> {
  const base = { id, name: file.name, mime: file.type || 'application/octet-stream', size: file.size };
  if (IMAGE.test(file.type)) {
    const bmp = await createImageBitmap(file);
    const asset: Asset = { ...base, kind: 'image', duration: 0, width: bmp.width, height: bmp.height, fps: 0, hasVideo: false, hasAudio: false, timeOffset: 0 };
    bmp.close();
    return asset;
  }
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new UnsupportedMediaError(`${file.name}: unsupported container. MP4, MOV, WebM, MKV, MP3, WAV, OGG, FLAC and AAC work; convert others with ffmpeg first.`);
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    const hasVideo = !!v && (await v.canDecode());
    const hasAudio = !!a && (await a.canDecode());
    if (v && !hasVideo) {
      throw new UnsupportedMediaError(`${file.name}: this browser cannot decode its ${v.codec ?? 'video'} video. Re-encode to H.264 (ffmpeg -c:v libx264) and import again.`);
    }
    if (!hasVideo && !hasAudio) throw new UnsupportedMediaError(`${file.name}: no decodable audio or video track.`);
    const duration = await input.computeDuration();
    let fps = 0;
    if (v) {
      try {
        fps = Math.round((await v.computePacketStats(60)).averagePacketRate * 100) / 100;
      } catch {
        fps = 30;
      }
    }
    const timeOffset = Math.max(0, await input.getFirstTimestamp().catch(() => 0));
    return {
      ...base,
      kind: hasVideo ? 'video' : 'audio',
      duration: duration - timeOffset,
      width: v ? await v.getDisplayWidth() : 0,
      height: v ? await v.getDisplayHeight() : 0,
      fps,
      hasVideo,
      hasAudio,
      timeOffset,
    };
  } finally {
    input.dispose();
  }
}
