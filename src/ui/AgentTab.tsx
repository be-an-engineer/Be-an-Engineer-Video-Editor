import { useState } from 'react';
import { DEFAULT_SILENCE, type SilenceOptions } from '../ai/silence';
import { agentApi, PROTOCOL_HELP } from '../agent/api';
import { connectBridge, disconnectBridge } from '../agent/bridge';
import { diffProjects, summarizeDiff } from '../core/diff';
import { tackStatus } from '../core/tacks';
import { formatTime } from '../core/timeline';
import { player } from '../render/player';
import { applyAllSuggestions, applyTackSuggestion, dispatch, session } from '../store/actions';
import { markSilences, removeSilences } from '../store/assistants';
import { toast, useStore } from '../store/store';
import { Button, FIELD, Section, SliderField, Toggle } from './controls';

declare const __BRIDGE_PATH__: string;

export function AgentTab() {
  const ed = useStore((s) => s.ed);
  const bridge = useStore((s) => s.bridge);
  const d = ed.doc;
  const [opts, setOpts] = useState<SilenceOptions>(DEFAULT_SILENCE);
  const [auto, setAuto] = useState(true);
  const [db, setDb] = useState(-40);
  const [withAudio, setWithAudio] = useState(false);
  const [cmdText, setCmdText] = useState('[\n  { "type": "split_clip", "clipId": "", "at": 2 }\n]');
  const [showHelp, setShowHelp] = useState(false);
  const silence: SilenceOptions = { ...opts, thresholdDb: auto ? 'auto' : db };
  const tacks = Object.values(d.tacks).sort((a, b) => a.start - b.start);
  const openSuggestions = tacks.filter((t) => t.suggestion && tackStatus(d, t) === 'open').length;
  const bridgeCmd = `claude mcp add be-editor -- node "${__BRIDGE_PATH__}"`;

  return (
    <div>
      {(ed.session || ed.review) && (
        <Section title={ed.session ? 'Agent session' : 'Review agent changes'}>
          {ed.session ? (
            <>
              <p className="text-[12px]"><b className="text-warn">Working:</b> {ed.session.reason}</p>
              <p className="text-[11.5px] text-faint">{ed.session.locked ? 'Your undo is locked so the agent’s multi-step edit stays intact.' : 'Undo unlocked by you.'}</p>
              <div className="flex gap-2">
                {ed.session.locked && <Button small onClick={() => session.unlock()}>Unlock undo</Button>}
                <Button small variant="danger" onClick={() => session.revert()}>Stop & revert</Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-[12px]"><b className="text-sky">{ed.review!.reason}</b></p>
              <p className="font-mono text-[11px] text-muted">{summarizeDiff(diffProjects(ed.review!.checkpoint, d))}</p>
              <p className="text-[11.5px] text-faint">On the timeline: <span className="text-ok">green</span> added, <span className="text-warn">yellow</span> changed, <span className="text-bad">red</span> removed. Play it through, then decide.</p>
              <div className="flex gap-2">
                <Button variant="ok" onClick={() => session.approve()}>Approve all</Button>
                <Button variant="danger" onClick={() => session.revert()}>Revert all</Button>
              </div>
            </>
          )}
        </Section>
      )}

      <Section title="Pacing · remove pauses">
        <Toggle label="Automatic threshold" checked={auto} onChange={setAuto} />
        {!auto && <SliderField label="Threshold" value={db} min={-70} max={-15} step={1} unit=" dB" onCommit={setDb} />}
        <SliderField label="Min pause" value={opts.minSilence} min={0.15} max={3} step={0.05} unit=" s" onCommit={(v) => setOpts({ ...opts, minSilence: v })} />
        <SliderField label="Keep padding" value={opts.padding} min={0} max={0.5} step={0.01} unit=" s" onCommit={(v) => setOpts({ ...opts, padding: v })} />
        <Toggle label="Also cut music / audio tracks" checked={withAudio} onChange={setWithAudio} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void markSilences(silence, withAudio)}>Mark for review</Button>
          <Button variant="primary" onClick={() => void removeSilences(silence, withAudio)}>Cut pauses</Button>
        </div>
        <p className="text-[11.5px] leading-relaxed text-faint">Looks at the selected clip’s track (or the first track with speech). “Mark” leaves teal tacks you can apply one by one; “Cut” edits right away and asks you to approve.</p>
      </Section>

      <Section
        title={`Tacks (${tacks.length})`}
        right={
          tacks.length > 0 && (
            <span className="flex gap-1">
              {openSuggestions > 0 && <Button small variant="ok" onClick={applyAllSuggestions}>Apply {openSuggestions}</Button>}
              <Button small variant="plain" onClick={() => dispatch({ type: 'delete_tacks', tackIds: tacks.map((t) => t.id) })}>Clear</Button>
            </span>
          )
        }
      >
        {!tacks.length && <p className="text-[11.5px] text-faint">Agents pin notes, questions and suggested cuts to time ranges here. They go “outdated” when the content under them changes.</p>}
        <ul className="flex flex-col gap-1">
          {tacks.map((t) => {
            const st = tackStatus(d, t);
            return (
              <li key={t.id} className={`rounded-lg border border-line bg-white/[0.025] px-2.5 py-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] transition-colors hover:border-line-strong ${st === 'resolved' ? 'opacity-50' : ''}`}>
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.color, boxShadow: `0 0 6px ${t.color}` }} />
                  <button type="button" className="font-mono text-[10.5px] text-sky hover:underline" onClick={() => player.seek(t.start)}>
                    {formatTime(t.start, 30, true)}
                  </button>
                  <span className={`ml-auto rounded-full px-1.5 py-px font-mono text-[9px] uppercase tracking-wider ${st === 'open' ? 'bg-tack/15 text-tack' : st === 'outdated' ? 'bg-warn/15 text-warn' : 'bg-white/[0.06] text-faint'}`}>{st}</span>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-text">{t.text}</p>
                <div className="mt-1 flex gap-1">
                  {t.suggestion && st === 'open' && <Button small variant="ok" onClick={() => applyTackSuggestion(t.id)}>Apply</Button>}
                  {st !== 'resolved' && <Button small variant="plain" onClick={() => dispatch({ type: 'update_tack', tackId: t.id, patch: { resolved: true } })}>Resolve</Button>}
                  <Button small variant="plain" onClick={() => dispatch({ type: 'delete_tacks', tackIds: [t.id] })}>Delete</Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="External agents · MCP">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${bridge.status === 'connected' ? 'bg-ok shadow-[0_0_8px_rgb(60_203_139/0.8)]' : bridge.status === 'connecting' ? 'animate-pulse bg-warn' : bridge.status === 'error' ? 'bg-bad' : 'bg-faint'}`} />
          <span className="text-[12px]">{bridge.status === 'connected' ? `Connected · ${bridge.calls} calls` : bridge.status === 'off' ? 'Not connected' : bridge.status}</span>
          {bridge.status === 'off' ? (
            <Button small className="ml-auto" onClick={connectBridge}>Connect agent bridge</Button>
          ) : (
            <Button small variant="plain" className="ml-auto" onClick={disconnectBridge}>Disconnect</Button>
          )}
        </div>
        {bridge.detail && <p className="text-[11px] text-warn">{bridge.detail}</p>}
        <p className="text-[11.5px] leading-relaxed text-faint">Let Claude Code (or any MCP client) edit this timeline through the same commands and undo history. Register the bridge once:</p>
        <code className="block select-all break-all rounded-lg border border-line bg-black/30 p-2.5 font-mono text-[10.5px] leading-relaxed text-sky/90">{bridgeCmd}</code>
        <Button small variant="plain" onClick={() => navigator.clipboard.writeText(bridgeCmd).then(() => toast('Copied', 'ok'))}>Copy command</Button>
      </Section>

      <Section title="Command console" right={<Button small variant="plain" onClick={() => setShowHelp((v) => !v)}>{showHelp ? 'Hide' : 'Protocol'}</Button>}>
        {showHelp && <pre className="scroll-thin max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-black/30 p-2.5 font-mono text-[10px] leading-relaxed text-muted">{PROTOCOL_HELP}</pre>}
        <textarea
          value={cmdText}
          onChange={(e) => setCmdText(e.target.value)}
          spellCheck={false}
          className={`${FIELD} h-28 w-full resize-y bg-black/30 p-2.5 font-mono text-[11px] leading-relaxed`}
        />
        <Button
          onClick={() => {
            try {
              const parsed = JSON.parse(cmdText);
              const commands = Array.isArray(parsed) ? parsed : [parsed];
              const r = agentApi.apply_commands({ commands, label: 'Console' });
              toast(`Applied: ${r.changes}`, 'ok');
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), 'error');
            }
          }}
        >
          Run commands
        </Button>
      </Section>
    </div>
  );
}
