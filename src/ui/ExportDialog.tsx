import { produce } from 'immer';
import { useRef, useState } from 'react';
import { FORMAT_PRESETS } from '../core/presets';
import { formatTime, projectDuration } from '../core/timeline';
import type { Project } from '../core/types';
import { exportProject, suggestedFileName, type Container, type QualityLevel } from '../render/export';
import { doc, setState, toast, useStore } from '../store/store';
import { Button, Progress, SelectField, Toggle } from './controls';

interface Done {
  name: string;
  url: string | null;
  bytes: number;
  seconds: number;
  codec: string;
}

const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;

export function ExportDialog() {
  const open = useStore((s) => s.exportOpen);
  const d = useStore((s) => s.ed.doc);
  const [container, setContainer] = useState<Container>('mp4');
  const [quality, setQuality] = useState<QualityLevel>('high');
  const [scale, setScale] = useState('1');
  const [extra, setExtra] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ f: number; label: string } | null>(null);
  const [done, setDone] = useState<Done[]>([]);
  const abort = useRef<AbortController | null>(null);
  if (!open) return null;

  const close = () => {
    if (running) return;
    setState({ exportOpen: false });
    setDone([]);
    setProgress(null);
  };

  const run = async () => {
    const base = doc();
    const variants: { suffix: string; project: Project }[] = [{ suffix: '', project: base }];
    for (const id of extra) {
      const p = FORMAT_PRESETS.find((x) => x.id === id)!;
      variants.push({ suffix: p.ratio.replace(':', 'x'), project: produce(base, (x) => { x.canvas.width = p.width; x.canvas.height = p.height; x.canvas.preset = p.id; }) });
    }
    setRunning(true);
    setDone([]);
    const ac = new AbortController();
    abort.current = ac;
    try {
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        const s = Number(scale);
        const W = Math.round((v.project.canvas.width * s) / 2) * 2;
        const H = Math.round((v.project.canvas.height * s) / 2) * 2;
        const name = suggestedFileName(v.project, container, v.suffix);
        // A single export can stream straight to disk (no size limit); batches download as files.
        let handle: FileSystemFileHandle | null = null;
        if (variants.length === 1 && window.showSaveFilePicker) {
          try {
            handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: container.toUpperCase(), accept: { [container === 'mp4' ? 'video/mp4' : 'video/webm']: [`.${container}`] } }] });
          } catch (e) {
            if ((e as DOMException).name === 'AbortError') return;
          }
        }
        const r = await exportProject(v.project, {
          width: W, height: H, fps: v.project.canvas.fps, container, quality, fileHandle: handle, signal: ac.signal,
          onProgress: (f, label) => setProgress({ f: (i + f) / variants.length, label: `${variants.length > 1 ? `${i + 1}/${variants.length} · ` : ''}${label}` }),
        });
        const url = r.blob ? URL.createObjectURL(r.blob) : null;
        if (url) {
          const a = document.createElement('a');
          a.href = url;
          a.download = name;
          a.click();
        }
        setDone((prev) => [...prev, { name: handle?.name ?? name, url, bytes: r.bytes, seconds: r.seconds, codec: `${r.videoCodec}${r.audioCodec ? ` + ${r.audioCodec}` : ''}` }]);
      }
      toast('Export finished', 'ok');
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') toast('Export cancelled');
      else toast(`Export failed: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      setRunning(false);
      abort.current = null;
    }
  };

  const others = FORMAT_PRESETS.filter((p) => p.id !== d.canvas.preset && p.id !== 'landscape4k');
  const duration = projectDuration(d);

  return (
    <div className="anim-fade fixed inset-0 z-50 flex items-center justify-center bg-[#05070c]/60 p-4 backdrop-blur-[3px]" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-labelledby="export-h" className="glass anim-rise w-full max-w-md overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id="export-h" className="text-[15px] font-semibold tracking-tight">Export</h2>
          <span className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[10.5px] text-muted">{formatTime(duration, d.canvas.fps, true)} · {d.canvas.fps} fps</span>
        </div>
        <div className="flex flex-col gap-3 px-5 py-4">
          <SelectField label="Format" value={container} options={[['mp4', 'MP4 · H.264 + AAC (everywhere)'], ['webm', 'WebM · VP9 + Opus']]} onChange={setContainer} />
          <SelectField
            label="Size"
            value={scale}
            options={[['1', `Full · ${d.canvas.width}×${d.canvas.height}`], ['0.6667', `Smaller · ${Math.round((d.canvas.width * 2) / 3 / 2) * 2}×${Math.round((d.canvas.height * 2) / 3 / 2) * 2}`], ['0.5', `Draft · ${Math.round(d.canvas.width / 4) * 2}×${Math.round(d.canvas.height / 4) * 2}`]]}
            onChange={setScale}
          />
          <SelectField label="Quality" value={quality} options={[['medium', 'Medium · smaller file'], ['high', 'High'], ['very-high', 'Very high · biggest file']]} onChange={setQuality} />
          <div>
            <span className="label">Also export as</span>
            <div className="mt-1.5 grid grid-cols-2 gap-1">
              {others.map((p) => (
                <Toggle
                  key={p.id}
                  label={`${p.ratio} ${p.label}`}
                  checked={extra.has(p.id)}
                  onChange={(v) => setExtra((s) => { const n = new Set(s); if (v) n.add(p.id); else n.delete(p.id); return n; })}
                />
              ))}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-faint">Same edit, re-framed for each format. Check text placement in each format before you post.</p>
          </div>
          {progress && (running || done.length > 0) && (
            <div className="mt-1 flex flex-col gap-1.5">
              <Progress value={progress.f} />
              <span className="font-mono text-[10.5px] text-muted">{running ? progress.label : 'Done'}</span>
            </div>
          )}
          {done.map((x) => (
            <div key={x.name} className="anim-rise flex items-center gap-2 rounded-lg border border-ok/30 bg-ok/[0.08] px-2.5 py-2 text-[12px]">
              <span className="min-w-0 flex-1 truncate">{x.name}</span>
              <span className="font-mono text-[10.5px] text-muted">{mb(x.bytes)} · {x.codec} · {x.seconds.toFixed(0)} s</span>
              {x.url && <a href={x.url} download={x.name} className="font-mono text-[10.5px] uppercase text-sky hover:underline">Save</a>}
            </div>
          ))}
          <p className="text-[11px] leading-relaxed text-faint">Encoded on this computer with its hardware encoder. No watermark, no upload.</p>
        </div>
        <div className="flex justify-end gap-2 border-t border-line bg-black/15 px-5 py-3">
          {running ? (
            <Button variant="danger" onClick={() => abort.current?.abort()}>Cancel</Button>
          ) : (
            <Button variant="plain" onClick={close}>Close</Button>
          )}
          <Button variant="primary" disabled={running || duration <= 0} onClick={() => void run()}>
            {running ? 'Exporting…' : extra.size ? `Export ${extra.size + 1} files` : 'Export'}
          </Button>
        </div>
      </div>
    </div>
  );
}
