import { useStore } from '../store/store';
import { IconPlug, IconShield } from './icons';

/**
 * Peripheral status strip. Everything here is meant to be read from the corner
 * of the eye: no charts, no blinking in the centre. The top edge picks up a
 * soft cyan glow while playing (see .statusbar in index.css).
 */
export function StatusBar() {
  const jobs = useStore((s) => s.jobs);
  const bridge = useStore((s) => s.bridge);
  const playing = useStore((s) => s.playing);
  const counts = useStore((s) => `${Object.keys(s.ed.doc.clips).length} clips · ${s.ed.doc.tracks.length} tracks`);
  const jobList = Object.values(jobs);
  const job = jobList[0];

  const bridgeDot = bridge.status === 'connected' ? 'bg-ok' : bridge.status === 'connecting' ? 'bg-warn animate-pulse' : bridge.status === 'error' ? 'bg-bad' : 'bg-fold';

  return (
    <footer className="statusbar flex h-8 shrink-0 items-center gap-4 border-t border-transparent px-4 text-[11px] text-faint">
      <span className="flex items-center gap-1.5" title="Media, transcripts and AI all run on this computer. Nothing is uploaded.">
        <IconShield width={13} height={13} className="text-ok/80" />
        <span className="text-muted">On-device</span>
        <span className="text-fold">· 0 uploads</span>
      </span>
      <span className="flex items-center gap-1.5" title="MCP agent bridge (Agent tab)">
        <IconPlug width={12} height={12} />
        <span className={`h-1.5 w-1.5 rounded-full ${bridgeDot}`} />
        {bridge.status === 'connected' ? `Agent linked · ${bridge.calls} calls` : bridge.status === 'off' ? 'Agent bridge off' : `Agent ${bridge.status}`}
      </span>
      <span className="hidden lg:inline">{counts}</span>

      <div className="ml-auto flex min-w-0 items-center gap-2">
        {job ? (
          <div
            className="flex min-w-[140px] max-w-80 items-center gap-2 rounded-full border border-sky/30 bg-sky/[0.08] py-0.5 pl-2 pr-2.5 text-text"
            title={jobList.map((j) => j.label + (j.detail ? ` — ${j.detail}` : '')).join('\n')}
          >
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-sky shadow-[0_0_6px_rgb(18_181_203/0.9)]" />
            <span className="min-w-0 truncate">{job.label}{job.detail ? ` — ${job.detail}` : ''}</span>
            {job.progress > 0 && job.progress <= 1 && <span className="shrink-0 tabular-nums text-sky">{Math.round(job.progress * 100)}%</span>}
            {jobList.length > 1 && <span className="shrink-0 text-faint">+{jobList.length - 1}</span>}
            {job.cancel && (
              <button type="button" className="shrink-0 text-faint hover:text-bad" onClick={job.cancel}>cancel</button>
            )}
          </div>
        ) : (
          <div
            className={`flex w-[140px] items-center justify-center gap-2 rounded-full border py-0.5 transition-colors duration-500 ${playing ? 'border-sky/40 bg-sky/10 text-sky' : 'border-line bg-white/[0.02] text-faint'}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full transition-colors duration-500 ${playing ? 'bg-sky shadow-[0_0_6px_rgb(18_181_203/0.9)]' : 'bg-fold'}`} />
            {playing ? 'Playback · focus' : 'Ready'}
          </div>
        )}
      </div>
    </footer>
  );
}
