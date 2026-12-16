import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { diffProjects } from '../core/diff';
import { tackStatus } from '../core/tacks';
import { clipEnd, formatTime, projectDuration, snapPoints } from '../core/timeline';
import type { Clip, Id, MediaClip, Project, Track, TrackKind } from '../core/types';
import { player } from '../render/player';
import { addAssetToTimeline, addCamera, deleteSelection, dispatch, duplicateSelection, select, splitAtPlayhead } from '../store/actions';
import { doc, getState, setState, useStore } from '../store/store';
import { displayName, isSfx, isVoice } from '../store/audio';
import { IconButton, rangeFill } from './controls';
import { IconCopy, IconEye, IconEyeOff, IconFilm, IconFit, IconLock, IconMusic, IconMute, IconPlus, IconRipple, IconSplit, IconTrash, IconType, IconVolume, IconZoomIn, IconZoomOut } from './icons';

const HEADER_W = 172;
const RULER_H = 26;
const TACK_H = 14;
const ROW_H: Record<TrackKind, number> = { video: 66, audio: 52, text: 38 };

type Ghost = { start: number; duration: number; trackId: Id; in?: number };

export function Timeline() {
  const d = useStore((s) => s.ed.doc);
  const review = useStore((s) => s.ed.review);
  const zoom = useStore((s) => s.zoom);
  const selection = useStore((s) => s.selection);
  const scroller = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(800);
  const [ghosts, setGhosts] = useState<Record<Id, Ghost> | null>(null);
  const [dropHint, setDropHint] = useState<{ trackId: Id; t: number } | null>(null);

  const duration = projectDuration(d);
  const contentW = Math.max(viewW - HEADER_W, (duration + 20) * zoom);
  const diff = useMemo(() => (review ? diffProjects(review.checkpoint, d) : null), [review, d]);
  const sel = useMemo(() => new Set(selection), [selection]);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Playhead follows the player without re-rendering React.
  useEffect(() => {
    const move = (t: number) => {
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${HEADER_W + t * getState().zoom}px)`;
      const el = scroller.current;
      if (el && player.playing) {
        const x = HEADER_W + t * getState().zoom;
        if (x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - HEADER_W - 40;
      }
    };
    move(player.time);
    return player.onTime(move);
  }, [zoom]);

  // Cmd/Ctrl + wheel zooms around the pointer.
  useEffect(() => {
    const el = scroller.current!;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left - HEADER_W + el.scrollLeft;
      const t = px / getState().zoom;
      const z = Math.min(400, Math.max(4, getState().zoom * Math.exp(-e.deltaY * 0.0025)));
      setState({ zoom: z });
      requestAnimationFrame(() => (el.scrollLeft = t * z - (e.clientX - rect.left - HEADER_W)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const timeAt = (clientX: number) => {
    const el = scroller.current!;
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left - HEADER_W + el.scrollLeft) / zoom);
  };

  // --- scrubbing on the ruler / empty lanes
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    player.seek(timeAt(e.clientX));
    const move = (ev: PointerEvent) => player.seek(timeAt(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // --- clip drag / trim
  const startClipDrag = (e: React.PointerEvent, clip: Clip, mode: 'move' | 'trim-start' | 'trim-end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const track = d.tracks.find((t) => t.id === clip.trackId);
    let ids = selection;
    if (e.shiftKey || e.metaKey) {
      ids = sel.has(clip.id) ? selection.filter((x) => x !== clip.id) : [...selection, clip.id];
      select(ids);
      return;
    }
    if (!sel.has(clip.id)) {
      ids = [clip.id];
      select(ids);
    }
    if (track?.locked) return;
    const moving = mode === 'move' ? ids.map((id) => d.clips[id]).filter(Boolean) : [clip];
    const x0 = e.clientX;
    const exclude = new Set(moving.map((c) => c.id));
    const points = [...snapPoints(d, exclude), player.time];
    const snapTol = 8 / zoom;
    let moved = false;
    let latest: Record<Id, Ghost> | null = null;

    const snap = (t: number) => {
      let best = t;
      let dist = snapTol;
      for (const p of points) {
        if (Math.abs(p - t) < dist) {
          dist = Math.abs(p - t);
          best = p;
        }
      }
      return best;
    };

    const onMove = (ev: PointerEvent) => {
      const dt = (ev.clientX - x0) / zoom;
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      const g: Record<Id, Ghost> = {};
      if (mode === 'move') {
        // Snap whichever edge of the grabbed clip is closest to a snap point.
        let delta = dt;
        const s = snap(clip.start + dt);
        const en = snap(clipEnd(clip) + dt);
        if (s !== clip.start + dt) delta = s - clip.start;
        else if (en !== clipEnd(clip) + dt) delta = en - clipEnd(clip);
        delta = Math.max(delta, -Math.min(...moving.map((c) => c.start)));
        // Single clip may hop to another track of the same kind.
        let targetTrack = clip.trackId;
        if (moving.length === 1) {
          const row = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('[data-track]') as HTMLElement | null;
          const tid = row?.dataset.track;
          const tk = tid ? d.tracks.find((t) => t.id === tid) : null;
          if (tk && track && tk.kind === track.kind && !tk.locked) targetTrack = tk.id;
        }
        for (const c of moving) g[c.id] = { start: c.start + delta, duration: c.duration, trackId: moving.length === 1 ? targetTrack : c.trackId };
      } else {
        const asset = clip.type === 'media' ? d.assets[clip.assetId] : null;
        const speed = clip.type === 'media' ? clip.speed : 1;
        const unbounded = !asset || asset.kind === 'image';
        if (mode === 'trim-start') {
          let ns = snap(clip.start + dt);
          const minStart = unbounded ? 0 : Math.max(0, clip.start - (clip as MediaClip).in / speed);
          ns = Math.min(Math.max(ns, minStart), clipEnd(clip) - 0.05);
          const cut = ns - clip.start;
          g[clip.id] = { start: ns, duration: clip.duration - cut, trackId: clip.trackId, ...(clip.type === 'media' ? { in: clip.in + cut * speed } : {}) };
        } else {
          let ne = snap(clipEnd(clip) + dt);
          const maxEnd = unbounded ? Infinity : clip.start + (asset!.duration - (clip as MediaClip).in) / speed;
          ne = Math.max(Math.min(ne, maxEnd), clip.start + 0.05);
          g[clip.id] = { start: clip.start, duration: ne - clip.start, trackId: clip.trackId };
        }
      }
      latest = g;
      setGhosts(g);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGhosts(null);
      if (!moved || !latest) return;
      const cmds = Object.entries(latest).map(([id, g]) => ({
        type: 'update_clip' as const, clipId: id,
        patch: { start: g.start, duration: g.duration, ...(g.trackId !== d.clips[id].trackId ? { trackId: g.trackId } : {}), ...(g.in !== undefined ? { in: g.in } : {}) },
      }));
      dispatch(cmds.length === 1 ? cmds[0] : { type: 'batch', label: 'Move clips', commands: cmds }, { label: mode === 'move' ? 'Move' : 'Trim' });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // --- drops from the media bin
  const onDragOver = (e: React.DragEvent, track: Track) => {
    if (!e.dataTransfer.types.includes('application/x-bee-asset')) return;
    e.preventDefault();
    setDropHint({ trackId: track.id, t: timeAt(e.clientX) });
  };
  const onDrop = (e: React.DragEvent, track: Track) => {
    const id = e.dataTransfer.getData('application/x-bee-asset');
    setDropHint(null);
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const asset = doc().assets[id];
    if (!asset) return;
    const kind: TrackKind = asset.kind === 'audio' ? 'audio' : 'video';
    addAssetToTimeline(id, timeAt(e.clientX), track.kind === kind ? track.id : undefined);
  };

  const ticks = useMemo(() => rulerTicks(zoom, contentW), [zoom, contentW]);
  const tacks = Object.values(d.tacks);

  return (
    <div className="island flex h-full flex-col overflow-hidden">
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b border-line px-2">
        <IconButton label="Split at playhead (S)" onClick={splitAtPlayhead}><IconSplit width={17} height={17} /></IconButton>
        <IconButton label="Delete (⌫)" disabled={!selection.length} onClick={() => deleteSelection(false)}><IconTrash width={17} height={17} /></IconButton>
        <IconButton label="Delete and close the gap (⇧⌫)" disabled={!selection.length} onClick={() => deleteSelection(true)}><IconRipple width={17} height={17} /></IconButton>
        <IconButton label="Duplicate (⌘D)" disabled={!selection.length} onClick={duplicateSelection}><IconCopy width={17} height={17} /></IconButton>
        <span className="mx-2 h-5 w-px bg-line-strong" />
        <AddTrackMenu />
        <IconButton label="Add camera (pan and zoom everything below it)" onClick={addCamera}><IconFit width={16} height={16} /></IconButton>
        <span className="ml-auto flex items-center gap-1">
          <IconButton label="Zoom out (⌘−)" onClick={() => setState({ zoom: Math.max(4, zoom / 1.25) })}><IconZoomOut width={17} height={17} /></IconButton>
          <input aria-label="Zoom" type="range" min={4} max={400} value={zoom} style={rangeFill(zoom, 4, 400)} onChange={(e) => setState({ zoom: Number(e.target.value) })} className="w-28" />
          <IconButton label="Zoom in (⌘=)" onClick={() => setState({ zoom: Math.min(400, zoom * 1.25) })}><IconZoomIn width={17} height={17} /></IconButton>
          <IconButton label="Fit timeline to window" onClick={() => setState({ zoom: Math.min(400, Math.max(4, (viewW - HEADER_W - 40) / Math.max(1, duration))) })}><IconFit width={16} height={16} /></IconButton>
        </span>
      </div>

      <div ref={scroller} className="scroll-thin relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: HEADER_W + contentW }}>
          {/* ruler */}
          <div className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
            <div className="sticky left-0 z-30 border-b border-r border-line bg-panel" style={{ width: HEADER_W }} />
            <div className="relative flex-1 cursor-text border-b border-line bg-panel/95 backdrop-blur" onPointerDown={scrub}>
              {ticks.map(({ t, major }) => (
                <div key={t} className="absolute top-0 h-full" style={{ left: t * zoom }}>
                  <div className={`w-px ${major ? 'mt-[10px] h-[14px] bg-white/20' : 'mt-[18px] h-1.5 bg-white/10'}`} />
                  {major && <span className="absolute left-1.5 top-1 font-mono text-[9.5px] tabular-nums text-faint">{formatTime(t)}</span>}
                </div>
              ))}
            </div>
          </div>

          {/* tacks lane */}
          <div className="flex" style={{ height: TACK_H }}>
            <div className="sticky left-0 z-10 flex items-center border-b border-r border-line bg-panel px-2" style={{ width: HEADER_W }}>
              <span className="caps">Tacks</span>
            </div>
            <div className="relative flex-1 border-b border-line bg-black/20" onPointerDown={scrub}>
              {tacks.map((t) => {
                const st = tackStatus(d, t);
                return (
                  <div
                    key={t.id}
                    title={`${t.text}${st === 'outdated' ? ' (outdated: content changed)' : ''}`}
                    className={`absolute top-[4px] h-[8px] cursor-pointer rounded-full transition-[filter] hover:brightness-125 ${st === 'resolved' ? 'opacity-30' : ''}`}
                    style={{
                      left: t.start * zoom, width: Math.max(4, (t.end - t.start) * zoom), backgroundColor: t.color,
                      backgroundImage: st === 'outdated' ? 'repeating-linear-gradient(135deg,rgba(0,0,0,.45) 0 3px,transparent 3px 6px)' : undefined,
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      player.seek(t.start);
                      setState({ leftTab: 'agent' });
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* tracks */}
          {d.tracks.map((track) => (
            <TrackRow
              key={track.id}
              track={track}
              doc={d}
              zoom={zoom}
              ghosts={ghosts}
              sel={sel}
              diffStatus={diff?.status}
              removed={diff ? diff.removed.filter((c) => c.trackId === track.id) : []}
              dropHint={dropHint?.trackId === track.id ? dropHint.t : null}
              onLanePointerDown={(e) => {
                select([]);
                scrub(e);
              }}
              onClipPointerDown={startClipDrag}
              onDragOver={(e) => onDragOver(e, track)}
              onDragLeave={() => setDropHint(null)}
              onDrop={(e) => onDrop(e, track)}
            />
          ))}
          <div className="h-10" />

          {/* playhead */}
          <div ref={playheadRef} className="playhead-glow pointer-events-none absolute left-0 top-0 z-20 h-full w-[2px] -ml-px rounded-full bg-sky" style={{ transform: `translateX(${HEADER_W + player.time * zoom}px)` }}>
            <div className="sticky top-1 -ml-[5px] h-[14px] w-3 rounded-[4px] bg-sky shadow-[0_0_8px_rgb(31_196_216/0.8)]" />
          </div>
        </div>
      </div>
    </div>
  );
}

function rulerTicks(zoom: number, width: number): { t: number; major: boolean }[] {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const major = steps.find((s) => s * zoom >= 80) ?? 600;
  const minor = major / (major >= 10 ? 5 : major >= 2 ? 4 : 5);
  const out: { t: number; major: boolean }[] = [];
  const end = width / zoom;
  for (let t = 0; t <= end; t += minor) {
    const r = Math.round(t * 1000) / 1000;
    out.push({ t: r, major: Math.abs(r / major - Math.round(r / major)) < 1e-6 });
  }
  return out;
}

interface RowProps {
  track: Track;
  doc: Project;
  zoom: number;
  ghosts: Record<Id, Ghost> | null;
  sel: Set<Id>;
  diffStatus?: Map<Id, 'added' | 'modified'>;
  removed: Clip[];
  dropHint: number | null;
  onLanePointerDown: (e: React.PointerEvent) => void;
  onClipPointerDown: (e: React.PointerEvent, c: Clip, mode: 'move' | 'trim-start' | 'trim-end') => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
}

function TrackRow(p: RowProps) {
  const { track, doc: d, zoom, ghosts } = p;
  const h = ROW_H[track.kind];
  const clips = Object.values(d.clips).filter((c) => (ghosts?.[c.id]?.trackId ?? c.trackId) === track.id);
  const canRemove = d.tracks.filter((t) => t.kind === track.kind).length > 1 || clips.length === 0;
  const toggle = (key: 'muted' | 'hidden' | 'locked') => dispatch({ type: 'update_track', trackId: track.id, patch: { [key]: !track[key] } });
  return (
    <div className="flex" style={{ height: h }}>
      <div className="group sticky left-0 z-10 flex items-center gap-1 border-b border-r border-line bg-panel pl-2.5 pr-1.5" style={{ width: HEADER_W }}>
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${track.kind === 'video' ? 'bg-c-video/15 text-c-video' : track.kind === 'audio' ? 'bg-c-music/15 text-c-music' : 'bg-c-title/15 text-c-title'}`}>
          {track.kind === 'video' ? <IconFilm width={13} height={13} /> : track.kind === 'audio' ? <IconMusic width={13} height={13} /> : <IconType width={13} height={13} />}
        </span>
        <span className="min-w-0 flex-1 truncate pl-1 text-[12px] font-medium text-text" title={track.name}>{track.name}</span>
        {track.kind !== 'text' && (
          <button type="button" title={track.muted ? 'Unmute' : 'Mute'} className={`rounded p-0.5 ${track.muted ? 'text-bad' : 'text-fold hover:text-text'}`} onClick={() => toggle('muted')}>
            {track.muted ? <IconMute width={14} /> : <IconVolume width={14} />}
          </button>
        )}
        {track.kind !== 'audio' && (
          <button type="button" title={track.hidden ? 'Show' : 'Hide'} className={`rounded p-0.5 ${track.hidden ? 'text-bad' : 'text-fold hover:text-text'}`} onClick={() => toggle('hidden')}>
            {track.hidden ? <IconEyeOff width={14} /> : <IconEye width={14} />}
          </button>
        )}
        <button type="button" title={track.locked ? 'Unlock' : 'Lock'} className={`rounded p-0.5 ${track.locked ? 'text-warn' : 'text-fold hover:text-text'}`} onClick={() => toggle('locked')}>
          <IconLock width={13} />
        </button>
        {canRemove && (
          <button type="button" title="Remove track" className="hidden text-faint hover:text-bad group-hover:block" onClick={() => dispatch({ type: 'remove_track', trackId: track.id })}>×</button>
        )}
      </div>
      <div
        data-track={track.id}
        className={`relative flex-1 border-b border-line ${track.locked ? 'bg-[repeating-linear-gradient(135deg,transparent_0_8px,rgba(250,144,62,.05)_8px_16px)]' : 'bg-black/[0.14]'}`}
        onPointerDown={p.onLanePointerDown}
        onDragOver={p.onDragOver}
        onDragLeave={p.onDragLeave}
        onDrop={p.onDrop}
      >
        {p.removed.map((c) => (
          <div key={`rm_${c.id}`} className="pointer-events-none absolute top-1 bottom-1 rounded-md border border-dashed border-bad/80 bg-bad/10" style={{ left: c.start * zoom, width: Math.max(2, c.duration * zoom) }} title="Removed by agent" />
        ))}
        {clips.map((c) => (
          <ClipView
            key={c.id}
            clip={c}
            doc={d}
            zoom={zoom}
            ghost={ghosts?.[c.id] ?? null}
            selected={p.sel.has(c.id)}
            status={p.diffStatus?.get(c.id)}
            height={h}
            onPointerDown={p.onClipPointerDown}
          />
        ))}
        {p.dropHint !== null && <div className="playhead-glow pointer-events-none absolute top-0 h-full w-0.5 bg-sky" style={{ left: p.dropHint * zoom }} />}
      </div>
    </div>
  );
}

