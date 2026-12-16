import { useEffect, useRef, useState } from 'react';
import { player } from '../render/player';
import { deleteSelection, duplicateSelection, redoEdit, select, splitAtPlayhead, undoEdit } from '../store/actions';
import { filesFromDrop, importFiles } from '../store/media';
import { getState, setState, useStore } from '../store/store';
import { ExportDialog } from './ExportDialog';
import { Header } from './Header';
import { Inspector } from './Inspector';
import { LeftPanel } from './LeftPanel';
import { Logo } from './icons';
import { Preview } from './Preview';
import { StatusBar } from './StatusBar';
import { Timeline } from './Timeline';

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable]')) return;
      if (getState().exportOpen) return;
      const mod = e.metaKey || e.ctrlKey;
      const fps = getState().ed.doc.canvas.fps || 30;
      if (e.code === 'Space') {
        e.preventDefault();
        player.toggle();
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redoEdit();
        else undoEdit();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redoEdit();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        select(Object.keys(getState().ed.doc.clips));
      } else if (!mod && (e.key === 's' || e.key === 'S' || e.key === 'b')) {
        e.preventDefault();
        splitAtPlayhead();
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        deleteSelection(e.shiftKey);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        player.seek(player.time - (e.shiftKey ? 1 : 1 / fps));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        player.seek(player.time + (e.shiftKey ? 1 : 1 / fps));
      } else if (e.key === 'Home') {
        player.seek(0);
      } else if (e.key === 'End') {
        player.seek(player.duration);
      } else if (e.key === 'Escape') {
        select([]);
      } else if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        setState({ zoom: Math.min(400, getState().zoom * 1.25) });
      } else if (mod && e.key === '-') {
        e.preventDefault();
        setState({ zoom: Math.max(4, getState().zoom / 1.25) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-12 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="glass anim-rise flex max-w-xl items-center gap-2.5 rounded-xl px-3.5 py-2 text-[12.5px] text-text">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.kind === 'error' ? 'bg-bad shadow-[0_0_8px_rgb(240_106_106/0.8)]' : t.kind === 'ok' ? 'bg-ok shadow-[0_0_8px_rgb(60_203_139/0.8)]' : 'bg-sky shadow-[0_0_8px_rgb(18_181_203/0.8)]'}`}
          />
          <span className={t.kind === 'error' ? 'text-[#f7c2c2]' : ''}>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export function App() {
  useShortcuts();
  const booted = useStore((s) => s.booted);
  const playing = useStore((s) => s.playing);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const [timelineH, setTimelineH] = useState(310);

  // Keep the player in step with the document, selection and play state.
  useEffect(() => {
    player.setDoc(getState().ed.doc);
    const unsub = useStore.subscribe((s, prev) => {
      if (s.ed.doc !== prev.ed.doc) player.setDoc(s.ed.doc);
    });
    const unsubPlay = player.onState((playing) => setState({ playing }));
    return () => {
      unsub();
      unsubPlay();
    };
  }, []);

  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');

  const resize = (e: React.PointerEvent) => {
    const y0 = e.clientY;
    const h0 = timelineH;
    const move = (ev: PointerEvent) => setTimelineH(Math.min(window.innerHeight - 220, Math.max(150, h0 - (ev.clientY - y0))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div
      className="flex h-full flex-col"
      data-playing={playing}
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        depth.current++;
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setDragging(false);
      }}
      onDragOver={(e) => isFileDrag(e) && e.preventDefault()}
      onDrop={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        depth.current = 0;
        setDragging(false);
        void filesFromDrop(e.dataTransfer).then(importFiles);
      }}
    >
      <Header />
      <div className="grid min-h-0 flex-1 grid-cols-[76px_312px_minmax(0,1fr)_312px] gap-1.5 pr-1.5">
        <LeftPanel />
        <Preview />
        <Inspector />
      </div>
      <div
        className="group relative z-10 h-2 shrink-0 cursor-ns-resize"
        onPointerDown={resize}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize timeline"
      >
        <span className="absolute left-1/2 top-1/2 h-1 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/[0.08] transition-colors group-hover:bg-sky/70" />
      </div>
      <div style={{ height: timelineH }} className="shrink-0 px-1.5">
        <Timeline />
      </div>
      <StatusBar />
      <ExportDialog />
      <Toasts />
      {dragging && (
        <div className="anim-fade pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-bg/60 backdrop-blur-[6px]">
          <div className="glass anim-rise rounded-2xl p-2">
            <div className="rounded-xl border border-dashed border-sky/50 px-14 py-10 text-center">
              <div className="text-[15px] font-semibold text-text">Drop to import</div>
              <div className="mt-1.5 font-mono text-[11px] text-sky">Files stay on this computer</div>
            </div>
          </div>
        </div>
      )}
      {!booted && (
        <div className="stage fixed inset-0 z-[80] flex flex-col items-center justify-center gap-4">
          <Logo className="anim-breathe h-10 w-10 text-sky" />
          <span className="label">Restoring project…</span>
        </div>
      )}
    </div>
  );
}
