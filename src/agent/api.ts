// The agent-facing surface of the editor. The MCP bridge forwards tool calls
// here, and it is also exposed as `window.bee` for scripting and tests. It
// only ever edits through the same command protocol and history as the UI.

import { placeWords } from '../ai/captions';
import { detectSilences, DEFAULT_SILENCE, trackSilences, type SilenceOptions } from '../ai/silence';
import type { Command } from '../core/commands';
import { diffProjects, summarizeDiff } from '../core/diff';
import { tackStatus } from '../core/tacks';
import { clipEnd, clipsOnTrack, projectDuration } from '../core/timeline';
import type { Id, Project } from '../core/types';
import { exportProject, type ExportOptions } from '../render/export';
import { player } from '../render/player';
import { dispatch, session, undoEdit } from '../store/actions';
import { envelopes, speechTrackId } from '../store/assistants';
import { importFiles } from '../store/media';
import { doc, getState, setState } from '../store/store';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export const PROTOCOL_HELP = `Edit with apply_commands. Times are seconds on the timeline unless named "in" (source seconds).
Commands (JSON, field "type"):
- set_master {master:{gainDb?, limiter?}}   volume of the whole mix in dB and a soft limiter (same in preview and export)
- set_canvas {canvas:{width,height,fps,background,preset}}  presets: vertical 1080x1920, square 1080x1080, portrait 1080x1350, landscape 1920x1080
- add_track {kind:"video"|"audio"|"text", name?, index?}
- update_track {trackId, patch:{name?,muted?,hidden?,locked?}}   remove_track {trackId}
- add_clip {clip:{type:"media",assetId,start,trackId?,duration?,in?,speed?,volume?,fadeIn?,fadeOut?,transform?,effects?}}
- add_clip {clip:{type:"text",text,start,duration?,trackId?,role?:"title"|"caption",style?,transform?,words?,counter?:{keys:[{t,v,ease?}],prefix?,suffix?}}}
- add_clip {clip:{type:"camera",start,duration,trackId,transform?:{x,y,scale}}}   pans/zooms every layer on the tracks below it
- any clip: anim?:{x|y|scale|rotation|opacity:[{t,v,ease?:"linear"|"smooth"|"hold"}]} (t = seconds from the clip's start), parallax?:0..1 (camera depth)
- media clips: effects.key?:{threshold,softness,fringe,spill,warm?,crop:{top,bottom,left,right}} (green screen; warm 0..1 = also pull green out of solid warm pixels, for a fast blurred hand; choke 0..4 px = pull the edge in; rim 0..1 = a dark outline at the silhouette takes the colour of the subject next to it; solid = up to 4 rects {x,y,w,h} in source fractions that are always subject), transform.flipX
- update_clip {clipId, patch:{start?,duration?,trackId?,in?,speed?,volume?,fadeIn?,fadeOut?,duck?:{level 0..1,ranges:[[start,end],...]}|null,text?,transform?:{x,y,scale,rotation,opacity,fit},effects?:{brightness,contrast,saturation,blur,blend},style?}}
- remove_clips {clipIds, ripple?}   split_clip {clipId, at}
- cut_range {start, end, trackIds?}   removes the range and pulls later content left (all unlocked tracks by default)
- speed_range {start, end, speed}   plays that stretch of the whole timeline faster/slower on every track (keyframes follow) and pulls later content along
- ripple_shift {from, delta, trackIds?}
- create_tacks {tacks:[{start,end,text,kind?:"note"|"question"|"suggestion",color?,trackId?,suggestion?:<command>}]}
- update_tack {tackId, patch}   delete_tacks {tackIds}
- batch {label?, commands:[...]}   one undo step
Transform x/y are offsets from centre as a fraction of canvas size. Clips may not overlap on a track.
Work inside begin_agent_session / end_agent_session so the user can review a diff and approve or revert it.`;