interface ClipProps {
  clip: Clip;
  doc: Project;
  zoom: number;
  ghost: Ghost | null;
  selected: boolean;
  status?: 'added' | 'modified';
  height: number;
  onPointerDown: (e: React.PointerEvent, c: Clip, mode: 'move' | 'trim-start' | 'trim-end') => void;
}

const ClipView = memo(function ClipView({ clip, doc: d, zoom, ghost, selected, status, height, onPointerDown }: ClipProps) {
  const start = ghost?.start ?? clip.start;
  const duration = ghost?.duration ?? clip.duration;
  const left = start * zoom;
  const width = Math.max(2, duration * zoom);
  const asset = clip.type === 'media' ? d.assets[clip.assetId] : null;
  const missing = useStore((s) => (asset ? s.media[asset.id] !== 'ready' : false));
  const ring = selected
    ? 'ring-2 ring-sky z-[5] shadow-[0_0_16px_rgb(18_181_203/0.45)]'
    : status === 'added' ? 'ring-2 ring-ok shadow-[0_0_10px_rgb(60_203_139/0.3)]'
    : status === 'modified' ? 'ring-2 ring-warn shadow-[0_0_10px_rgb(250_144_62/0.3)]'
    : 'shadow-[inset_0_1px_0_rgb(255_255_255/0.07)]';
  const isText = clip.type === 'text';
  const caption = clip.type === 'text' && clip.role === 'caption';
  const family = clip.type === 'camera' ? 'camera' : caption ? 'caption' : isText ? 'title' : asset?.kind === 'audio' ? (isVoice(asset) ? 'voice' : isSfx(asset) ? 'sfx' : 'music') : 'video';
  const bg = {
    caption: 'bg-[#2a2148] border-c-caption/45 hover:bg-[#31275a]',
    title: 'bg-[#3a2a10] border-c-title/45 hover:bg-[#45320f]',
    music: 'bg-[#0d2e26] border-c-music/40',
    voice: 'bg-[#112640] border-c-voice/45',
    sfx: 'bg-[#33270b] border-c-sfx/45',
    video: 'bg-[#141c2e] border-c-video/35',
    camera: 'bg-[#10262b] border-sky/45 hover:bg-[#12303a]',
  }[family];
  const label = clip.type === 'text' ? clip.text : clip.type === 'camera' ? 'Camera' : asset ? displayName(asset) : 'missing media';
  // Keyframe times (any animated property), shown as small diamonds along the bottom.
  const keyTimes = [...new Set(Object.values(clip.anim ?? {}).flatMap((ks) => (ks ?? []).map((k) => Math.round(k.t * 1000) / 1000)))]
    .filter((t) => t >= -1e-3 && t <= duration + 1e-3);
  const inPoint = ghost?.in ?? (clip.type === 'media' ? clip.in : 0);
  return (
    <div
      className={`absolute top-[3px] bottom-[3px] cursor-grab overflow-hidden rounded-lg border transition-[background-color,box-shadow] duration-100 ${bg} ${ring} ${ghost ? 'opacity-80' : ''}`}
      style={{ left, width }}
      onPointerDown={(e) => onPointerDown(e, clip, 'move')}
      onDoubleClick={() => player.seek(clip.start)}
      title={`${label} · ${formatTime(clip.start, 30, true)} → ${formatTime(clipEnd(clip), 30, true)}`}
    >
      {clip.type === 'media' && asset && (
        <ClipMedia clip={clip} assetId={asset.id} width={width} height={height - 8} zoom={zoom} inPoint={inPoint} family={family} />
      )}
      {clip.type === 'media' && clip.duck?.ranges.map(([a, b], i) => {
        const l = (Math.max(a, start) - start) * zoom;
        const r = (Math.min(b, start + duration) - start) * zoom;
        if (r - l < 1) return null;
        return <div key={i} className="pointer-events-none absolute bottom-0 top-[18px] bg-black/40" style={{ left: l, width: r - l, borderTop: '1.5px solid rgb(52 211 153 / 0.7)' }} />;
      })}
      {keyTimes.map((t) => (
        <span key={t} className="pointer-events-none absolute bottom-[3px] h-[7px] w-[7px] -translate-x-1/2 rotate-45 border border-black/60 bg-sky" style={{ left: Math.min(width - 4, Math.max(4, t * zoom)) }} />
      ))}
      <div className={`pointer-events-none absolute left-1.5 top-0.5 flex max-w-[calc(100%-8px)] items-center gap-1 ${isText ? '' : 'drop-shadow-[0_1px_1px_rgba(0,0,0,.9)]'}`}>
        <span className={`truncate text-[11px] font-medium ${family === 'title' ? 'text-[#fde3b5]' : family === 'caption' ? 'text-[#e4dcff]' : 'text-text'}`}>{label}</span>
        {clip.type === 'media' && clip.speed !== 1 && <span className="rounded bg-black/55 px-1 font-mono text-[9px] text-warn">{clip.speed}×</span>}
        {clip.type === 'text' && clip.role === 'caption' && <span className="rounded bg-c-caption/25 px-1 font-mono text-[8.5px] font-semibold uppercase text-c-caption">cc</span>}
        {missing && <span className="rounded bg-bad/80 px-1 font-mono text-[9px] text-white">offline</span>}
      </div>
      {width > 14 && (
        <>
          <div className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize rounded-l-md hover:bg-sky/70" onPointerDown={(e) => onPointerDown(e, clip, 'trim-start')} />
          <div className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize rounded-r-md hover:bg-sky/70" onPointerDown={(e) => onPointerDown(e, clip, 'trim-end')} />
        </>
      )}
    </div>
  );
});

