import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_CAPTION_OPTIONS, isFiller, placeWords } from '../ai/captions';
import { LANGUAGES, WHISPER_MODELS } from '../ai/transcribe';
import { CAPTION_PRESETS } from '../core/presets';
import type { Id } from '../core/types';
import { player } from '../render/player';
import { deleteWords, generateCaptions, removeFillers, transcribe } from '../store/assistants';
import { getState, useStore } from '../store/store';
import { Button, Empty, Section, SelectField, SliderField } from './controls';

export function TranscriptTab() {
  const assets = useStore((s) => s.ed.doc.assets);
  const d = useStore((s) => s.ed.doc);
  const transcripts = useStore((s) => s.transcripts);
  const selection = useStore((s) => s.selection);
  const jobs = useStore((s) => s.jobs);
  const audible = Object.values(assets).filter((a) => a.hasAudio);
  const fromSelection = selection.map((id) => d.clips[id]).find((c) => c?.type === 'media');
  const [assetId, setAssetId] = useState<Id | ''>('');
  const current: Id | '' =
    (assetId && assets[assetId] ? assetId : '') ||
    (fromSelection?.type === 'media' && assets[fromSelection.assetId]?.hasAudio ? fromSelection.assetId : '') ||
    audible.find((a) => transcripts[a.id])?.id ||
    audible[0]?.id ||
    '';
  const [model, setModel] = useState<string>(WHISPER_MODELS[1].id);
  const [language, setLanguage] = useState('');
  const [preset, setPreset] = useState(CAPTION_PRESETS[0].id);
  const [maxWords, setMaxWords] = useState(DEFAULT_CAPTION_OPTIONS.maxWords);
  const busy = Object.values(jobs).some((j) => j.label.startsWith('Transcribing'));

  if (!audible.length) return <Empty>Import a video or audio file with speech, then transcribe it here. Whisper runs locally in your browser.</Empty>;
  const t = current ? transcripts[current] : undefined;

  return (
    <div>
      <Section title="Source">
        <SelectField label="Media" value={current} options={audible.map((a) => [a.id, a.name] as [string, string])} onChange={setAssetId} />
      </Section>
      {!t && current && (
        <Section title="Transcribe">
          <SelectField label="Model" value={model} options={WHISPER_MODELS.map((m) => [m.id, m.label] as [string, string])} onChange={setModel} />
          <SelectField label="Language" value={language} options={LANGUAGES} onChange={setLanguage} />
          <Button variant="primary" disabled={busy} onClick={() => void transcribe(current, model, language)}>
            {busy ? 'Transcribing…' : 'Transcribe'}
          </Button>
          <p className="text-[11.5px] leading-relaxed text-faint">
            Runs on this computer (GPU when available). The model downloads once and is cached. You get word-level timing: edit the video by deleting words, cut fillers, and generate animated captions.
          </p>
        </Section>
      )}
      {t && current && (
        <>
          <Section title="Captions">
            <SelectField label="Style" value={preset} options={CAPTION_PRESETS.map((p) => [p.id, p.label] as [string, string])} onChange={setPreset} />
            <SliderField label="Words / line" value={maxWords} min={1} max={8} step={1} onCommit={setMaxWords} format={(v) => String(Math.round(v))} />
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => void generateCaptions(current, preset, { ...DEFAULT_CAPTION_OPTIONS, maxWords, maxDuration: 0.45 + maxWords * 0.4 })}>
                Generate captions
              </Button>
              <Button onClick={() => void removeFillers(current)}>Cut fillers</Button>
            </div>
          </Section>
          <WordEditor assetId={current} />
          <div className="px-3 pb-3">
            <Button small variant="plain" disabled={busy} onClick={() => confirm('Transcribe again and replace this transcript?') && void transcribe(current, model, language)}>
              Re-transcribe
            </Button>
            <span className="ml-2 font-mono text-[10px] text-fold">{t.words.length} words · {t.model.split('/').pop()} · {t.language}</span>
          </div>
        </>
      )}
    </div>
  );
}

function WordEditor({ assetId }: { assetId: Id }) {
  const d = useStore((s) => s.ed.doc);
  const t = useStore((s) => s.transcripts[assetId])!;
  const placed = useMemo(() => {
    const m = new Map<number, { start: number; end: number }>();
    for (const w of placeWords(d, assetId, t.words)) m.set(w.index, w);
    return m;
  }, [d, assetId, t]);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [now, setNow] = useState(-1);

  // Highlight the word under the playhead (10 updates a second is plenty).
  useEffect(() => {
    let last = 0;
    return player.onTime((time) => {
      const p = performance.now();
      if (p - last < 100) return;
      last = p;
      let hit = -1;
      for (const [i, w] of placed) if (time >= w.start && time < w.end) hit = i;
      setNow(hit);
    });
  }, [placed]);

  const lo = sel ? Math.min(sel[0], sel[1]) : -1;
  const hi = sel ? Math.max(sel[0], sel[1]) : -1;
  const remove = () => {
    if (!sel) return;
    deleteWords(assetId, t.words.slice(lo, hi + 1));
    setSel(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!sel || (e.key !== 'Backspace' && e.key !== 'Delete')) return;
      if ((e.target as HTMLElement).closest('input,textarea,select')) return;
      e.preventDefault();
      e.stopPropagation();
      remove();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  return (
    <Section
      title="Edit by text"
      right={sel ? <Button small variant="danger" onClick={remove}>Delete {hi - lo + 1} word{hi === lo ? '' : 's'}</Button> : <span className="font-mono text-[10px] text-faint">click · shift-click · ⌫</span>}
    >
      <div className="scroll-thin max-h-[46vh] overflow-y-auto rounded-lg border border-line bg-black/25 p-3 text-[13.5px] leading-[1.85] text-text shadow-[inset_0_1px_3px_rgb(0_0_0/0.3)]">
        {t.words.map((w, i) => {
          const on = placed.get(i);
          const selected = i >= lo && i <= hi;
          const filler = isFiller(w.text);
          return (
            <span
              key={i}
              onClick={(e) => {
                if (e.shiftKey && anchor !== null) setSel([anchor, i]);
                else {
                  setAnchor(i);
                  setSel([i, i]);
                }
                if (on) player.seek(on.start + 0.001);
              }}
              className={`cursor-pointer rounded-[3px] px-[1px] transition-colors duration-100 ${selected ? 'bg-sky/30 text-text shadow-[0_0_0_1px_rgb(18_181_203/0.5)]' : i === now ? 'bg-sky/[0.14] text-text shadow-[inset_0_-2px_0_var(--color-sky)]' : 'hover:bg-white/[0.06]'} ${on ? '' : 'text-fold line-through decoration-bad/70'} ${filler && on ? 'underline decoration-warn decoration-dotted underline-offset-4' : ''}`}
              title={`${w.start.toFixed(2)}–${w.end.toFixed(2)} s${on ? '' : ' (cut)'}`}
            >
              {w.text}{' '}
            </span>
          );
        })}
      </div>
      {getState().selection.length === 0 && <p className="text-[11px] text-faint">Struck-through words are already cut from the edit.</p>}
    </Section>
  );
}
