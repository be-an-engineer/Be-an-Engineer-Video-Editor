import { useRef, type ReactNode } from 'react';
import { CAPTION_PRESETS, TITLE_STYLE } from '../core/presets';
import { formatTime } from '../core/timeline';
import type { Id } from '../core/types';
import { installApp } from '../pwa';
import { addAssetToTimeline, addText } from '../store/actions';
import { restyleCaptions } from '../store/assistants';
import { isMusic, isSfx, isVoice } from '../store/audio';
import { ACCEPT, importFiles, pickFiles, reconnectMedia, relinkAsset, removeAsset } from '../store/media';
import { setState, useStore, type LeftTab } from '../store/store';
import { AgentTab } from './AgentTab';
import { AudioPanel } from './AudioPanel';
import { Button, PanelHeader, Section } from './controls';
import { IconCaptions, IconFilm, IconImport, IconInstall, IconMusic, IconPlus, IconSparkles, IconType, IconX } from './icons';
import { TranscriptTab } from './TranscriptTab';

const TABS: { id: LeftTab; label: string; icon: (p: { width?: number; height?: number }) => ReactNode }[] = [
  { id: 'media', label: 'Media', icon: IconFilm },
  { id: 'audio', label: 'Audio', icon: IconMusic },
  { id: 'text', label: 'Text', icon: IconType },
  { id: 'transcript', label: 'Captions', icon: IconCaptions },
  { id: 'agent', label: 'AI Agent', icon: IconSparkles },
];

function Rail() {
  const tab = useStore((s) => s.leftTab);
  const tackCount = useStore((s) => Object.values(s.ed.doc.tacks).filter((t) => !t.resolved).length);
  const review = useStore((s) => !!s.ed.review || !!s.ed.session);
  const installable = useStore((s) => s.installable);
  return (
    <nav className="flex flex-col items-center gap-1 py-1" aria-label="Panels">
      {TABS.map(({ id, label, icon: Icon }) => {
        const on = tab === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            onClick={() => setState({ leftTab: id })}
            className={`group relative flex w-[64px] flex-col items-center gap-1 rounded-xl py-2.5 transition-colors duration-150 ${on ? 'bg-white/[0.07] text-text' : 'text-faint hover:bg-white/[0.04] hover:text-muted'}`}
          >
            <span className={`transition-colors ${on ? 'text-sky drop-shadow-[0_0_8px_rgb(31_196_216/0.5)]' : ''}`}>
              <Icon width={21} height={21} />
            </span>
            <span className="text-[10.5px] font-medium">{label}</span>
            {on && <span className="absolute -left-[6px] top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-sky" />}
            {id === 'agent' && (tackCount > 0 || review) && (
              <span className={`absolute right-2.5 top-1.5 min-w-4 rounded-full px-1 text-center text-[9px] font-bold leading-4 ${review ? 'bg-warn text-[#1a0d00]' : 'bg-sky text-[#03161a]'}`}>
                {review ? '!' : tackCount}
              </span>
            )}
          </button>
        );
      })}
      <div className="flex-1" />
      {installable && (
        <button
          type="button"
          onClick={() => void installApp()}
          title="Install as an app with its own Dock icon"
          className="mb-1 flex w-[64px] flex-col items-center gap-1 rounded-xl border border-sky/30 bg-sky/10 py-2.5 text-sky transition-colors hover:bg-sky/20"
        >
          <IconInstall width={19} height={19} />
          <span className="text-[10px] font-semibold">Install</span>
        </button>
      )}
    </nav>
  );
}

export function LeftPanel() {
  const tab = useStore((s) => s.leftTab);
  return (
    <>
      <Rail />
      <aside className="zen island flex min-h-0 flex-col overflow-hidden">
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          {tab === 'media' && <MediaTab />}
          {tab === 'audio' && <AudioPanel />}
          {tab === 'text' && <TextTab />}
          {tab === 'transcript' && (
            <>
              <PanelHeader title="Captions" subtitle="Transcribe, edit by text, auto-captions" />
              <TranscriptTab />
            </>
          )}
          {tab === 'agent' && (
            <>
              <PanelHeader title="AI Agent" subtitle="Pacing, review, tacks and Claude via MCP" />
              <AgentTab />
            </>
          )}
        </div>
      </aside>
    </>
  );
}

