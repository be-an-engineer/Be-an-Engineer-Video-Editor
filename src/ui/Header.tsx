import { useEffect, useRef, useState } from 'react';
import { diffProjects, summarizeDiff } from '../core/diff';
import { FORMAT_PRESETS } from '../core/presets';
import { formatTime } from '../core/timeline';
import type { PresetId } from '../core/types';
import { dispatch, redoEdit, session, setPreset, undoEdit } from '../store/actions';
import { stopVoiceover } from '../store/audio';
import { downloadProjectFile, newProjectAction, openProjectFile } from '../store/media';
import { setState, useStore } from '../store/store';
import { Button, IconButton } from './controls';
import { IconChevron, IconDownload, IconFilePlus, IconFolder, IconLock, IconRedo, IconSave, IconStop, IconUndo, Logo } from './icons';

function RecPill() {
  const rec = useStore((s) => s.recording);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [rec]);
  if (!rec) return null;
  return (
    <div className="anim-rise flex items-center gap-2 rounded-full border border-rec/40 bg-rec/10 py-1 pl-3 pr-1 text-[12px]">
      <span className="rec-pulse h-2 w-2 rounded-full bg-rec" />
      <b className="font-semibold text-rec">REC</b>
      <span className="font-mono tabular-nums text-text">{formatTime((now - rec.since) / 1000)}</span>
      <Button small variant="plain" className="rounded-full" onClick={() => void stopVoiceover()}><IconStop width={12} height={12} /> Stop</Button>
    </div>
  );
}

export function Header() {
  const ed = useStore((s) => s.ed);
  const d = ed.doc;
  const locked = !!ed.session?.locked;
  const [menu, setMenu] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const presetValue: PresetId = d.canvas.preset;
  const recording = useStore((s) => !!s.recording);

  return (
    <header className="relative z-30 flex h-[52px] shrink-0 items-center gap-2 px-3">
      <div className="flex w-[300px] shrink-0 items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[radial-gradient(120%_120%_at_30%_10%,#1d3c48,#0b1218)] ring-1 ring-white/10">
          <Logo className="h-[18px] w-[18px] text-sky drop-shadow-[0_0_6px_rgb(31_196_216/0.6)]" />
        </span>
        <div className="relative min-w-0">
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            className="flex items-center gap-1 rounded-md px-1 text-[10.5px] font-medium text-faint hover:text-muted"
          >
            Be an Engineer <IconChevron width={11} height={11} />
          </button>
          <input
            aria-label="Project name"
            className="-mt-0.5 block h-6 w-52 rounded-md border border-transparent bg-transparent px-1 text-[13.5px] font-semibold text-text transition-colors hover:border-line focus:border-sky/50 focus:bg-white/[0.04] focus:outline-none"
            defaultValue={d.name}
            key={d.id + d.name}
            onBlur={(e) => e.target.value.trim() !== d.name && dispatch({ type: 'rename_project', name: e.target.value.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          {menu && (
            <div className="glass anim-rise absolute left-0 top-11 z-50 w-60 rounded-xl p-1.5" onMouseLeave={() => setMenu(false)}>
              {([
                [<IconFilePlus width={15} height={15} />, 'New project', () => { if (confirm('Start a new project? The current one is replaced (export or save it first).')) void newProjectAction(); }],
                [<IconFolder width={15} height={15} />, 'Open project file…', () => fileRef.current?.click()],
                [<IconSave width={15} height={15} />, 'Save project file', () => downloadProjectFile()],
              ] as const).map(([icon, label, fn]) => (
                <button key={label} type="button" className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-text hover:bg-white/[0.08]" onClick={() => { setMenu(false); fn(); }}>
                  <span className="text-muted">{icon}</span>
                  {label}
                </button>
              ))}
            </div>
          )}
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void openProjectFile(f); e.target.value = ''; }} />
        </div>
      </div>

      <div className="flex items-center gap-0.5">
        <IconButton label={locked ? 'Undo is locked while the agent works' : 'Undo (⌘Z)'} disabled={locked || !ed.past.length} onClick={() => undoEdit()}>
          <IconUndo width={17} height={17} />
        </IconButton>
        <IconButton label="Redo (⇧⌘Z)" disabled={locked || !ed.future.length} onClick={() => redoEdit()}>
          <IconRedo width={17} height={17} />
        </IconButton>
        {ed.past.length > 0 && <span className="ml-1 hidden max-w-36 truncate text-[11px] text-fold xl:inline">{ed.past[ed.past.length - 1].label}</span>}
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        {recording && <RecPill />}
        {!recording && ed.session && (
          <div className="glass anim-rise flex min-w-0 items-center gap-2 rounded-full !border-warn/40 py-1 pl-3 pr-1 text-[12px]">
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-warn shadow-[0_0_8px_rgb(250_144_62/0.9)]" />
            <IconLock width={13} className="shrink-0 text-warn" />
            <span className="truncate"><b className="text-warn">Agent working:</b> {ed.session.reason}{ed.session.locked ? ' — undo locked' : ''}</span>
            {ed.session.locked ? <Button small variant="plain" className="rounded-full" onClick={() => session.unlock()}>Unlock</Button> : <span className="w-2" />}
          </div>
        )}
        {!recording && !ed.session && ed.review && (
          <div className="glass anim-rise flex min-w-0 items-center gap-2 rounded-full !border-sky/35 py-1 pl-3 pr-1 text-[12px]">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky shadow-[0_0_8px_rgb(31_196_216/0.9)]" />
            <span className="truncate"><b className="font-semibold text-sky">Review</b> <span className="text-muted">·</span> {ed.review.reason} · {summarizeDiff(diffProjects(ed.review.checkpoint, d))}</span>
            <Button small variant="ok" className="rounded-full" onClick={() => session.approve()}>Approve all</Button>
            <Button small variant="danger" className="rounded-full" onClick={() => session.revert()}>Revert all</Button>
          </div>
        )}
      </div>

      <label className="relative flex items-center">
        <span className="sr-only">Format</span>
        <select
          aria-label="Format"
          className="h-9 appearance-none rounded-[10px] border border-line bg-white/[0.04] pl-3 pr-8 text-[12.5px] font-medium text-text transition-colors hover:border-line-strong hover:bg-white/[0.06] focus:border-sky/50 focus:outline-none"
          value={presetValue}
          onChange={(e) => setPreset(e.target.value as PresetId)}
        >
          {FORMAT_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.ratio} · {p.label}</option>
          ))}
          {presetValue === 'custom' && <option value="custom">Custom {d.canvas.width}×{d.canvas.height}</option>}
        </select>
      </label>

      <Button variant="cta" className="!h-9 !px-4" onClick={() => setState({ exportOpen: true })} disabled={!Object.keys(d.clips).length}>
        <IconDownload width={15} height={15} strokeWidth={2.2} /> Export
      </Button>
    </header>
  );
}
