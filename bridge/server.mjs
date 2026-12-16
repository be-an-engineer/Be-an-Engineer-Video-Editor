#!/usr/bin/env node
// MCP bridge for Be an Engineer Video Editor.
//
// An MCP client (Claude Code, Claude Desktop, …) starts this over stdio. It
// opens a WebSocket on 127.0.0.1:7331; the editor tab connects to it from the
// Agent panel. Tool calls are relayed to the editor, which applies them
// through its normal command protocol and undo history.
//
//   claude mcp add be-editor -- node /path/to/be-an-engineer-video-editor/bridge/server.mjs
//
// stdout belongs to the MCP protocol: log to stderr only.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebSocketServer } from 'ws';
import { z } from 'zod';

const PORT = Number(process.env.BEE_BRIDGE_PORT || 7331);
const ALLOWED = new Set(
  ['http://localhost:5274', 'http://127.0.0.1:5274', 'app://editor', ...(process.env.BEE_ALLOWED_ORIGINS || '').split(',')].map((s) => s.trim()).filter(Boolean),
);
const log = (...a) => console.error('[be-editor-bridge]', ...a);

let editor = null;
let seq = 0;
const pending = new Map();

const wss = new WebSocketServer({
  host: '127.0.0.1',
  port: PORT,
  // Only the editor page may connect; a random website must not drive the timeline.
  verifyClient: ({ origin }) => ALLOWED.has(origin),
});
wss.on('listening', () => log(`waiting for the editor on ws://127.0.0.1:${PORT}`));
wss.on('error', (e) => log(e.code === 'EADDRINUSE' ? `port ${PORT} is busy (another bridge running?) — tools will report "not connected"` : e.message));
wss.on('connection', (sock) => {
  if (editor && editor !== sock) editor.close(1000, 'replaced by a newer editor tab');
  editor = sock;
  log('editor connected');
  sock.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if ('error' in msg) p.reject(new Error(msg.error));
    else p.resolve(msg.result);
  });
  sock.on('close', () => {
    if (editor === sock) editor = null;
    log('editor disconnected');
  });
});

function call(method, params = {}, timeoutMs = 120_000) {
  if (!editor || editor.readyState !== 1) {
    return Promise.reject(new Error('The editor is not connected. Open Be an Engineer Video Editor and click "Connect agent bridge" in the Agent tab.'));
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    editor.send(JSON.stringify({ id, method, params }));
  });
}

const text = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const error = (e) => ({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });
const relay = (method) => async (params) => {
  try {
    return text(await call(method, params));
  } catch (e) {
    return error(e);
  }
};

const server = new McpServer({ name: 'be-an-engineer-video-editor', version: '0.1.0' });

server.registerTool('help', { description: 'Command protocol reference for apply_commands. Read this first.' }, relay('help'));

server.registerTool(
  'read_project',
  {
    description: 'Read the open project. view=summary (tracks, clips, assets, tacks, session state), full (raw JSON document), or tacks.',
    inputSchema: { view: z.enum(['summary', 'full', 'tacks']).optional() },
  },
  relay('read_project'),
);

server.registerTool(
  'apply_commands',
  {
    description: 'Apply one or more edit commands as a single undo step. See `help` for the command list. Fails atomically with a reason if any command is invalid.',
    inputSchema: { commands: z.array(z.looseObject({ type: z.string() })).min(1), label: z.string().optional() },
  },
  relay('apply_commands'),
);

server.registerTool(
  'begin_agent_session',
  {
    description: 'Start a reviewed multi-step edit: takes a checkpoint and locks the user’s undo (they see your reason and can unlock). Always pair with end_agent_session.',
    inputSchema: { reason: z.string() },
  },
  relay('begin_agent_session'),
);

server.registerTool(
  'end_agent_session',
  { description: 'Finish the session. The user gets a timeline diff (added green, removed red, changed yellow) and approves or reverts it all.' },
  relay('end_agent_session'),
);

server.registerTool('undo', { description: 'Undo the last step of your own session.' }, relay('undo'));

server.registerTool(
  'detect_silences',
  {
    description: 'Find pauses on a track (default: the main speech track), in timeline seconds. Does not edit. thresholdDb defaults to an automatic estimate.',
    inputSchema: { trackId: z.string().optional(), thresholdDb: z.number().optional(), minSilence: z.number().optional(), padding: z.number().optional() },
  },
  relay('detect_silences'),
);

server.registerTool(
  'get_transcript',
  {
    description: 'Word-level transcript of an asset (source seconds) plus where each surviving word sits on the timeline.',
    inputSchema: { assetId: z.string() },
  },
  relay('get_transcript'),
);

server.registerTool('seek', { description: 'Move the playhead.', inputSchema: { time: z.number() } }, relay('seek'));

server.registerTool(
  'capture_frame',
  { description: 'Look at the preview frame (PNG) at a time on the timeline.', inputSchema: { time: z.number().optional() } },
  async (params) => {
    try {
      const r = await call('capture_frame', params);
      return { content: [{ type: 'image', data: r.data, mimeType: r.mimeType }, { type: 'text', text: `Frame at ${r.time}s` }] };
    } catch (e) {
      return error(e);
    }
  },
);

await server.connect(new StdioServerTransport());
log('MCP server ready on stdio');