function MediaTab() {
  const allAssets = useStore((s) => s.ed.doc.assets);
  const thumbs = useStore((s) => s.thumbs);
  const media = useStore((s) => s.media);
  const inputRef = useRef<HTMLInputElement>(null);
  const relinkRef = useRef<HTMLInputElement>(null);
  const relinkId = useRef<Id | null>(null);
  // Generated music, effects and voiceovers live in the Audio panel.
  const list = Object.values(allAssets).filter((a) => !isMusic(a) && !isSfx(a) && !isVoice(a));
  const needsPermission = Object.values(media).some((m) => m === 'needs-permission');

  const open = async () => {
    const picked = await pickFiles();
    if (picked === null) inputRef.current?.click();
    else if (picked.length) await importFiles(picked);
  };

  return (
    <div>
      <PanelHeader title="Media" subtitle={list.length ? `${list.length} file${list.length === 1 ? '' : 's'} in this project` : 'Video, audio and images'} right={list.length > 0 && <Button small variant="ghost" onClick={open}><IconImport width={14} height={14} /> Import</Button>} />
      <div className="p-3">
        {!list.length && (
          <button
            type="button"
            onClick={open}
            className="group flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed border-line-strong bg-[radial-gradient(120%_90%_at_50%_0%,rgb(31_196_216/0.08),transparent_60%)] px-4 py-9 text-center transition-colors duration-200 hover:border-sky/60 hover:bg-sky/[0.04]"
          >
            <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky/15 text-sky ring-1 ring-sky/30 transition-transform duration-200 group-hover:scale-105">
              <IconImport width={22} height={22} />
            </span>
            <span className="text-[14px] font-semibold text-text">Import media</span>
            <span className="max-w-56 text-[12px] leading-relaxed text-faint">Drop files anywhere, or click to browse. Your files never leave this computer.</span>
          </button>
        )}
        <input ref={inputRef} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void importFiles(f.map((file) => ({ file }))); }} />
        <input
          ref={relinkRef} type="file" accept={ACCEPT} hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && relinkId.current) void relinkAsset(relinkId.current, { file: f }); }}
        />
        {needsPermission && (
          <Button variant="cta" className="mt-2 w-full" onClick={() => void reconnectMedia()}>Reconnect media files</Button>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-x-2.5 gap-y-3 px-3 pb-4">
        {list.map((a) => {
          const th = thumbs[a.id];
          const st = media[a.id] ?? 'ready';
          return (
            <li key={a.id} className="group relative">
              <div
                draggable={st === 'ready'}
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-bee-asset', a.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onDoubleClick={() => addAssetToTimeline(a.id)}
                className="relative aspect-video cursor-grab overflow-hidden rounded-xl bg-bg ring-1 ring-line transition-[box-shadow,transform] duration-200 group-hover:ring-2 group-hover:ring-sky/70"
                title={`${a.name}\nDouble-click or drag to the timeline`}
              >
                {th?.poster ? (
                  <img src={th.poster} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]" draggable={false} />
                ) : (
                  <div className="flex h-full items-center justify-center bg-[linear-gradient(135deg,#1b2333,#10141c)] text-faint">
                    {a.kind === 'audio' ? <IconMusic width={22} height={22} /> : <IconFilm width={22} height={22} />}
                  </div>
                )}
                {a.kind !== 'image' && <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/65 px-1.5 py-px font-mono text-[10px] font-medium text-white/90 backdrop-blur-sm">{formatTime(a.duration)}</span>}
                {st !== 'ready' && (
                  <button
                    type="button"
                    className="absolute inset-0 flex items-center justify-center bg-bg/75 text-[11px] font-semibold text-warn backdrop-blur-[2px]"
                    onClick={() => (st === 'needs-permission' ? void reconnectMedia() : (relinkId.current = a.id, relinkRef.current?.click()))}
                  >
                    {st === 'needs-permission' ? 'Click to reconnect' : 'Offline · relink'}
                  </button>
                )}
                <button
                  type="button"
                  title="Add to timeline"
                  aria-label="Add to timeline"
                  className="absolute bottom-1.5 left-1.5 flex h-7 w-7 items-center justify-center rounded-lg bg-sky text-[#03161a] opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100"
                  onClick={() => addAssetToTimeline(a.id)}
                >
                  <IconPlus width={16} height={16} strokeWidth={2.4} />
                </button>
                <button
                  type="button" title="Remove from project" aria-label="Remove from project"
                  className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-black/60 text-white/80 opacity-0 backdrop-blur-sm transition-opacity hover:bg-bad hover:text-white group-hover:opacity-100"
                  onClick={() => confirm(`Remove ${a.name} and all its clips?`) && void removeAsset(a.id)}
                >
                  <IconX width={13} height={13} />
                </button>
              </div>
              <p className="mt-1.5 truncate px-0.5 text-[11.5px] text-muted group-hover:text-text" title={a.name}>{a.name}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TextTab() {
  return (
    <div>
      <PanelHeader title="Text" subtitle="Titles land at the playhead" />
      <Section title="Titles">
        <button type="button" onClick={() => addText()} className="group relative overflow-hidden rounded-xl border border-line bg-[radial-gradient(120%_120%_at_0%_0%,#2a2410,#12151d_60%)] px-4 py-5 text-left transition-[border-color,transform] hover:-translate-y-px hover:border-c-title/60">
          <span style={{ fontFamily: TITLE_STYLE.font, fontWeight: TITLE_STYLE.weight }} className="text-[18px] text-text">Bad advice that works</span>
          <span className="mt-1.5 block text-[11px] text-faint">Title · pop in</span>
          <span className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-text opacity-0 transition-opacity group-hover:opacity-100"><IconPlus width={15} height={15} /></span>
        </button>
        <button
          type="button"
          onClick={() => addText('By order of thebeanengineer.com — ship it. Be an engineer.')}
          className="group relative overflow-hidden rounded-xl border border-line bg-[#12151d] px-4 py-4 text-left transition-[border-color,transform] hover:-translate-y-px hover:border-c-title/60"
        >
          <span className="font-mono text-[12.5px] text-text">By order of thebeanengineer.com — …</span>
          <span className="mt-1.5 block text-[11px] text-faint">Sign-off</span>
          <span className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-text opacity-0 transition-opacity group-hover:opacity-100"><IconPlus width={15} height={15} /></span>
        </button>
        <p className="text-[12px] leading-relaxed text-faint">Drag text on the preview to place it; style it in the inspector.</p>
      </Section>
      <Section title="Caption styles">
        <p className="text-[12px] leading-relaxed text-faint">Captions come from the transcript. Click a style to apply it to every caption.</p>
        <div className="grid grid-cols-1 gap-2">
          {CAPTION_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => restyleCaptions(p.id)}
              className="rounded-xl border border-line bg-[radial-gradient(120%_100%_at_50%_0%,#2a3346,#141925)] px-3 py-4 text-center transition-[border-color,transform] hover:-translate-y-px hover:border-c-caption/60"
            >
              <span
                style={{
                  fontFamily: `"${p.style.font}"`, fontWeight: p.style.weight, color: p.style.color,
                  textTransform: p.style.uppercase ? 'uppercase' : 'none', background: p.style.background ?? 'transparent',
                  WebkitTextStroke: p.style.strokeWidth ? `${Math.min(2, p.style.strokeWidth / 3)}px ${p.style.stroke}` : undefined,
                  padding: p.style.background ? '2px 8px' : 0, borderRadius: 4,
                }}
                className="text-[18px]"
              >
                Ship <span style={{ color: p.style.highlight }}>it</span> today
              </span>
              <span className="mt-2 block text-[11px] text-faint">{p.label}</span>
            </button>
          ))}
        </div>
      </Section>
    </div>
  );
}