function summary(d: Project) {
  return {
    name: d.name,
    canvas: d.canvas,
    duration: r3(projectDuration(d)),
    assets: Object.values(d.assets).map((a) => ({
      id: a.id, name: a.name, kind: a.kind, duration: r3(a.duration), width: a.width, height: a.height, hasAudio: a.hasAudio,
      transcript: !!getState().transcripts[a.id], connected: getState().media[a.id] === 'ready',
    })),
    tracks: d.tracks.map((t) => ({
      id: t.id, kind: t.kind, name: t.name, muted: t.muted, hidden: t.hidden, locked: t.locked,
      clips: clipsOnTrack(d, t.id).map((c) =>
        c.type === 'media'
          ? { id: c.id, start: r3(c.start), end: r3(clipEnd(c)), asset: d.assets[c.assetId]?.name, assetId: c.assetId, in: r3(c.in), speed: c.speed, volume: c.volume }
          : c.type === 'camera'
            ? { id: c.id, start: r3(c.start), end: r3(clipEnd(c)), camera: true, animated: Object.keys(c.anim ?? {}) }
            : { id: c.id, start: r3(c.start), end: r3(clipEnd(c)), text: c.text, role: c.role },
      ),
    })),
    tacks: tacks(d),
    session: getState().ed.session ? { reason: getState().ed.session!.reason, undoLocked: getState().ed.session!.locked } : null,
    reviewPending: !!getState().ed.review,
    playhead: r3(player.time),
    selection: getState().selection,
  };
}

function tacks(d: Project) {
  return Object.values(d.tacks)
    .sort((a, b) => a.start - b.start)
    .map((t) => ({ id: t.id, start: r3(t.start), end: r3(t.end), kind: t.kind, text: t.text, author: t.author, status: tackStatus(d, t), suggestion: t.suggestion }));
}

function ok<T>(v: T) {
  return v;
}

function fail(msg: string): never {
  throw new Error(msg);
}

