import { useEffect, useRef, useState } from 'react';
import { MUSIC_STYLES, type MusicStyle } from '../audio/music';
import { SFX } from '../audio/sfx';
import { onPreviewChange, previewKey, stopPreview } from '../audio/wav';
import { formatTime } from '../core/timeline';
import { addAssetToTimeline } from '../store/actions';
import { addMusic, addSfx, cancelVoiceover, duckMusic, isMusic, isSfx, isVoice, musicSeconds, previewSfx, recordingLevel, startVoiceover, stopVoiceover, togglePreviewMusic } from '../store/audio';
import { ACCEPT, importFiles, pickFiles } from '../store/media';
import { useStore } from '../store/store';
import { Button, PanelHeader, Section, Tabs } from './controls';
import { IconImport, IconMic, IconMusic, IconPlay, IconPlus, IconShuffle, IconStop, IconWaves, IconZap } from './icons';

type Sub = 'music' | 'sfx' | 'voice' | 'yours';

function usePreviewKey() {
  const [key, setKey] = useState<string | null>(previewKey());
  useEffect(() => onPreviewChange(setKey) as () => void, []);
  useEffect(() => () => stopPreview(), []);
  return key;
}

export function AudioPanel() {
  const [sub, setSub] = useState<Sub>('music');
  const recording = useStore((s) => !!s.recording);
  return (
    <div>
      <PanelHeader title="Audio" subtitle="Music, sound effects and voiceover" />
      <div className="px-3 pt-3">
        <Tabs<Sub>
          value={recording ? 'voice' : sub}
          onChange={setSub}
          options={[
            { id: 'music', label: 'Music' },
            { id: 'sfx', label: 'Effects' },
            { id: 'voice', label: 'Voice' },
            { id: 'yours', label: 'Yours' },
          ]}
        />
      </div>
      {(recording ? 'voice' : sub) === 'music' && <MusicList />}
      {(recording ? 'voice' : sub) === 'sfx' && <SfxGrid />}
      {(recording ? 'voice' : sub) === 'voice' && <Voiceover />}
      {(recording ? 'voice' : sub) === 'yours' && <YourAudio />}
    </div>
  );
}

function Cover({ style, playing, size = 48 }: { style: MusicStyle; playing: boolean; size?: number }) {
  return (
    <span
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_4px_14px_-4px_rgb(0_0_0/0.6)]"
      style={{ width: size, height: size, background: `radial-gradient(120% 120% at 20% 10%, ${style.hue[0]}, ${style.hue[1]} 70%)` }}
    >
      <span className="absolute inset-0 bg-[repeating-linear-gradient(90deg,rgb(255_255_255/0.07)_0_1px,transparent_1px_6px)]" />
      {playing ? (
        <span className="eq relative flex h-4 items-end gap-[3px]">
          <span className="h-full w-[3px] rounded-full bg-white" />
          <span className="h-full w-[3px] rounded-full bg-white" />
          <span className="h-full w-[3px] rounded-full bg-white" />
        </span>
      ) : (
        <IconMusic width={18} height={18} className="relative text-white/90" />
      )}
    </span>
  );
}

