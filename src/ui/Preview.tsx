import { produce } from 'immer';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatTime, isActiveAt, projectDuration } from '../core/timeline';
import { player } from '../render/player';
import { dispatch } from '../store/actions';
import { doc, setState, useStore } from '../store/store';
import { Button, Toggle } from './controls';
import { IconPause, IconPlay, IconStepBack, IconStepFwd, IconToStart } from './icons';

export function TimeReadout({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const fps = useStore((s) => s.ed.doc.canvas.fps);
  useEffect(() => {
    const set = (t: number) => ref.current && (ref.current.textContent = formatTime(t, fps, true));
    set(player.time);
    return player.onTime(set);
  }, [fps]);
  return <span ref={ref} className={className} />;
}

export function Preview() {
  const canvas = useStore((s) => s.ed.doc.canvas);
  const duration = useStore((s) => projectDuration(s.ed.doc));
  const playing = useStore((s) => s.playing);
  const showSafe = useStore((s) => s.showSafeZones);
  const selection = useStore((s) => s.selection);
  const recording = useStore((s) => !!s.recording);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => {
      const pad = 24;
      const aw = Math.max(50, el.clientWidth - pad);
      const ah = Math.max(50, el.clientHeight - pad);
      const ratio = canvas.width / canvas.height;
      const w = Math.min(aw, ah * ratio);
      setBox({ w: Math.floor(w), h: Math.floor(w / ratio) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [canvas.width, canvas.height]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !box.w) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(1, (box.w * dpr) / canvas.width);
    c.width = Math.max(2, Math.round(canvas.width * scale));
    c.height = Math.max(2, Math.round(canvas.height * scale));
    player.attach(c);
    return () => player.attach(null);
  }, [box.w, box.h, canvas.width, canvas.height]);

  // Drag the selected layer around the frame. While dragging the player
  // renders a scratch copy of the document; one command lands on release.
  const drag = useRef<{ id: string; x0: number; y0: number; tx: number; ty: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const d = doc();
    const id = selection.length === 1 ? selection[0] : null;
    const c = id ? d.clips[id] : null;
    if (!c || !isActiveAt(c, player.time)) return;
    // Animated position and cameras are moved with keyframes, not by dragging.
    if (c.type === 'camera' || c.anim?.x?.length || c.anim?.y?.length) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id: c.id, x0: e.clientX, y0: e.clientY, tx: c.transform.x, ty: c.transform.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const nx = g.tx + (e.clientX - g.x0) / box.w;
    const ny = g.ty + (e.clientY - g.y0) / box.h;
    g.moved = true;
    player.setDoc(produce(doc(), (d) => {
      const c = d.clips[g.id];
      if (c) {
        c.transform.x = snap(nx);
        c.transform.y = snap(ny);
      }
    }));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const g = drag.current;
    drag.current = null;
    if (!g?.moved) return;
    const nx = snap(g.tx + (e.clientX - g.x0) / box.w);
    const ny = snap(g.ty + (e.clientY - g.y0) / box.h);
    const r = dispatch({ type: 'update_clip', clipId: g.id, patch: { transform: { x: nx, y: ny } } }, { label: 'Move layer' });
    if (!r.ok) player.setDoc(doc());
  };

  const vertical = canvas.height / canvas.width > 1.6;
  const step = 1 / (canvas.fps || 30);

  return (
    <div className="island flex min-h-0 min-w-0 flex-col overflow-hidden">
      <div ref={wrapRef} className="stage flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        {recording && (
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-semibold text-rec backdrop-blur">
            <span className="rec-pulse h-2 w-2 rounded-full bg-rec" /> Recording voiceover
          </div>
        )}
        <div
          className={`relative overflow-hidden rounded-[6px] transition-shadow duration-700 ${recording ? 'shadow-[0_0_0_2px_rgb(255_77_94/0.7),0_30px_90px_-24px_rgb(0_0_0/0.95)]' : playing ? 'shadow-[0_0_0_1px_rgb(31_196_216/0.35),0_30px_90px_-24px_rgb(0_0_0/0.95),0_0_70px_-12px_rgb(31_196_216/0.22)]' : 'shadow-[0_0_0_1px_rgb(255_255_255/0.09),0_30px_90px_-24px_rgb(0_0_0/0.95)]'}`}
          style={{ width: box.w, height: box.h }}
        >
          <canvas
            ref={canvasRef}
            className="block h-full w-full cursor-grab active:cursor-grabbing"
            style={{ width: box.w, height: box.h }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={() => player.toggle()}
          />
          {showSafe && vertical && <SafeZones />}
          {duration === 0 && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <span className="text-[14px] font-semibold text-text">Start with a video</span>
              <span className="max-w-60 text-[12px] leading-relaxed text-muted">Drop video, audio or images anywhere in this window, or use Import in the Media panel.</span>
            </div>
          )}
        </div>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-line px-4 py-2">
        <span className="font-mono text-[13px] font-medium tabular-nums">
          <TimeReadout className="text-text" />
          <span className="text-fold"> / {formatTime(duration, canvas.fps, true)}</span>
        </span>
        <div className="flex items-center gap-1">
          <Button variant="plain" small title="Go to start (Home)" className="!h-7 !w-7 !px-0" onClick={() => player.seek(0)}><IconToStart width={15} /></Button>
          <Button variant="plain" small title="Previous frame (←)" className="!h-7 !w-7 !px-0" onClick={() => player.seek(player.time - step)}><IconStepBack width={15} /></Button>
          <button
            type="button"
            title="Play / pause (Space)"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => player.toggle()}
            className={`mx-1.5 flex h-10 w-10 items-center justify-center rounded-full bg-paper text-ink transition-[box-shadow,transform] duration-200 hover:scale-105 active:scale-95 ${playing ? 'shadow-[0_0_0_3px_rgb(18_181_203/0.35),0_0_22px_rgb(18_181_203/0.45)]' : 'shadow-[inset_0_1px_0_rgb(255_255_255/0.7),0_2px_8px_rgb(0_0_0/0.5)]'}`}
          >
            {playing ? <IconPause width={15} /> : <IconPlay width={15} />}
          </button>
          <Button variant="plain" small title="Next frame (→)" className="!h-7 !w-7 !px-0" onClick={() => player.seek(player.time + step)}><IconStepFwd width={15} /></Button>
          <span className="w-7" />
        </div>
        <span className="flex items-center justify-end gap-3">
          <LevelMeter />
          {vertical && <Toggle label="Safe zones" checked={showSafe} onChange={(v) => setState({ showSafeZones: v })} />}
          <span className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-faint">{canvas.width}×{canvas.height} · {canvas.fps} fps</span>
        </span>
      </div>
    </div>
  );
}

