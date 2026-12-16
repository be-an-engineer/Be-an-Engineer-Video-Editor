#!/usr/bin/env node
// HTTP front for the agent bridge, for scripts (the MCP bridge in bridge/server.mjs is for MCP clients).
// It listens for the editor on ws://127.0.0.1:7331 (the editor looks for it by itself every few seconds)
// and takes calls on http://127.0.0.1:5298:
//   POST /call  {"method":"read_project","params":{}}   -> {"result":...} | {"error":"..."}
//   GET  /status                                         -> {"connected":true|false}
//   GET  /files/<name>   serves files from the folder given as argv[2] (for import_url)
// Only the editor page (localhost:5274) may connect or fetch.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';

const root = process.argv[2] ? path.resolve(process.argv[2]) : null;
const ALLOWED = new Set(['http://localhost:5274', 'http://127.0.0.1:5274', 'app://editor']);
let editor = null;
let seq = 0;
const pending = new Map();

const wss = new WebSocketServer({ host: '127.0.0.1', port: 7331, verifyClient: ({ origin }) => ALLOWED.has(origin) });
wss.on('connection', (sock) => {
  if (editor && editor !== sock) editor.close(1000, 'replaced by a newer editor window');
  editor = sock;
  console.log('editor connected');
  sock.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    p('error' in msg ? { error: msg.error } : { result: msg.result });
  });
  sock.on('close', () => { if (editor === sock) editor = null; console.log('editor disconnected'); });
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/files/') && root) {
    const f = path.join(root, path.basename(decodeURIComponent(url.pathname)));
    const origin = req.headers.origin;
    res.setHeader('Access-Control-Allow-Origin', origin && ALLOWED.has(origin) ? origin : 'http://localhost:5274');
    if (!fs.existsSync(f)) { res.statusCode = 404; return res.end('not found'); }
    const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.wav': 'audio/wav', '.json': 'application/json', '.mp4': 'video/mp4' };
    res.setHeader('Content-Type', types[path.extname(f)] ?? 'application/octet-stream');
    return fs.createReadStream(f).pipe(res);
  }
  res.setHeader('Content-Type', 'application/json');
  if (url.pathname === '/status') return res.end(JSON.stringify({ connected: !!editor && editor.readyState === 1 }));
  if (url.pathname === '/call' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    if (!editor || editor.readyState !== 1) return res.end(JSON.stringify({ error: 'The editor is not connected (is it open? it looks for the bridge every 4 s)' }));
    const { method, params } = JSON.parse(body);
    const id = ++seq;
    const out = await new Promise((resolve) => {
      pending.set(id, resolve);
      setTimeout(() => { if (pending.delete(id)) resolve({ error: `${method} timed out` }); }, 180_000);
      editor.send(JSON.stringify({ id, method, params: params ?? {} }));
    });
    return res.end(JSON.stringify(out));
  }
  res.statusCode = 404;
  res.end('{}');
}).listen(5298, '127.0.0.1', () => console.log('agent-http on 127.0.0.1:5298, files from', root));