export const agentApi = {
  help: () => ok({ protocol: PROTOCOL_HELP }),

  read_project: ({ view = 'summary' }: { view?: 'summary' | 'full' | 'tacks' } = {}) => {
    const d = doc();
    if (view === 'full') return d;
    if (view === 'tacks') return tacks(d);
    return summary(d);
  },

  apply_commands: ({ commands, label }: { commands: Command[]; label?: string }) => {
    if (!Array.isArray(commands) || !commands.length) fail('commands must be a non-empty array');
    const before = doc();
    const r = dispatch(commands.length === 1 ? commands[0] : { type: 'batch', label, commands }, { source: 'agent', label, quiet: true });
    if (!r.ok) fail(r.error!);
    const d = diffProjects(before, doc());
    return { ok: true, changes: summarizeDiff(d), duration: r3(projectDuration(doc())) };
  },

  begin_agent_session: ({ reason }: { reason: string }) => {
    session.begin(reason);
    return { ok: true, note: 'Checkpoint taken; user undo is locked until end_agent_session.' };
  },

  end_agent_session: () => {
    const s = getState().ed.session;
    if (!s) return { ok: true, note: 'No session was running' };
    const d = diffProjects(s.checkpoint, doc());
    session.end();
    return { ok: true, review: summarizeDiff(d), note: 'The user now sees the diff and can approve or revert it.' };
  },

  undo: () => {
    undoEdit('agent');
    return { ok: true, duration: r3(projectDuration(doc())) };
  },

  detect_silences: ({ trackId, thresholdDb, minSilence, padding }: { trackId?: Id; thresholdDb?: number; minSilence?: number; padding?: number } = {}) => {
    const t = trackId ?? speechTrackId();
    if (!t) fail('No track with audio on the timeline');
    const opts: SilenceOptions = {
      thresholdDb: thresholdDb ?? DEFAULT_SILENCE.thresholdDb, minSilence: minSilence ?? DEFAULT_SILENCE.minSilence, padding: padding ?? DEFAULT_SILENCE.padding,
    };
    return trackSilences(doc(), t!, envelopes(), opts).map((s) => ({ start: r3(s.start), end: r3(s.end), clipId: s.clipId }));
  },

  detect_source_silences: ({ assetId, thresholdDb, minSilence, padding }: { assetId: Id; thresholdDb?: number; minSilence?: number; padding?: number }) => {
    const env = envelopes()[assetId] ?? fail('No audio analysis for that asset yet');
    return detectSilences(env, 0, env.duration, {
      thresholdDb: thresholdDb ?? 'auto', minSilence: minSilence ?? DEFAULT_SILENCE.minSilence, padding: padding ?? DEFAULT_SILENCE.padding,
    }).map((r) => ({ start: r3(r.start), end: r3(r.end) }));
  },

  get_transcript: ({ assetId }: { assetId: Id }) => {
    const t = getState().transcripts[assetId] ?? fail('No transcript for that asset; ask the user to transcribe it in the Transcript tab');
    const placed = placeWords(doc(), assetId, t.words);
    return {
      language: t.language,
      text: t.words.map((w) => w.text).join(' '),
      words: t.words.map((w, i) => ({ i, text: w.text, start: r3(w.start), end: r3(w.end) })),
      onTimeline: placed.map((w) => ({ i: w.index, start: r3(w.start), end: r3(w.end) })),
    };
  },

  seek: ({ time }: { time: number }) => {
    player.seek(time);
    return { ok: true, time: r3(player.time) };
  },

  capture_frame: async ({ time, full }: { time?: number; full?: boolean | number } = {}) => {
    if (typeof time === 'number') player.seek(time);
    await new Promise((r) => setTimeout(r, full ? 900 : 350));
    const blob = full ? await player.captureFull(typeof full === 'number' ? full : 1920) : await player.capture();
    if (!blob) fail('Preview is not visible');
    const buf = new Uint8Array(await blob!.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { mimeType: blob!.type || 'image/png', data: btoa(bin), time: r3(player.time) };
  },

  /** Import a file from a localhost URL (a still or sound an agent made); returns the new asset id. */
  import_url: async ({ url, name }: { url: string; name?: string }) => {
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) fail('import_url only reads from localhost');
    const r = await fetch(url);
    if (!r.ok) fail(`Could not fetch ${url}: ${r.status}`);
    const blob = await r.blob();
    const file = new File([blob], name ?? (url.split('/').pop() || 'import'), { type: blob.type });
    const { importOne } = await import('../store/media');
    return { assetId: await importOne({ file }) };
  },

  /** Render one of the built-in sound effects into the media library (reused if already there); returns its asset id. */
  make_sfx: async ({ id }: { id: string }) => {
    const { SFX, renderSfx } = await import('../audio/sfx');
    const fx = SFX.find((s) => s.id === id) ?? fail(`Unknown sound "${id}". Known: ${SFX.map((s) => s.id).join(', ')}`);
    const name = `${fx!.name} (sfx).wav`;
    const have = Object.values(doc().assets).find((a) => a.name === name);
    if (have) return { assetId: have.id };
    const { wavFile } = await import('../audio/wav');
    const { importOne } = await import('../store/media');
    return { assetId: await importOne({ file: wavFile(await renderSfx(id), `${fx!.name} (sfx)`) }) };
  },

  remove_asset: async ({ assetId }: { assetId: Id }) => {
    const { removeAsset } = await import('../store/media');
    await removeAsset(assetId);
    return { ok: true };
  },

  /** One clip's source frame as the compositor gets it (PNG, before keying): for tuning a key on real pixel values. */
  capture_source: async ({ clipId, time }: { clipId: Id; time?: number }) => {
    if (typeof time === 'number') player.seek(time);
    await new Promise((r) => setTimeout(r, 900));
    const blob = (await player.captureSource(clipId)) ?? fail('That clip has no frame at the playhead');
    const buf = new Uint8Array(await blob!.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { mimeType: 'image/png', data: btoa(bin), time: r3(player.time) };
  },

  /** The export's sound, rendered without the picture: a 16-bit WAV (base64) of exactly what an export would contain.
   *  For measuring loudness and checking every line before exporting. */
  render_audio: async () => {
    const { mixProject } = await import('../render/export');
    const { encodeWav } = await import('../audio/wav');
    const blob = encodeWav(await mixProject(doc()));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { mimeType: 'audio/wav', data: btoa(bin), seconds: r3(projectDuration(doc())) };
  },

  /** Play a stretch of the timeline and measure what the preview actually outputs: a level curve of the mix (dBFS, one value
   *  per `step` seconds) and, for every clip that should be heard, how its media element behaved (worst drift, seeks, time
   *  spent paused or seeking). `mute` keeps the speakers silent while measuring. This is how an agent "listens" to the preview. */
  probe_audio: async ({ from = 0, to, step = 0.05, mute = true }: { from?: number; to?: number; step?: number; mute?: boolean } = {}) => {
    const end = Math.min(to ?? projectDuration(doc()), projectDuration(doc()));
    player.pause();
    player.seek(from);
    await new Promise((r) => setTimeout(r, 600));
    player.play();
    player.setMonitor(!mute);
    const levels: [number, number][] = [];
    const clips: Record<string, { track: string; asset: string; via: 'buffer' | 'element'; samples: number; paused: number; seeking: number; notReady: number; maxDrift: number; seeks: number; gainMax: number }> = {};
    try {
      while (player.playing && player.time < end - 1e-3) {
        await new Promise((r) => setTimeout(r, step * 1000));
        const lv = player.level();
        levels.push([r3(player.time), Number.isFinite(lv) ? Math.round(lv * 10) / 10 : -120]);
        for (const s of player.slotsState()) {
          if (!s.clipId || s.drift === null || s.gain <= 0) continue;
          const c = (clips[s.clipId] ??= { track: s.track, asset: s.asset, via: 'element', samples: 0, paused: 0, seeking: 0, notReady: 0, maxDrift: 0, seeks: 0, gainMax: 0 });
          c.samples++;
          if (s.paused) c.paused++;
          if (s.seeking) c.seeking++;
          if (s.ready < 3) c.notReady++;
          c.maxDrift = Math.max(c.maxDrift, Math.abs(s.drift));
          c.seeks = Math.max(c.seeks, s.seeks);
          c.gainMax = Math.max(c.gainMax, s.gain);
        }
        for (const v of player.voicesState()) {
          if (!v.started) continue;
          const c = (clips[v.clipId] ??= { track: v.track, asset: v.asset, via: 'buffer', samples: 0, paused: 0, seeking: 0, notReady: 0, maxDrift: 0, seeks: 0, gainMax: 0 });
          c.samples++;
          c.gainMax = Math.max(c.gainMax, v.gain);
        }
      }
    } finally {
      player.pause();
      player.setMonitor(true);
    }
    return { audio: player.audioState, from, to: end, step, levels, clips };
  },

  play: ({ from }: { from?: number } = {}) => {
    if (typeof from === 'number') player.seek(from);
    player.play();
    return { ok: true, time: r3(player.time) };
  },

  pause: () => {
    player.pause();
    return { ok: true, time: r3(player.time) };
  },

  /** Reload the editor (picks up a rebuilt version). The project autosaves first. */
  reload: async () => {
    const { saveProject } = await import('../media/persist');
    await saveProject(doc());
    setTimeout(() => location.reload(), 150);
    return { ok: true };
  },

  /** Scripting/testing helpers (not exposed over MCP). */
  _importFiles: (files: File[]) => importFiles(files.map((file) => ({ file }))),
  /** Import a file the page can fetch (e.g. a still made by a script); returns the new asset id. */
  _importUrl: async (url: string, name?: string) => {
    const r = await fetch(url);
    if (!r.ok) fail(`Could not fetch ${url}: ${r.status}`);
    const blob = await r.blob();
    const file = new File([blob], name ?? (url.split('/').pop() || 'import'), { type: blob.type });
    const { importOne } = await import('../store/media');
    return importOne({ file });
  },
  _export: (opts: Partial<ExportOptions> = {}) => {
    const d = doc();
    return exportProject(d, { width: d.canvas.width, height: d.canvas.height, fps: d.canvas.fps, container: 'mp4', quality: 'high', ...opts });
  },
  _state: () => getState(),
  _transcribe: (assetId: Id, model = 'onnx-community/whisper-tiny_timestamped', language = 'english') =>
    import('../store/assistants').then((m) => m.transcribe(assetId, model, language)),
  _connectBridge: () => import('./bridge').then((m) => m.connectBridge()),
  _captions: (assetId: Id, preset = 'bold') => import('../store/assistants').then((m) => m.generateCaptions(assetId, preset)),
  _setState: (patch: Partial<ReturnType<typeof getState>>) => setState(patch),
  _addMusic: (styleId = 'tech', seed = 1) => import('../store/audio').then((m) => m.addMusic(styleId, seed)),
  _addSfx: (id = 'pop') => import('../store/audio').then((m) => m.addSfx(id)),
  _duck: (level = 0.3) => import('../store/audio').then((m) => m.duckMusic(level, true)),
};

export type AgentApi = typeof agentApi;
export type AgentMethod = Exclude<keyof AgentApi, `_${string}`>;

declare global {
  interface Window {
    bee: AgentApi;
  }
}

window.bee = agentApi;
