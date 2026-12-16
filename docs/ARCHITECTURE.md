# Architecture and roadmap

This maps the research spec ("Arhitektonska specifikacija i financijska analiza samostalne AI-nativne aplikacije za obradu videa na društvenim mrežama") onto what is built in v0.1, what is deliberately different, and what comes next.

## The shape

The spec's central decision holds: **no server renders anything.** Editing, effects, preview, transcription and export run on the user's machine in the browser, so standard use costs $0/month. The cloud is an optional add-on for heavy jobs. It is not built yet.

```
UI (React) ─┐
Built-in    ├─► command protocol (JSON) ─► applyCommand (pure) ─► history + agent session ─► project document
assistants ─┤                                                                                    │
MCP agents ─┘ (bridge: stdio ⇄ ws://127.0.0.1:7331)                                               ▼
                                                     compositor ◄── preview player (<video> pool, hardware decode)
                                                         ▲
                                                         └──── exporter (WebCodecs decode → canvas → VideoEncoder → MP4/WebM)
```

## Spec → v0.1

| Spec domain | Status in v0.1 |
|---|---|
| **1. Timeline + text-based editing** | Built. Multi-track NLE (split, trim, move, speed, ripple), plus transcript editing where deleting words cuts the video. Slip/slide, pre-compositions and Bézier keyframes are not built yet. |
| **2. Effects & compositing** | Partly built. Brightness/contrast/saturation/blur and the 16 canvas blend modes are GPU-backed via the canvas pipeline. Chroma key is a WebGL2 stage (`src/render/chroma.ts`) inside the Canvas 2D compositor; keyframes (`src/core/anim.ts`) and a camera clip type were added 2026-12-09. LUTs, distortions and 3D/GLB scenes are not built. |
| **3. Retention / pacing** | Built. Silence detection and removal (mark-for-review or cut), filler-word cuts, captions with word highlight, safe zones. B-roll insertion and highlight extraction are roadmap. |
| **4. Agents via MCP** | Built. One JSON command protocol for people and agents with shared undo, `begin_agent_session` with undo locking + manual unlock, Tacks (create/read/update/delete, outdated detection), Timeline Diff with Approve all / Revert all, and an MCP server with `capture_frame` so the agent can see the frame. Video receipts / resumable renders are not built. |
| **5. Distribution & analytics (Social Hub)** | Not built. Needs registered developer apps and OAuth client IDs for each platform (see notes). |
| **Formats** | Built. 9:16, 1:1, 4:5, 16:9, 4K presets; one edit exports to several formats at once. |
| **Export** | Built. Real WebCodecs encoding (H.264/HEVC/AV1 in MP4, VP9/AV1 in WebM), frame-accurate, streamed to disk. MOV/MKV output and H.265 selection are not exposed in the UI yet. |
| **Local persistence** | Built. Project JSON, File System Access handles (multi-GB originals re-open without copying), waveforms, thumbnails, transcripts in IndexedDB. |
| **Transcription** | Built locally. Whisper tiny/base/small (Transformers.js, WebGPU or WASM) with word timestamps. Cloud WhisperX + diarization is roadmap. |

## Where v0.1 deliberately differs from the spec

