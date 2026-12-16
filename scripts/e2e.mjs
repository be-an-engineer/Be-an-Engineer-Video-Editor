// End-to-end check in real Chrome: import → analyse → agent session that cuts
// silences → add a title → export MP4 → verify the file with ffprobe.
// Optional: --transcribe (downloads whisper-tiny once) and --bridge (MCP).
//
//   npm run build && npx vite preview &   then   node scripts/e2e.mjs [--transcribe] [--bridge]

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const URL = process.env.BEE_URL || 'http://localhost:5274/';
const OUT = resolve('test-output');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const args = new Set(process.argv.slice(2));
let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`);
  if (!ok) failures++;
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1500,950'],
  userDataDir: resolve(OUT, 'chrome-profile'),
});
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 950 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.bee?._state().booted, { timeout: 20000 });
// Fresh project for a repeatable run.
await page.evaluate(() => {
  const d = window.bee._state().ed.doc;
  const commands = [
    ...Object.keys(d.assets).map((assetId) => ({ type: 'remove_asset', assetId })),
    ...(Object.keys(d.tacks).length ? [{ type: 'delete_tacks', tackIds: Object.keys(d.tacks) }] : []),
  ];
  const left = Object.keys(d.clips).filter((id) => d.clips[id].type === 'text');
  if (left.length) commands.push({ type: 'remove_clips', clipIds: left });
  if (commands.length) window.bee.apply_commands({ commands });
});

console.log('Import + analysis');
const input = await page.$('input[type=file][multiple]');
await input.uploadFile(resolve(OUT, 'tone.mp4'));
await page.waitForFunction(() => {
  const s = window.bee._state();
  const a = Object.values(s.ed.doc.assets)[0];
  return a && s.analyses[a.id]?.envelope && s.thumbs[a.id]?.strip;
}, { timeout: 30000 });
let sum = await page.evaluate(() => window.bee.read_project());
check(sum.assets.length === 1 && sum.assets[0].width === 1280, `probed asset ${sum.assets[0]?.name} ${sum.assets[0]?.width}×${sum.assets[0]?.height}`);
check(Math.abs(sum.duration - 10) < 0.1, `first video auto-placed on the timeline (duration ${sum.duration})`);

console.log('Agent session: detect + cut silences');
const silences = await page.evaluate(() => window.bee.detect_silences({ minSilence: 0.5, padding: 0.1 }));
check(silences.length === 2, `found ${silences.length} pauses: ${JSON.stringify(silences.map((s) => [s.start, s.end]))}`);
await page.evaluate(async (ranges) => {
  window.bee.begin_agent_session({ reason: 'E2E tighten pacing' });
  const cmds = [...ranges].sort((a, b) => b.start - a.start).map((r) => ({ type: 'cut_range', start: r.start, end: r.end }));
  window.bee.apply_commands({ commands: cmds, label: 'cut pauses' });
}, silences);
const locked = await page.evaluate(() => window.bee.read_project().session?.undoLocked);
check(locked === true, 'user undo locked during the agent session');
const ended = await page.evaluate(() => window.bee.end_agent_session());
check(/added|removed|changed/.test(ended.review), `review diff: ${ended.review}`);
sum = await page.evaluate(() => window.bee.read_project());
check(Math.abs(sum.duration - 6.2) < 0.15, `timeline tightened to ${sum.duration}s (expected ≈6.2)`);
check(sum.reviewPending, 'review pending for the user');

console.log('Title + export');
await page.evaluate(() => window.bee.apply_commands({ commands: [{ type: 'add_clip', clip: { type: 'text', text: 'Bad advice that works', start: 0.5, duration: 3, transform: { y: -0.3 } } }] }));
await page.evaluate(() => window.bee.seek({ time: 1.2 }));
await new Promise((r) => setTimeout(r, 1200));
await page.screenshot({ path: resolve(OUT, 'ui.png') });
const b64 = await page.evaluate(async () => {
  const r = await window.bee._export({ container: 'mp4', quality: 'medium' });
  const buf = new Uint8Array(await r.blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { data: btoa(s), codec: r.videoCodec, audio: r.audioCodec, secs: r.seconds };
});
const outFile = resolve(OUT, 'export.mp4');
writeFileSync(outFile, Buffer.from(b64.data, 'base64'));
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height,nb_frames', '-of', 'json', outFile]).toString());
const v = probe.streams.find((s) => s.width);
const a = probe.streams.find((s) => !s.width);
check(v?.codec_name === 'h264' && v.width === 1080 && v.height === 1920, `video ${v?.codec_name} ${v?.width}×${v?.height}, ${v?.nb_frames} frames`);
check(a?.codec_name === 'aac', `audio ${a?.codec_name}`);
check(Math.abs(Number(probe.format.duration) - 6.2) < 0.2, `file duration ${Number(probe.format.duration).toFixed(2)}s, encoded in ${b64.secs.toFixed(1)}s`);
// The cut must have removed the silent stretch: loudness should be steady across the file.
const sd = execFileSync('sh', ['-c', `ffmpeg -hide_banner -i "${outFile}" -af silencedetect=n=-40dB:d=0.4 -f null - 2>&1 | grep -c silence_start || true`]).toString().trim();
check(sd === '0', `no silence ≥0.4 s left in the exported audio (found ${sd})`);
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '1.2', '-i', outFile, '-frames:v', '1', resolve(OUT, 'export-frame.png')]);

console.log('Audio: generated music, ducking, sound effect');
await page.evaluate(() => window.bee._addMusic('tech', 1));
const music = await page.evaluate(() => {
  const d = window.bee._state().ed.doc;
  const c = Object.values(d.clips).find((x) => x.type === 'media' && /\(music\)/.test(d.assets[x.assetId].name));
  const end = Math.max(...Object.values(d.clips).filter((x) => d.tracks.find((t) => t.id === x.trackId).kind !== 'audio').map((x) => x.start + x.duration));
  return c && { track: d.tracks.find((t) => t.id === c.trackId).kind, duration: c.duration, end, volume: c.volume, ranges: c.duck?.ranges.length ?? 0 };
});
check(music && music.track === 'audio' && Math.abs(music.duration - music.end) < 0.05, `music on an audio track, ${music?.duration.toFixed(2)} s for ${music?.end.toFixed(2)} s of video`);
check(music?.ranges > 0, `music ducks under ${music?.ranges} speech ranges`);
await page.evaluate(() => window.bee.seek({ time: 1 }));
await page.evaluate(() => window.bee._addSfx('pop'));
const sfx = await page.evaluate(() => {
  const d = window.bee._state().ed.doc;
  return Object.values(d.clips).find((x) => x.type === 'media' && /\(sfx\)/.test(d.assets[x.assetId].name));
});
check(sfx && Math.abs(sfx.start - 1) < 0.01, `sound effect at the playhead (${sfx?.start})`);
const mix = await page.evaluate(async () => {
  const r = await window.bee._export({ container: 'mp4', quality: 'medium', width: 540, height: 960 });
  const buf = new Uint8Array(await r.blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return s;
});
const mixFile = resolve(OUT, 'export-music.mp4');
writeFileSync(mixFile, Buffer.from(mix, 'binary'));
const mixProbe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', mixFile]).toString());
check(mixProbe.streams.some((st) => st.codec_name === 'aac'), 'export with music + effect has an AAC track');
await page.evaluate(() => window.bee._setState({ leftTab: 'audio' }));
await new Promise((r) => setTimeout(r, 600));
await page.screenshot({ path: resolve(OUT, 'ui-audio.png') });

if (args.has('--transcribe')) {
  console.log('Transcription (whisper-tiny, downloads once)');
  await page.evaluate(() => {
    const d = window.bee._state().ed.doc;
    window.bee.apply_commands({ commands: [{ type: 'remove_clips', clipIds: Object.keys(d.clips) }, ...Object.keys(d.assets).map((assetId) => ({ type: 'remove_asset', assetId }))] });
  });
  const input2 = await page.$('input[type=file][multiple]');
  await input2.uploadFile(resolve(OUT, 'speech.mp4'));
  await page.waitForFunction(() => {
    const s = window.bee._state();
    const a = Object.values(s.ed.doc.assets)[0];
    return a && s.analyses[a.id]?.envelope;
  }, { timeout: 30000 });
  const assetId = await page.evaluate(() => Object.keys(window.bee._state().ed.doc.assets)[0]);
  const t0 = Date.now();
  await page.evaluate((id) => window.bee._transcribe(id), assetId);
  const tr = await page.evaluate((id) => window.bee.get_transcript({ assetId: id }), assetId).catch((e) => ({ error: String(e) }));
  check(!tr.error && tr.words.length >= 10, `transcript in ${((Date.now() - t0) / 1000).toFixed(0)}s: “${tr.text ?? tr.error}”`);
  check(tr.words?.every((w) => w.end >= w.start), 'word timestamps are ordered');
  await page.evaluate((id) => window.bee._captions(id, 'bold'), assetId);
  const caps = await page.evaluate(() => Object.values(window.bee._state().ed.doc.clips).filter((c) => c.type === 'text' && c.role === 'caption'));
  check(caps.length >= 4 && caps.every((c) => c.words?.length), `${caps.length} captions with word timing: ${caps.slice(0, 4).map((c) => `“${c.text}”`).join(' ')}`);
  await page.evaluate(() => window.bee._setState({ leftTab: 'transcript', selection: [] }));
  await page.evaluate(() => window.bee.seek({ time: 1.0 }));
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: resolve(OUT, 'ui-captions.png') });

  console.log('Reload restores the session');
  await new Promise((r) => setTimeout(r, 800)); // let autosave land
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.bee?._state().booted, { timeout: 20000 });
  const restored = await page.evaluate((id) => {
    const s = window.bee._state();
    return { media: s.media[id], transcript: !!s.transcripts[id], captions: Object.values(s.ed.doc.clips).filter((c) => c.type === 'text').length, envelope: !!s.analyses[id]?.envelope };
  }, assetId);
  check(restored.media === 'ready' && restored.transcript && restored.captions === caps.length && restored.envelope, `after reload: media ${restored.media}, transcript ${restored.transcript}, ${restored.captions} captions, waveform ${restored.envelope}`);
}

if (args.has('--bridge')) {
  console.log('MCP bridge');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'e2e', version: '1' });
  await client.connect(new StdioClientTransport({ command: 'node', args: [resolve('bridge/server.mjs')], stderr: 'ignore' }));
  await page.evaluate(() => window.bee._connectBridge());
  await page.waitForFunction(() => window.bee._state().bridge.status === 'connected', { timeout: 10000 });
  const tools = await client.listTools();
  check(tools.tools.length >= 9, `bridge exposes ${tools.tools.length} tools`);
  const read = await client.callTool({ name: 'read_project', arguments: {} });
  const proj = JSON.parse(read.content[0].text);
  check(Array.isArray(proj.tracks), `read_project over MCP: ${proj.tracks.length} tracks, ${proj.duration}s`);
  const bad = await client.callTool({ name: 'apply_commands', arguments: { commands: [{ type: 'split_clip', clipId: 'nope', at: 1 }] } });
  check(bad.isError && /No clip/.test(bad.content[0].text), `invalid command rejected with reason: ${bad.content[0].text}`);
  const frame = await client.callTool({ name: 'capture_frame', arguments: { time: 1 } });
  check(frame.content[0]?.type === 'image' && frame.content[0].data.length > 1000, 'capture_frame returns a PNG');
  await client.close();
}

const realErrors = errors.filter((e) => !/favicon|DevTools/.test(e));
check(realErrors.length === 0, `no page errors${realErrors.length ? `: ${realErrors.slice(0, 3).join(' | ')}` : ''}`);
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
