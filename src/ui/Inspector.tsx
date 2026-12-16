import { useEffect, useState, type ReactNode } from 'react';
import { transformAt, upsertKey } from '../core/anim';
import { DEFAULT_KEY } from '../render/chroma';
import { player } from '../render/player';
import type { ClipPatch } from '../core/commands';
import { DEFAULT_EFFECTS, DEFAULT_TRANSFORM, FORMAT_PRESETS } from '../core/presets';
import { clipEnd, formatTime, projectDuration } from '../core/timeline';
import { BLEND_MODES, type AnimProp, type BlendMode, type CameraClip, type ChromaKey, type Effects, type FontFamily, type MediaClip, type TextClip, type TextStyle, type Transform } from '../core/types';
import { deleteSelection, dispatch, setClipSpeed, setPreset } from '../store/actions';
import { displayName, duckMusic, fitToVideo, isSfx, isVoice, unduck } from '../store/audio';
import { useStore } from '../store/store';
import { Button, ColorField, Empty, FIELD, NumberField, Section, SelectField, SliderField, Tabs, Toggle } from './controls';
import { IconAudioLines, IconFilm, IconGauge, IconImage, IconMic, IconMove, IconMusic, IconPalette, IconTimer, IconTrash, IconType, IconWaves, IconZap } from './icons';

const upd = (clipId: string, patch: ClipPatch, label?: string) => dispatch({ type: 'update_clip', clipId, patch }, { label });

export function Inspector() {
  const d = useStore((s) => s.ed.doc);
  const selection = useStore((s) => s.selection);
  const clips = selection.map((id) => d.clips[id]).filter(Boolean);
  return (
    <aside className="zen island scroll-thin min-h-0 overflow-y-auto">
      {clips.length === 0 && <ProjectSettings />}
      {clips.length > 1 && (
        <>
          <Head icon={<IconFilm width={16} height={16} />} tint="bg-white/10 text-text" title={`${clips.length} clips selected`} sub="Move them together on the timeline" />
          <div className="p-4">
            <Button variant="danger" className="w-full" onClick={() => deleteSelection(false)}><IconTrash width={14} height={14} /> Delete selected</Button>
          </div>
        </>
      )}
      {clips.length === 1 && clips[0].type === 'media' && <MediaInspector key={clips[0].id} clip={clips[0]} />}
      {clips.length === 1 && clips[0].type === 'text' && <TextInspector key={clips[0].id} clip={clips[0]} />}
      {clips.length === 1 && clips[0].type === 'camera' && <CameraInspector key={clips[0].id} clip={clips[0]} />}
    </aside>
  );
}