const stripImages = new Map<string, HTMLImageElement>();
function loadImage(url: string, onload: () => void): HTMLImageElement {
  let img = stripImages.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    stripImages.set(url, img);
  }
  if (!img.complete) img.addEventListener('load', onload, { once: true });
  return img;
}

/** Filmstrip + waveform for a media clip, drawn into one canvas. */
const WAVE: Record<string, string> = { music: 'rgba(52,211,153,.8)', voice: 'rgba(96,165,250,.85)', sfx: 'rgba(251,191,36,.85)', video: 'rgba(230,232,238,.55)' };

function ClipMedia({ clip, assetId, width, height, zoom, inPoint, family }: { clip: MediaClip; assetId: Id; width: number; height: number; zoom: number; inPoint: number; family: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const thumbs = useStore((s) => s.thumbs[assetId]);
  const env = useStore((s) => s.analyses[assetId]?.envelope);
  const asset = useStore((s) => s.ed.doc.assets[assetId]);
  const [loaded, bump] = useState(0);
  const cw = Math.min(8192, Math.max(2, Math.round(width)));
  useEffect(() => {
    const c = ref.current;
    if (!c || !asset) return;
    c.width = cw;
    c.height = height;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, cw, height);
    const pxToSrc = (x: number) => inPoint + ((x / cw) * width / zoom) * clip.speed;
    const hasStrip = asset.kind !== 'audio' && thumbs?.strip;
    if (hasStrip) {
      const img = loadImage(thumbs!.strip!, () => bump((n) => n + 1));
      if (img.complete && img.naturalWidth) {
        const fh = height;
        const fw = (thumbs!.frameW / thumbs!.frameH) * fh;
        const interval = asset.kind === 'image' ? Infinity : asset.duration / thumbs!.stripCount;
        for (let x = 0; x < cw; x += fw) {
          const src = pxToSrc(x + fw / 2);
          const idx = Number.isFinite(interval) ? Math.min(thumbs!.stripCount - 1, Math.max(0, Math.floor(src / interval))) : 0;
          ctx.drawImage(img, idx * thumbs!.frameW, 0, thumbs!.frameW, thumbs!.frameH, x, 0, fw, fh);
        }
        ctx.fillStyle = 'rgba(11,15,23,.38)';
        ctx.fillRect(0, 0, cw, fh);
      }
    }
    if (env && asset.hasAudio) {
      const waveH = asset.kind === 'audio' ? Math.round((height - 16) / 2) : Math.round(height * 0.4);
      const base = asset.kind === 'audio' ? 16 + waveH : height;
      ctx.fillStyle = WAVE[family] ?? WAVE.video;
      for (let x = 0; x < cw; x++) {
        const a = Math.max(0, Math.floor(pxToSrc(x) * env.rate));
        const b = Math.max(a + 1, Math.floor(pxToSrc(x + 1) * env.rate));
        let pk = 0;
        for (let i = a; i < b && i < env.peak.length; i++) if (env.peak[i] > pk) pk = env.peak[i];
        const v = Math.min(1, Math.pow(pk * clip.volume, 0.6)) * waveH;
        ctx.fillRect(x, base - v, 1, asset.kind === 'audio' ? Math.max(1, v * 2) : v);
      }
    }
  }, [cw, height, inPoint, zoom, width, clip.speed, clip.volume, thumbs, env, asset, family, loaded]);
  return <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" />;
}

function AddTrackMenu() {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-muted transition-colors hover:bg-white/[0.07] hover:text-text"
      >
        <IconPlus width={15} height={15} /> Track
      </button>
      {open && (
        <div className="glass anim-rise absolute left-0 top-9 z-40 w-44 rounded-xl p-1.5" onMouseLeave={() => setOpen(false)}>
          {([
            ['video', 'Video track', <IconFilm width={14} height={14} />, 'text-c-video'],
            ['audio', 'Audio track', <IconMusic width={14} height={14} />, 'text-c-music'],
            ['text', 'Text track', <IconType width={14} height={14} />, 'text-c-title'],
          ] as const).map(([k, label, icon, color]) => (
            <button
              key={k}
              type="button"
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-text hover:bg-white/[0.08]"
              onClick={() => {
                setOpen(false);
                dispatch({ type: 'add_track', kind: k });
              }}
            >
              <span className={color}>{icon}</span>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
