// Browser side of the MCP bridge: connects to the local bridge process
// (bridge/server.mjs), which an MCP client such as Claude Code launches over
// stdio. Tool calls arrive here as {id, method, params} and run against
// agentApi; nothing is sent anywhere except back over this localhost socket.

import { agentApi, type AgentMethod } from './api';
import { setState, toast } from '../store/store';

export const BRIDGE_URL = 'ws://127.0.0.1:7331';

let ws: WebSocket | null = null;
let wanted = false;
let retry = 0;
let quiet = false;

function setStatus(status: 'off' | 'connecting' | 'connected' | 'error', detail?: string) {
  setState((s) => ({ bridge: { ...s.bridge, status, detail } }));
}

export function connectBridge() {
  wanted = true;
  quiet = false;
  open();
}

/** Look for a running bridge in the background (no toasts, no error state) so an agent can attach without a click. */
export function autoConnectBridge() {
  if (wanted) return;
  wanted = true;
  quiet = true;
  open();
}

export function disconnectBridge() {
  wanted = false;
  clearTimeout(retry);
  ws?.close();
  ws = null;
  setStatus('off');
}

function open() {
  if (ws && ws.readyState <= WebSocket.OPEN) return;
  if (!quiet) setStatus('connecting');
  const sock = new WebSocket(BRIDGE_URL);
  ws = sock;
  sock.onopen = () => {
    setStatus('connected');
    sock.send(JSON.stringify({ hello: 'be-an-engineer-video-editor', version: 1 }));
    if (!quiet) toast('Agent bridge connected', 'ok');
  };
  sock.onclose = () => {
    if (ws === sock) ws = null;
    if (!wanted) return setStatus('off');
    if (quiet) setStatus('off');
    else setStatus('error', 'Bridge not running — start your MCP client (or `npm run bridge`). Retrying…');
    retry = window.setTimeout(open, quiet ? 4000 : 3000);
  };
  sock.onmessage = async (e) => {
    let msg: { id: number; method: AgentMethod; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(String(e.data));
    } catch {
      return;
    }
    const fn = agentApi[msg.method] as ((p: unknown) => unknown) | undefined;
    setState((s) => ({ bridge: { ...s.bridge, calls: s.bridge.calls + 1 } }));
    try {
      if (!fn || String(msg.method).startsWith('_')) throw new Error(`Unknown method ${msg.method}`);
      const result = await fn(msg.params ?? {});
      sock.send(JSON.stringify({ id: msg.id, result: result ?? null }));
    } catch (err) {
      sock.send(JSON.stringify({ id: msg.id, error: err instanceof Error ? err.message : String(err) }));
    }
  };
}