function Head({ icon, tint, title, sub, right }: { icon: ReactNode; tint: string; title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tint}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[14px] font-semibold text-text" title={title}>{title}</h2>
        {sub && <p className="mt-0.5 truncate font-mono text-[10.5px] text-faint">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

function ProjectSettings() {
  const d = useStore((s) => s.ed.doc);
  const c = d.canvas;
  return (
    <>
      <Head icon={<IconFilm width={17} height={17} />} tint="bg-sky/15 text-sky" title="Project" sub={`${c.width}×${c.height} · ${c.fps} fps`} />
      <Section title="Format">
        <div className="grid grid-cols-2 gap-1.5">
          {FORMAT_PRESETS.map((p) => {
            const on = c.preset === p.id;
            const k = 26 / Math.max(p.width, p.height);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                aria-pressed={on}
                className={`group flex flex-col items-start gap-2 rounded-xl border p-2.5 text-left transition-[border-color,background-color,box-shadow] duration-150 ${on ? 'border-sky/60 bg-sky/[0.08] shadow-[0_0_0_3px_rgb(31_196_216/0.12)]' : 'border-line bg-white/[0.02] hover:border-line-strong hover:bg-white/[0.04]'}`}
              >
                <span className="flex h-7 items-end">
                  <span className={`rounded-[3px] border-[1.5px] ${on ? 'border-sky bg-sky/20' : 'border-muted/60 group-hover:border-muted'}`} style={{ width: p.width * k, height: p.height * k }} />
                </span>
                <span className="min-w-0">
                  <span className={`block text-[12px] font-semibold ${on ? 'text-text' : 'text-muted group-hover:text-text'}`}>{p.ratio} <span className="font-normal">{p.label}</span></span>
                  <span className="block text-[10.5px] leading-snug text-faint">{p.platforms}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Section>
      <Section title="Canvas">
        <NumberField label="Width" value={c.width} step={2} min={16} onCommit={(v) => dispatch({ type: 'set_canvas', canvas: { width: v, preset: 'custom' } })} suffix="px" />
        <NumberField label="Height" value={c.height} step={2} min={16} onCommit={(v) => dispatch({ type: 'set_canvas', canvas: { height: v, preset: 'custom' } })} suffix="px" />
        <SelectField label="Frame rate" value={String(c.fps)} options={['24', '25', '30', '50', '60'].map((f) => [f, `${f} fps`] as [string, string])} onChange={(v) => dispatch({ type: 'set_canvas', canvas: { fps: Number(v) } })} />
        <ColorField label="Background" value={c.background} onChange={(v) => dispatch({ type: 'set_canvas', canvas: { background: v ?? '#000000' } })} />
      </Section>
      <Section title="Sound">
        <SliderField label="Master" value={d.master?.gainDb ?? 0} min={-12} max={12} step={0.5} unit=" dB" onCommit={(v) => dispatch({ type: 'set_master', master: { gainDb: v } })} />
        <Toggle label="Limiter (peaks are bent under full scale instead of clipping)" checked={!!d.master?.limiter} onChange={(v) => dispatch({ type: 'set_master', master: { limiter: v } })} />
      </Section>
      <Section title="Overview">
        <dl className="grid grid-cols-3 gap-1.5">
          {([
            ['Length', formatTime(projectDuration(d))],
            ['Clips', Object.keys(d.clips).length],
            ['Media', Object.keys(d.assets).length],
          ] as const).map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line bg-white/[0.02] px-2.5 py-2">
              <dt className="text-[10.5px] text-faint">{k}</dt>
              <dd className="mt-0.5 font-mono text-[14px] font-medium tabular-nums text-text">{v}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Empty>Select a clip to edit it. <b className="font-medium text-muted">S</b> splits at the playhead, <b className="font-medium text-muted">⌫</b> deletes, <b className="font-medium text-muted">⇧⌫</b> closes the gap.</Empty>
    </>
  );
}

function usePlayhead(): number {
  const [t, setT] = useState(player.time);
  useEffect(() => player.onTime(setT), []);
  return t;
}

/** A transform slider that knows about keyframes: once a property is animated,
 *  changing it sets a keyframe at the playhead; the diamond adds/removes keys. */
function AnimSlider({ clip, prop, label, min, max, step, format, unit, now }: {
  clip: MediaClip | TextClip | CameraClip; prop: AnimProp; label: string; min: number; max: number; step: number;
  format?: (v: number) => string; unit?: string; now: number;
}) {
  const keys = clip.anim?.[prop] ?? [];
  const local = Math.round((now - clip.start) * 1000) / 1000;
  const value = transformAt(clip, now)[prop] as number;
  const onKey = keys.some((k) => Math.abs(k.t - local) < 1e-3);
  const commit = (v: number) => {
    if (keys.length) upd(clip.id, { anim: { [prop]: upsertKey(keys, local, v) } }, `Keyframe ${label}`);
    else upd(clip.id, { transform: { [prop]: v } as Partial<Transform> }, 'Transform');
  };
  const toggleKey = () => {
    if (onKey) upd(clip.id, { anim: { [prop]: keys.filter((k) => Math.abs(k.t - local) >= 1e-3) } }, `Remove keyframe`);
    else upd(clip.id, { anim: { [prop]: upsertKey(keys, local, value) } }, `Keyframe ${label}`);
  };
  return (
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">
        <SliderField label={label} value={value} min={min} max={max} step={step} format={format} unit={unit} onCommit={commit} />
      </div>
      <button
        type="button"
        title={onKey ? 'Remove the keyframe at the playhead' : keys.length ? 'Add a keyframe at the playhead' : 'Animate: add the first keyframe at the playhead'}
        aria-pressed={onKey}
        onClick={toggleKey}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-white/10 ${keys.length ? 'text-sky' : 'text-fold'}`}
      >
        <span className={`block h-[9px] w-[9px] rotate-45 border-[1.5px] border-current ${onKey ? 'bg-current' : ''}`} />
      </button>
    </div>
  );
}

function KeyframeFooter({ clip, now }: { clip: MediaClip | TextClip | CameraClip; now: number }) {
  const all = [...new Set(Object.values(clip.anim ?? {}).flatMap((ks) => (ks ?? []).map((k) => k.t)))].sort((a, b) => a - b);
  if (!all.length) return null;
  const local = now - clip.start;
  const prev = [...all].reverse().find((t) => t < local - 1e-3);
  const next = all.find((t) => t > local + 1e-3);
  return (
    <div className="flex items-center gap-1.5 pt-1">
      <span className="flex-1 font-mono text-[10.5px] text-faint">{all.length} keyframe time{all.length === 1 ? '' : 's'}</span>
      <Button small variant="plain" disabled={prev === undefined} onClick={() => player.seek(clip.start + prev!)}>◀ ◆</Button>
      <Button small variant="plain" disabled={next === undefined} onClick={() => player.seek(clip.start + next!)}>◆ ▶</Button>
      <Button small variant="plain" onClick={() => upd(clip.id, { anim: null }, 'Remove animation')}>Clear</Button>
    </div>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

function TransformSection({ clip }: { clip: MediaClip | TextClip }) {
  const t = clip.transform;
  const now = usePlayhead();
  const hasCamera = useStore((s) => Object.values(s.ed.doc.clips).some((c) => c.type === 'camera'));
  const set = (patch: Partial<typeof t>, label = 'Transform') => upd(clip.id, { transform: patch }, label);
  return (
    <Section title="Position & size" right={<Button small variant="plain" onClick={() => { set({ ...DEFAULT_TRANSFORM, fit: t.fit, flipX: false, ...(clip.type === 'text' ? { y: t.y } : {}) }, 'Reset transform'); if (clip.anim) upd(clip.id, { anim: null }, 'Remove animation'); }}>Reset</Button>}>
      {clip.type === 'media' && (
        <div className="flex items-center gap-3">
          <div className="flex-1"><Tabs<'contain' | 'cover'> value={t.fit} onChange={(v) => set({ fit: v }, 'Fit')} options={[{ id: 'contain', label: 'Fit' }, { id: 'cover', label: 'Fill' }]} /></div>
          <Toggle label="Mirror" checked={!!t.flipX} onChange={(v) => set({ flipX: v }, v ? 'Mirror' : 'Un-mirror')} />
        </div>
      )}
      <AnimSlider clip={clip} prop="scale" label="Scale" min={0.1} max={4} step={0.01} format={pct} now={now} />
      <AnimSlider clip={clip} prop="x" label="Position X" min={-3} max={3} step={0.005} format={pct} now={now} />
      <AnimSlider clip={clip} prop="y" label="Position Y" min={-1} max={1} step={0.005} format={pct} now={now} />
      <AnimSlider clip={clip} prop="rotation" label="Rotation" min={-180} max={180} step={1} unit="°" now={now} />
      <AnimSlider clip={clip} prop="opacity" label="Opacity" min={0} max={1} step={0.01} format={pct} now={now} />
      <KeyframeFooter clip={clip} now={now} />
      {hasCamera && (
        <SliderField label="Camera depth" value={clip.parallax ?? 1} min={0} max={1.5} step={0.05} format={pct} onCommit={(v) => upd(clip.id, { parallax: v }, 'Camera depth')} />
      )}
    </Section>
  );
}

function CameraInspector({ clip }: { clip: CameraClip }) {
  const now = usePlayhead();
  return (
    <>
      <Head
        icon={<IconMove width={17} height={17} />}
        tint="bg-sky/15 text-sky"
        title="Camera"
        sub={`${formatTime(clip.start)} → ${formatTime(clipEnd(clip))} · moves every layer on the tracks below`}
        right={<button type="button" title="Delete camera (⌫)" aria-label="Delete camera" onClick={() => deleteSelection(false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-bad/15 hover:text-bad"><IconTrash width={15} height={15} /></button>}
      />
      <Section title="Framing">
        <AnimSlider clip={clip} prop="x" label="Look at X" min={-5} max={5} step={0.005} format={pct} now={now} />
        <AnimSlider clip={clip} prop="y" label="Look at Y" min={-2} max={2} step={0.005} format={pct} now={now} />
        <AnimSlider clip={clip} prop="scale" label="Zoom" min={0.25} max={4} step={0.01} format={pct} now={now} />
        <AnimSlider clip={clip} prop="rotation" label="Roll" min={-45} max={45} step={0.5} unit="°" now={now} />
        <KeyframeFooter clip={clip} now={now} />
        <p className="text-[11.5px] leading-relaxed text-faint">Set the diamond at two times to pan or zoom between them. Text tracks above the camera stay put (captions); everything below moves with it.</p>
      </Section>
      <Section title="Timing">
        <NumberField label="Start" value={Math.round(clip.start * 1000) / 1000} min={0} step={0.1} suffix="s" onCommit={(v) => upd(clip.id, { start: v }, 'Move')} />
        <NumberField label="Duration" value={Math.round(clip.duration * 1000) / 1000} min={0.05} step={0.5} suffix="s" onCommit={(v) => upd(clip.id, { duration: v }, 'Duration')} />
      </Section>
    </>
  );
}

function KeySection({ clip }: { clip: MediaClip }) {
  const k = clip.effects.key ?? null;
  const set = (patch: Partial<ChromaKey> | null, label = 'Green screen') =>
    upd(clip.id, { effects: { key: patch === null ? null : { ...(k ?? DEFAULT_KEY), ...patch } } }, label);
  const crop = (side: keyof ChromaKey['crop'], v: number) => set({ crop: { ...(k ?? DEFAULT_KEY).crop, [side]: v } }, 'Crop');
  return (
    <Section title="Green screen" right={<Toggle label="" checked={!!k} onChange={(v) => set(v ? {} : null, v ? 'Key green screen' : 'Remove key')} />}>
      {!k && <p className="text-[11.5px] leading-relaxed text-faint">Removes a green background on the GPU, in preview and export.</p>}
      {k && (
        <>
          <SliderField label="Threshold" value={k.threshold} min={0.05} max={0.8} step={0.01} onCommit={(v) => set({ threshold: v })} />
          <SliderField label="Softness" value={k.softness} min={0.01} max={0.5} step={0.01} onCommit={(v) => set({ softness: v })} />
          <SliderField label="Spill" value={k.spill} min={0} max={1} step={0.05} format={pct} onCommit={(v) => set({ spill: v })} />
          <Toggle label="Clean yellow-green hair fringe" checked={k.fringe} onChange={(v) => set({ fringe: v })} />
          <SliderField label="Crop top" value={k.crop.top} min={0} max={0.5} step={0.005} format={pct} onCommit={(v) => crop('top', v)} />
          <SliderField label="Crop bottom" value={k.crop.bottom} min={0} max={0.5} step={0.005} format={pct} onCommit={(v) => crop('bottom', v)} />
          <SliderField label="Crop left" value={k.crop.left} min={0} max={0.5} step={0.005} format={pct} onCommit={(v) => crop('left', v)} />
          <SliderField label="Crop right" value={k.crop.right} min={0} max={0.5} step={0.005} format={pct} onCommit={(v) => crop('right', v)} />
        </>
      )}
    </Section>
  );
}

const LOOKS: { id: string; label: string; fx: Pick<Effects, 'brightness' | 'contrast' | 'saturation'> }[] = [
  { id: 'none', label: 'Original', fx: { brightness: 1, contrast: 1, saturation: 1 } },
  { id: 'vivid', label: 'Vivid', fx: { brightness: 1.03, contrast: 1.1, saturation: 1.4 } },
  { id: 'punch', label: 'Punch', fx: { brightness: 1, contrast: 1.28, saturation: 1.18 } },
  { id: 'bright', label: 'Bright', fx: { brightness: 1.14, contrast: 1.04, saturation: 1.08 } },
  { id: 'matte', label: 'Matte', fx: { brightness: 1.06, contrast: 0.84, saturation: 0.85 } },
  { id: 'fade', label: 'Faded', fx: { brightness: 1.1, contrast: 0.78, saturation: 0.65 } },
  { id: 'mono', label: 'Mono', fx: { brightness: 1.02, contrast: 1.1, saturation: 0 } },
  { id: 'noir', label: 'Noir', fx: { brightness: 0.94, contrast: 1.45, saturation: 0 } },
  { id: 'moody', label: 'Moody', fx: { brightness: 0.9, contrast: 1.18, saturation: 0.78 } },
];

function LookSection({ clip, poster }: { clip: MediaClip; poster?: string }) {
  const e = clip.effects;
  const fx = (patch: Partial<Effects>, label = 'Adjust') => upd(clip.id, { effects: patch }, label);
  const active = LOOKS.find((l) => Math.abs(l.fx.brightness - e.brightness) < 0.005 && Math.abs(l.fx.contrast - e.contrast) < 0.005 && Math.abs(l.fx.saturation - e.saturation) < 0.005)?.id;
  return (
    <>
      <Section title="Looks">
        <div className="grid grid-cols-3 gap-1.5">
          {LOOKS.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={active === l.id}
              onClick={() => fx(l.fx, `Look: ${l.label}`)}
              className="group flex flex-col gap-1 text-left"
            >
              <span className={`relative block aspect-[4/3] overflow-hidden rounded-lg ring-1 transition-shadow ${active === l.id ? 'ring-2 ring-sky' : 'ring-line group-hover:ring-line-strong'}`}>
                {poster ? (
                  <img src={poster} alt="" className="h-full w-full object-cover" style={{ filter: `brightness(${l.fx.brightness}) contrast(${l.fx.contrast}) saturate(${l.fx.saturation})` }} draggable={false} />
                ) : (
                  <span className="block h-full w-full bg-[linear-gradient(135deg,#e2725b,#f2c14e_40%,#4aa3df_70%,#2e4057)]" style={{ filter: `brightness(${l.fx.brightness}) contrast(${l.fx.contrast}) saturate(${l.fx.saturation})` }} />
                )}
              </span>
              <span className={`text-[11px] ${active === l.id ? 'font-semibold text-text' : 'text-faint group-hover:text-muted'}`}>{l.label}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Adjust" right={<Button small variant="plain" onClick={() => fx(DEFAULT_EFFECTS, 'Reset effects')}>Reset</Button>}>
        <SliderField label="Brightness" value={e.brightness} min={0} max={2} onCommit={(v) => fx({ brightness: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <SliderField label="Contrast" value={e.contrast} min={0} max={2} onCommit={(v) => fx({ contrast: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <SliderField label="Saturation" value={e.saturation} min={0} max={3} onCommit={(v) => fx({ saturation: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <SliderField label="Blur" value={e.blur} min={0} max={40} step={0.5} unit=" px" onCommit={(v) => fx({ blur: v })} />
        <SelectField label="Blend" value={e.blend} options={BLEND_MODES.map((b) => [b, b === 'source-over' ? 'Normal' : b[0].toUpperCase() + b.slice(1)] as [BlendMode, string])} onChange={(v) => fx({ blend: v })} />
      </Section>
    </>
  );
}

function AudioSection({ clip, music }: { clip: MediaClip; music: boolean }) {
  const ducked = !!clip.duck?.ranges.length;
  return (
    <>
      <Section title="Volume">
        <SliderField label="Volume" value={clip.volume} min={0} max={2} step={0.01} onCommit={(v) => upd(clip.id, { volume: v }, 'Volume')} format={(v) => `${Math.round(v * 100)}%`} />
        <SliderField label="Fade in" value={clip.fadeIn} min={0} max={Math.min(5, clip.duration)} step={0.05} unit=" s" onCommit={(v) => upd(clip.id, { fadeIn: v }, 'Fade in')} />
        <SliderField label="Fade out" value={clip.fadeOut} min={0} max={Math.min(5, clip.duration)} step={0.05} unit=" s" onCommit={(v) => upd(clip.id, { fadeOut: v }, 'Fade out')} />
        {music && (
          <div className="flex gap-1.5">
            {[['Background', 0.25], ['Balanced', 0.5], ['Full', 1]].map(([l, v]) => (
              <Button key={l} small variant={Math.abs(clip.volume - (v as number)) < 0.01 ? 'accent' : 'ghost'} className="flex-1" onClick={() => upd(clip.id, { volume: v as number }, `Volume: ${l}`)}>{l}</Button>
            ))}
          </div>
        )}
      </Section>
      {music && (
        <Section title="Music tools">
          <div className="rounded-xl border border-line bg-white/[0.02] p-3">
            <div className="flex items-center gap-2">
              <IconWaves width={15} height={15} className="text-c-music" />
              <span className="flex-1 text-[12.5px] font-medium text-text">Duck under voice</span>
              <Toggle label="" checked={ducked} onChange={(v) => (v ? duckMusic(clip.duck?.level ?? 0.3) : unduck(clip.id))} />
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-faint">
              {ducked ? `Lowers to ${Math.round((clip.duck!.level) * 100)} % across ${clip.duck!.ranges.length} speech section${clip.duck!.ranges.length === 1 ? '' : 's'}.` : 'Automatically lowers the music whenever someone speaks.'}
            </p>
            {ducked && (
              <div className="mt-2.5">
                <SliderField label="Under voice" value={clip.duck!.level} min={0} max={1} step={0.01} onCommit={(v) => upd(clip.id, { duck: { level: v, ranges: clip.duck!.ranges } }, 'Ducking level')} format={(v) => `${Math.round(v * 100)}%`} />
              </div>
            )}
          </div>
          <Button variant="ghost" onClick={() => fitToVideo(clip.id)}><IconTimer width={15} height={15} /> Fit to video length</Button>
        </Section>
      )}
    </>
  );
}

function SpeedSection({ clip }: { clip: MediaClip }) {
  return (
    <Section title="Speed">
      <div className="grid grid-cols-5 gap-1">
        {[0.5, 1, 1.25, 1.5, 2].map((s) => (
          <Button key={s} small variant={clip.speed === s ? 'accent' : 'ghost'} className="font-mono !px-0" onClick={() => setClipSpeed(clip.id, s)}>{s}×</Button>
        ))}
      </div>
      <SliderField label="Custom" value={clip.speed} min={0.25} max={4} step={0.05} unit="×" onCommit={(v) => setClipSpeed(clip.id, v)} />
      <p className="text-[11.5px] leading-relaxed text-faint">Later clips on this track move with it. Pitch follows speed.</p>
    </Section>
  );
}

type MediaTabId = 'video' | 'audio' | 'speed' | 'look';

function MediaInspector({ clip }: { clip: MediaClip }) {
  const asset = useStore((s) => s.ed.doc.assets[clip.assetId]);
  const poster = useStore((s) => s.thumbs[clip.assetId]?.poster);
  const [tab, setTab] = useState<MediaTabId>(asset?.kind === 'audio' ? 'audio' : 'video');
  if (!asset) return <Empty>Missing media</Empty>;
  const visual = asset.kind !== 'audio';
  const music = asset.kind === 'audio' && !isVoice(asset) && !isSfx(asset);
  const tabs: { id: MediaTabId; label: string; icon: ReactNode }[] = [];
  if (visual) tabs.push({ id: 'video', label: 'Basic', icon: <IconMove width={13} height={13} /> });
  if (asset.hasAudio) tabs.push({ id: 'audio', label: 'Audio', icon: <IconAudioLines width={13} height={13} /> });
  if (asset.kind !== 'image') tabs.push({ id: 'speed', label: 'Speed', icon: <IconGauge width={13} height={13} /> });
  if (visual) tabs.push({ id: 'look', label: 'Look', icon: <IconPalette width={13} height={13} /> });
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  const [icon, tint] = asset.kind === 'image' ? [<IconImage width={17} height={17} />, 'bg-c-video/15 text-c-video']
    : asset.kind === 'video' ? [<IconFilm width={17} height={17} />, 'bg-c-video/15 text-c-video']
    : isVoice(asset) ? [<IconMic width={17} height={17} />, 'bg-c-voice/15 text-c-voice']
    : isSfx(asset) ? [<IconZap width={17} height={17} />, 'bg-c-sfx/15 text-c-sfx']
    : [<IconMusic width={17} height={17} />, 'bg-c-music/15 text-c-music'];
  const name = displayName(asset);

  return (
    <>
      <Head
        icon={icon}
        tint={tint}
        title={name}
        sub={`${formatTime(clip.start)} → ${formatTime(clipEnd(clip))} · ${clip.duration.toFixed(2)} s`}
        right={<button type="button" title="Delete clip (⌫)" aria-label="Delete clip" onClick={() => deleteSelection(false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-bad/15 hover:text-bad"><IconTrash width={15} height={15} /></button>}
      />
      {tabs.length > 1 && (
        <div className="border-b border-line px-3 py-2.5">
          <Tabs<MediaTabId> value={current} onChange={setTab} options={tabs} />
        </div>
      )}
      {current === 'video' && (
        <>
          <TransformSection clip={clip} />
          <Section title="Timing">
            <NumberField label="Start" value={Math.round(clip.start * 1000) / 1000} min={0} step={0.1} suffix="s" onCommit={(v) => upd(clip.id, { start: v }, 'Move')} />
            {asset.kind === 'image' && <NumberField label="Duration" value={Math.round(clip.duration * 1000) / 1000} min={0.05} step={0.5} suffix="s" onCommit={(v) => upd(clip.id, { duration: v }, 'Duration')} />}
          </Section>
        </>
      )}
      {current === 'audio' && <AudioSection clip={clip} music={music} />}
      {current === 'speed' && <SpeedSection clip={clip} />}
      {current === 'look' && (
        <>
          {asset.kind === 'video' && <KeySection clip={clip} />}
          <LookSection clip={clip} poster={poster} />
        </>
      )}
    </>
  );
}

const FONTS: [FontFamily, string][] = [['Inter', 'Inter'], ['IBM Plex Mono', 'IBM Plex Mono'], ['Anton', 'Anton'], ['ZY Elegant', 'ZY Elegant (captions)'], ['Fira Sans', 'Fira Sans']];
type TextTabId = 'text' | 'style' | 'position';

function TextInspector({ clip }: { clip: TextClip }) {
  const s = clip.style;
  const st = (patch: Partial<TextStyle>) => upd(clip.id, { style: patch }, 'Text style');
  const [tab, setTab] = useState<TextTabId>('text');
  const caption = clip.role === 'caption';
  return (
    <>
      <Head
        icon={<IconType width={17} height={17} />}
        tint={caption ? 'bg-c-caption/15 text-c-caption' : 'bg-c-title/15 text-c-title'}
        title={caption ? 'Caption' : 'Title'}
        sub={`${formatTime(clip.start)} → ${formatTime(clipEnd(clip))} · ${clip.duration.toFixed(2)} s`}
        right={<button type="button" title="Delete clip (⌫)" aria-label="Delete clip" onClick={() => deleteSelection(false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-bad/15 hover:text-bad"><IconTrash width={15} height={15} /></button>}
      />
      <div className="border-b border-line px-3 py-2.5">
        <Tabs<TextTabId> value={tab} onChange={setTab} options={[{ id: 'text', label: 'Text' }, { id: 'style', label: 'Style' }, { id: 'position', label: 'Position' }]} />
      </div>
      {tab === 'text' && (
        <Section title="Content">
          <textarea
            key={clip.id + clip.text}
            defaultValue={clip.text}
            rows={4}
            className={`${FIELD} w-full resize-y p-3 text-[14px] leading-relaxed`}
            onBlur={(e) => e.target.value !== clip.text && upd(clip.id, { text: e.target.value, words: null }, 'Edit text')}
          />
          {clip.words && <p className="text-[11.5px] text-faint">Editing the words drops their timing (the word highlight).</p>}
          <NumberField label="Start" value={Math.round(clip.start * 1000) / 1000} min={0} step={0.1} suffix="s" onCommit={(v) => upd(clip.id, { start: v }, 'Move')} />
          <NumberField label="Duration" value={Math.round(clip.duration * 1000) / 1000} min={0.05} step={0.1} suffix="s" onCommit={(v) => upd(clip.id, { duration: v }, 'Duration')} />
          <CounterFields clip={clip} />
          <SelectField label="Animation" value={s.animation} options={[['none', 'None'], ['pop', 'Pop in'], ['karaoke', 'Word highlight (grow)'], ['highlight', 'Word highlight (colour)']]} onChange={(v) => st({ animation: v })} />
        </Section>
      )}
      {tab === 'style' && (
        <>
          <Section title="Font">
            <SelectField label="Font" value={s.font} options={FONTS} onChange={(v) => st({ font: v, weight: v === 'Anton' || v === 'ZY Elegant' ? 400 : s.weight })} />
            <SliderField label="Size" value={s.size} min={16} max={240} step={1} unit=" px" onCommit={(v) => st({ size: v })} />
            <SelectField label="Weight" value={String(s.weight)} options={[['400', 'Regular'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold']]} onChange={(v) => st({ weight: Number(v) })} />
            <Tabs<'left' | 'center' | 'right'> value={s.align} onChange={(v) => st({ align: v })} options={[{ id: 'left', label: 'Left' }, { id: 'center', label: 'Centre' }, { id: 'right', label: 'Right' }]} />
            <Toggle label="UPPERCASE" checked={s.uppercase} onChange={(v) => st({ uppercase: v })} />
          </Section>
          <Section title="Colour">
            <ColorField label="Text" value={s.color} onChange={(v) => st({ color: v ?? '#ffffff' })} />
            <ColorField label="Highlight" value={s.highlight} onChange={(v) => st({ highlight: v ?? s.color })} />
            <ColorField label="Outline" value={s.stroke} onChange={(v) => st({ stroke: v ?? '#000000' })} />
            <SliderField label="Outline width" value={s.strokeWidth} min={0} max={20} step={0.5} unit=" px" onCommit={(v) => st({ strokeWidth: v })} />
            <ColorField label="Box" value={s.background} allowNone onChange={(v) => st({ background: v })} />
          </Section>
        </>
      )}
      {tab === 'position' && (
        <>
          <TransformSection clip={clip} />
          <Section title="Layout">
            <SliderField label="Wrap width" value={s.maxWidth} min={0.2} max={1} step={0.01} onCommit={(v) => st({ maxWidth: v })} format={(v) => `${Math.round(v * 100)}%`} />
          </Section>
        </>
      )}
    </>
  );
}

/** A text clip can show a counting number instead of its text (e.g. $200 → $20,000). */
function CounterFields({ clip }: { clip: TextClip }) {
  const c = clip.counter ?? null;
  const set = (patch: Partial<NonNullable<TextClip['counter']>> | null) =>
    upd(clip.id, { counter: patch === null ? null : { keys: c?.keys ?? [{ t: 0, v: 0, ease: 'smooth' }, { t: clip.duration, v: 100 }], prefix: c?.prefix ?? '', suffix: c?.suffix ?? '', ...patch } }, 'Counter');
  const first = c?.keys[0];
  const last = c?.keys[c.keys.length - 1];
  return (
    <div className="rounded-xl border border-line bg-white/[0.02] p-3">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-[12.5px] font-medium text-text">Counting number</span>
        <Toggle label="" checked={!!c} onChange={(v) => set(v ? {} : null)} />
      </div>
      {c && first && last && (
        <div className="mt-2.5 flex flex-col gap-2">
          <NumberField label="From" value={first.v} step={1} onCommit={(v) => set({ keys: [{ ...first, v }, ...c.keys.slice(1)] })} />
          <NumberField label="To" value={last.v} step={1} onCommit={(v) => set({ keys: [...c.keys.slice(0, -1), { ...last, v }] })} />
          <label className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[11.5px] text-muted">Before</span>
            <input className={`${FIELD} px-2 py-1 text-[12px]`} defaultValue={c.prefix ?? ''} onBlur={(e) => e.target.value !== (c.prefix ?? '') && set({ prefix: e.target.value })} />
          </label>
          <label className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[11.5px] text-muted">After</span>
            <input className={`${FIELD} px-2 py-1 text-[12px]`} defaultValue={c.suffix ?? ''} onBlur={(e) => e.target.value !== (c.suffix ?? '') && set({ suffix: e.target.value })} />
          </label>
          <p className="text-[11.5px] leading-relaxed text-faint">{c.keys.length} step{c.keys.length === 1 ? '' : 's'} between the clip's start and end. The number replaces the text above.</p>
        </div>
      )}
    </div>
  );
}