- **Compositing is Canvas 2D, not WebGPU shaders (yet).** Chrome's canvas is GPU-accelerated, and its filter and blend pipeline covered every effect in v0.1 with far less code. The compositor is one function (`src/render/compositor.ts`) used by both preview and export, so a WebGPU version can replace it later without touching the rest. It becomes necessary for chroma key, LUTs, Anime4K upscaling and 3D.
- **The core is TypeScript, not Rust/WASM.** The command core is pure and deterministic, which is the property the spec wants. Rust isn't installed on this Mac, and timeline maths isn't a bottleneck at this scale. Porting `src/core` to Rust/WASM is mechanical if profiling ever asks for it.
- **Custom history instead of Zundo; no TanStack Router or shadcn/ui.** Undo locking, checkpoints and diff review need control that Zundo doesn't give. It's a single-screen app, so a router adds nothing. The UI uses Tailwind 4 directly.
- **IndexedDB + file handles instead of OPFS for media.** Copying a 5 GB original into OPFS doubles disk use. Handles re-open the original in place.
- **Preview sound comes from decoded buffers (since 2026-12-09).** Files up to 10 minutes are decoded once (Mediabunny) and played as Web Audio buffer sources on the timeline clock; the `<video>` elements only supply pictures. Before that a clip's sound depended on its video element keeping up, with up to five HEVC decoders running. Longer files still play through their media element. Everything passes a master gain with an analyser (`player.level()`).
- **Chroma key, steadied in time.** The compositor tells the keyer which clip and timeline moment each frame is; the matte is blended with that clip's previous matte where they hardly differ (up to half and half), skipped after a seek. A soft, wide edge is used where the picture is dark, and half-transparent warm pixels have green held to the mean of red and blue (a fast hand blurred over the screen came out yellow-green). In the preview a video frame can be drawn twice (60 Hz paint, 30 fps video), so the preview steadies slightly less than the export.
- **Chroma key floor.** Greenness is measured as (g − max(r,b)) / max(g, 64/255) on a 3×3-smoothed copy. Chrome's HLG → SDR conversion crushes black cloth to about (0, 8, 3); a lower floor read that green cast as screen and made sleeve edges ragged on bright backgrounds. `keylab.py` in the Chinese Whispers folder is a numpy copy of the shader for trying rules on frames saved with `capture_source`.
- **Preview uses `<video>` elements, export uses WebCodecs.** The browser's own players give smooth hardware playback with audio. Export needs frame accuracy, so it decodes each frame itself. Both draw through the same compositor.
- **Speed changes pitch** (preview and export match). Pitch-preserving speed needs a time-stretch stage in the audio mixer.

## Roadmap

1. **WebGPU compositor**: chroma key, LUTs, sharpen, vignette, transitions, Anime4K real-time upscale.
2. **Keyframes**: per-property animation with Bézier easing; slip/slide tools; compound clips.
3. **Auto-reframe 16:9 → 9:16**: face tracking in the browser with MediaPipe Face Detector (Apache-2.0) and a smoothed virtual camera. Chosen over YOLOv8, see notes.
4. **Voice**: Kokoro-82M TTS for narration (`kokoro-js` in a worker). There is already a `kokoro-v1.0.onnx` in `~/Be an Engineer/models/kokoro`. Noise removal with DeepFilterNet3 (ONNX).
5. **Optional cloud workers** for long podcasts: WhisperX large-v3-turbo + pyannote diarization, SAM 2 matting, on per-second GPU (RunPod-style) behind a queue, with Cloudflare R2 for storage. Only if local isn't enough.
6. **Social Hub**: OAuth 2.0 publishing to YouTube, TikTok, Instagram, Facebook, LinkedIn, plus analytics pull-back.

## Notes on the research (worth knowing before building 3, 5 and 6)

- **YOLOv8 is AGPL-3.0**, which conflicts with the spec's own rule of permissive licences only (Apache/MIT/BSD). Shipping it inside a distributed app obliges you to open-source the app. MediaPipe's face detector (Apache-2.0) does the auto-reframe job without that obligation. **Video2X is AGPL-3.0** too. Real-ESRGAN (BSD-3) and GFPGAN (Apache-2.0) can be used directly.
- **pyannote 3.1** code is MIT, but the model weights are gated on Hugging Face. Each deployment needs an accepted licence and an access token.
- **Platform publishing isn't free of gatekeeping.** TikTok's Content Posting API restricts posts from unaudited apps to private visibility until the app passes TikTok's audit. Uploads through YouTube Data API projects that haven't completed Google's audit are also locked to private. Plan for those reviews before promising one-click public posting.
- The spec cites several open-source editors as models (Velocut, KubeezCut, WeftCut, Kinocut, OpenReel, FreeCut). None of them was checked or used here. This build depends only on Mediabunny, Transformers.js, React, Zustand, Immer, Tailwind and the MCP SDK.
- Cost claims: the $0 tier is real for this build. The only external requests are Google Fonts and a one-time model download. The cloud tiers' figures come from the spec and haven't been re-verified.