const snap = (v: number) => (Math.abs(v) < 0.012 ? 0 : Math.round(v * 1000) / 1000);

/** Where TikTok / Reels / Shorts put their own UI on a 9:16 frame. */
function SafeZones() {
  const z = 'absolute border-dashed border-white/25 bg-black/30';
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      <div className={`${z} inset-x-0 top-0 h-[11%] border-b`} />
      <div className={`${z} inset-x-0 bottom-0 h-[21%] border-t`} />
      <div className={`${z} bottom-[21%] right-0 top-[38%] w-[14%] border-l`} />
      <span className="absolute bottom-[21.5%] left-2 rounded bg-black/50 px-1.5 py-0.5 text-[9.5px] font-medium text-white/70">Platform UI</span>
    </div>
  );
}

/** Output level of the preview mix: -60..0 dBFS, amber above -6, red at clipping. Shows at a glance that a clip is (not) heard. */
function LevelMeter() {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let shown = -60;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const el = bar.current;
      if (!el) return;
      const db = Math.max(-60, Math.min(0, player.level()));
      shown = db > shown ? db : shown - 1.2; // fast up, slow down
      el.style.width = `${((shown + 60) / 60) * 100}%`;
      el.style.background = shown > -1 ? '#f06a6a' : shown > -6 ? '#fa903e' : '#3ccb8b';
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <span title="Sound level of the preview" className="relative block h-1.5 w-16 overflow-hidden rounded-full bg-white/[0.08]">
      <span ref={bar} className="absolute inset-y-0 left-0 rounded-full" style={{ width: 0 }} />
    </span>
  );
}