function MusicList() {
  const playing = usePreviewKey();
  const [seeds, setSeeds] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const length = useStore(() => musicSeconds());
  const hasMusic = useStore((s) => Object.values(s.ed.doc.clips).some((c) => c.type === 'media' && isMusic(s.ed.doc.assets[c.assetId])));
  const hasSpeech = useStore((s) => Object.values(s.ed.doc.clips).some((c) => c.type === 'media' && s.ed.doc.assets[c.assetId]?.hasAudio && !isMusic(s.ed.doc.assets[c.assetId]) && !isSfx(s.ed.doc.assets[c.assetId])));

  return (
    <div className="px-3 pb-4 pt-3">
      <div className="mb-3 flex items-center gap-2 rounded-xl border border-sky/20 bg-sky/[0.06] px-3 py-2.5 text-[11.5px] leading-relaxed text-muted">
        <IconMusic width={15} height={15} className="shrink-0 text-sky" />
        <span>Composed on your computer, royalty-free. Each track is cut to your video (<span className="font-mono text-text">{formatTime(length)}</span>) and fades out.</span>
      </div>
      <ul className="flex flex-col gap-1.5">
        {MUSIC_STYLES.map((st) => {
          const seed = seeds[st.id] ?? 1;
          const key = `music:${st.id}:${seed}`;
          const on = playing === key;
          return (
            <li key={st.id} className={`group flex items-center gap-3 rounded-xl border p-2 transition-colors duration-150 ${on ? 'border-sky/40 bg-sky/[0.07]' : 'border-transparent hover:border-line hover:bg-white/[0.03]'}`}>
              <button type="button" onClick={() => { setBusy(key); void togglePreviewMusic(st.id, seed).finally(() => setBusy(null)); }} className="relative" aria-label={on ? `Stop ${st.name}` : `Preview ${st.name}`}>
                <Cover style={st} playing={on} />
                <span className={`absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 text-white transition-opacity ${on || busy === key ? 'opacity-0' : 'opacity-0 group-hover:opacity-100'}`}>
                  <IconPlay width={18} height={18} />
                </span>
                {busy === key && <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/50"><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /></span>}
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-semibold text-text">{st.name}</span>
                  {seed > 1 && <span className="rounded-md bg-white/[0.08] px-1 font-mono text-[9.5px] text-muted">v{seed}</span>}
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-faint">{st.mood} · {st.bpm} bpm</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title="New variation"
                  aria-label={`New variation of ${st.name}`}
                  className="hidden h-8 w-8 items-center justify-center rounded-lg text-faint transition-colors hover:bg-white/[0.07] hover:text-text group-hover:flex"
                  onClick={() => {
                    const next = seed + 1;
                    setSeeds((s) => ({ ...s, [st.id]: next }));
                    if (on) void togglePreviewMusic(st.id, next);
                  }}
                >
                  <IconShuffle width={15} height={15} />
                </button>
                <button
                  type="button"
                  title="Add to timeline"
                  aria-label={`Add ${st.name} to the timeline`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.07] text-text transition-colors hover:bg-sky hover:text-[#03161a]"
                  onClick={() => void addMusic(st.id, seed)}
                >
                  <IconPlus width={16} height={16} strokeWidth={2.2} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {hasMusic && hasSpeech && (
        <div className="mt-4 rounded-xl border border-line bg-white/[0.02] p-3">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-text"><IconWaves width={15} height={15} className="text-c-music" /> Auto-ducking</div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-faint">Music drops to 30 % while someone speaks and comes back in the pauses. New music does this automatically.</p>
          <Button small variant="ghost" className="mt-2.5" onClick={() => duckMusic(0.3)}>Update ducking</Button>
        </div>
      )}
    </div>
  );
}

function SfxGrid() {
  const playing = usePreviewKey();
  return (
    <div className="px-3 pb-4 pt-3">
      <p className="mb-3 px-1 text-[11.5px] leading-relaxed text-faint">Click to hear, <span className="text-muted">+</span> to drop it at the playhead.</p>
      <ul className="grid grid-cols-2 gap-1.5">
        {SFX.map((fx) => {
          const on = playing === `sfx:${fx.id}`;
          return (
            <li key={fx.id} className={`group relative flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors ${on ? 'border-c-sfx/50 bg-c-sfx/10' : 'border-line bg-white/[0.02] hover:border-line-strong hover:bg-white/[0.04]'}`}>
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => void previewSfx(fx.id)}>
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-c-sfx text-[#1f1300]' : 'bg-c-sfx/15 text-c-sfx'}`}>
                  <IconZap width={14} height={14} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-medium text-text">{fx.name}</span>
                  <span className="block font-mono text-[10px] text-faint">{fx.seconds.toFixed(1)} s</span>
                </span>
              </button>
              <button
                type="button"
                title="Add at playhead"
                aria-label={`Add ${fx.name} at the playhead`}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-faint opacity-0 transition-[opacity,color,background-color] hover:bg-sky hover:text-[#03161a] group-hover:opacity-100"
                onClick={() => void addSfx(fx.id)}
              >
                <IconPlus width={14} height={14} strokeWidth={2.2} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Voiceover() {
  const recording = useStore((s) => s.recording);
  const assets = useStore((s) => s.ed.doc.assets);
  const voices = Object.values(assets).filter(isVoice);
  const [elapsed, setElapsed] = useState(0);
  const meter = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!recording) return;
    let raf = 0;
    const tick = () => {
      setElapsed((Date.now() - recording.since) / 1000);
      if (meter.current) meter.current.style.transform = `scaleX(${recordingLevel()})`;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [recording]);

  return (
    <div className="px-3 pb-4 pt-3">
      <div className={`flex flex-col items-center rounded-2xl border px-4 pb-5 pt-6 text-center transition-colors ${recording ? 'border-rec/40 bg-rec/[0.06]' : 'border-line bg-white/[0.02]'}`}>
        <button
          type="button"
          onClick={() => void (recording ? stopVoiceover() : startVoiceover())}
          aria-label={recording ? 'Stop recording' : 'Start recording'}
          className={`flex h-16 w-16 items-center justify-center rounded-full text-white transition-transform duration-150 hover:scale-105 active:scale-95 ${recording ? 'rec-pulse bg-rec' : 'bg-rec shadow-[0_8px_24px_-6px_rgb(255_77_94/0.7),inset_0_1px_0_rgb(255_255_255/0.35)]'}`}
        >
          {recording ? <IconStop width={22} height={22} /> : <IconMic width={24} height={24} />}
        </button>
        {recording ? (
          <>
            <div className="mt-3 font-mono text-[20px] font-medium tabular-nums text-text">{formatTime(elapsed)}</div>
            <div className="mt-2 h-1.5 w-40 overflow-hidden rounded-full bg-white/10">
              <div ref={meter} className="h-full w-full origin-left rounded-full bg-gradient-to-r from-ok via-c-sfx to-rec transition-transform duration-75" style={{ transform: 'scaleX(0)' }} />
            </div>
            <div className="mt-3 flex gap-2">
              <Button small variant="ghost" onClick={cancelVoiceover}>Discard</Button>
              <Button small variant="cta" onClick={() => void stopVoiceover()}>Stop &amp; add</Button>
            </div>
          </>
        ) : (
          <>
            <div className="mt-3 text-[13.5px] font-semibold text-text">Record voiceover</div>
            <p className="mt-1 max-w-60 text-[11.5px] leading-relaxed text-faint">Starts at the playhead and plays the video while you talk. Use headphones so the mic doesn’t pick up the speakers.</p>
          </>
        )}
      </div>
      {voices.length > 0 && (
        <Section title={`Recordings (${voices.length})`}>
          <ul className="-mx-1 flex flex-col gap-1">
            {voices.map((a) => (
              <li key={a.id} className="group flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-white/[0.04]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-c-voice/15 text-c-voice"><IconMic width={15} height={15} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-text">{a.name.replace(/\.wav$/, '')}</span>
                  <span className="block font-mono text-[10px] text-faint">{formatTime(a.duration)}</span>
                </span>
                <button type="button" title="Add at playhead" className="flex h-7 w-7 items-center justify-center rounded-md text-faint opacity-0 hover:bg-white/10 hover:text-text group-hover:opacity-100" onClick={() => addAssetToTimeline(a.id)}>
                  <IconPlus width={15} height={15} />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function YourAudio() {
  const assets = useStore((s) => s.ed.doc.assets);
  const list = Object.values(assets).filter((a) => a.kind === 'audio' && !isVoice(a));
  const inputRef = useRef<HTMLInputElement>(null);
  const open = async () => {
    const picked = await pickFiles();
    if (picked === null) inputRef.current?.click();
    else if (picked.length) await importFiles(picked);
  };
  return (
    <div className="px-3 pb-4 pt-3">
      <button
        type="button"
        onClick={open}
        className="flex w-full items-center gap-3 rounded-xl border border-dashed border-line-strong px-3 py-3 text-left transition-colors hover:border-sky/60 hover:bg-sky/[0.04]"
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky/15 text-sky"><IconImport width={17} height={17} /></span>
        <span>
          <span className="block text-[13px] font-semibold text-text">Import your music</span>
          <span className="block text-[11.5px] text-faint">MP3, WAV, M4A, FLAC, OGG</span>
        </span>
      </button>
      <input ref={inputRef} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void importFiles(f.map((file) => ({ file }))); }} />
      {list.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1">
          {list.map((a) => {
            const kind = isMusic(a) ? 'music' : isSfx(a) ? 'sfx' : 'file';
            return (
              <li key={a.id} className="group flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-white/[0.04]">
                <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${kind === 'sfx' ? 'bg-c-sfx/15 text-c-sfx' : 'bg-c-music/15 text-c-music'}`}>
                  {kind === 'sfx' ? <IconZap width={15} height={15} /> : <IconMusic width={15} height={15} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-text" title={a.name}>{a.name.replace(/ \((music|sfx)\)\.wav$/, '')}</span>
                  <span className="block font-mono text-[10px] text-faint">{formatTime(a.duration)}{kind !== 'file' ? ` · generated ${kind}` : ''}</span>
                </span>
                <button type="button" title="Add at playhead" className="flex h-7 w-7 items-center justify-center rounded-md text-faint opacity-0 hover:bg-white/10 hover:text-text group-hover:opacity-100" onClick={() => addAssetToTimeline(a.id)}>
                  <IconPlus width={15} height={15} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!list.length && <p className="mt-6 px-4 text-center text-[12px] leading-relaxed text-faint">Music you import shows up here. It stays on this computer.</p>}
    </div>
  );
}

