# Be an Engineer Video Editor

A CapCut-style editor for short-form and long-form social video that runs entirely on your own computer, in the browser. No account, no watermark, no upload, no subscription. Media never leaves the machine.

Built from the architecture spec in `docs/ARCHITECTURE.md` (local-first browser engine + one command protocol shared by people and AI agents).

## Get it

**Mac app.** Download the `.dmg` from the [latest release](../../releases/latest) (`arm64` for Apple Silicon, `x64` for Intel), open it and drag the app into Applications. The app isn't signed by Apple yet, so the first time: right-click the app → **Open** → **Open**. If macOS says the app "is damaged", run `xattr -cr "/Applications/Be an Engineer Video Editor.app"` once in Terminal.

**In the browser.** Open the web version on GitHub Pages (link in the repository's About box) in desktop Chrome or Edge. It runs entirely in your browser; nothing is uploaded. Click **Install** in the left rail to give it its own Dock icon.

**From source:**

```bash
npm install
npm run app                     # build and open the Mac app (Electron)
npm run dist:mac                # build the .dmg into release/ (on a Mac)
npm run build && npm start      # web version on http://localhost:5274
npm run dev                     # hot-reload while working on the code
```

On a Mac you can also double-click **`Start Video Editor.command`**: it builds, serves on `localhost:5274` and opens the editor as an installed Chrome app.

Needs **WebCodecs + File System Access**: the Mac app has them built in; in a browser use desktop Chrome or Edge. Other browsers are untested.

Projects are kept per place you run it: the Mac app, the web version and `localhost:5274` each have their own project list.

## What it does

**Editing**
- Multi-track timeline: video, audio and text tracks; move, trim, split (`S`), delete (`⌫`), ripple delete (`⇧⌫`), duplicate (`⌘D`), snapping, mute / hide / lock per track.
- Speed 0.1×–16× (later clips move with it), volume up to 200 %, fade in / out.
- Transform per layer: position, scale, rotation, opacity, fit or fill. Drag layers directly on the preview.
- Adjust: brightness, contrast, saturation, blur, and 16 blend modes.
- **Green screen** (Look tab): GPU chroma key with threshold, softness, spill, a hair-fringe cleaner and crop (garbage matte). Same key in preview and export.
- **Mirror** a layer (Basic tab).
- **Keyframes**: the ◆ next to Scale / Position / Rotation / Opacity sets a keyframe at the playhead; once a property has keys, changing it sets a key. Segments ease smoothly. Diamonds show on the clip in the timeline.
- **Camera** (timeline toolbar): a camera clip pans, zooms and rolls every layer on the tracks below it; text tracks above it (captions) stay fixed.
- **Speed up a range** (agent command `speed_range {start, end, speed}`): plays a stretch of the whole timeline faster or slower on every track, keyframes included, and pulls the rest along. For shortening a pause without a jump cut. No button for it yet.
- **Counting number**: a text clip can show a number that counts between values (e.g. COST $200 → $20,000), with text before and after it.
- Text boxes can wrap the whole block of lines (two-line labels in one box).
- **Master volume and limiter** (Project panel, Sound): one volume for the whole mix and a soft limiter that bends peaks under full scale instead of clipping. Identical in preview and export.
- **Sound level meter** next to the transport, so you can see that a clip is (or isn't) heard.
- **Camera depth** (Basic tab, when the timeline has a camera): how much the camera moves a layer. 85 % on a background gives parallax; 0 % pins a layer to the screen.
- A video's sound can sit on an audio track by itself (the picture clip can then be muted).
- Fonts: Inter, IBM Plex Mono, Anton, ZY Elegant (the caption font), Fira Sans. Text boxes can be pills with an outline; captions can highlight the spoken word by colour only.
- Titles and captions with outline, box, highlight colour, pop-in and word-highlight animation.
- Undo / redo for everything (`⌘Z` / `⇧⌘Z`). Autosaves.

**Formats**
- 9:16 (TikTok, Shorts, Reels), 1:1, 4:5, 16:9, 16:9 4K. Layout is stored relative to the frame, so one edit switches format cleanly.
- Safe-zone overlay for vertical video.
- Export MP4 (H.264 + AAC) or WebM (VP9 + Opus) with the machine's hardware encoder, at full / smaller / draft size, and **several formats in one go** from the same edit. Single exports stream straight to disk, so there's no size limit.

**Audio**
- **Music library** composed on your computer in six styles (tech, lo-fi, pop, ambient, cinematic, trap). Royalty-free, cut to the length of your video, with a fade-out; shuffle for a new variation.
- **Auto-ducking**: music drops under speech (video audio and voiceovers) and comes back in the pauses. Adjustable level, on by default for new music.
- **Sound effects**: whoosh, swipe, pop, click, ding, success, notification, riser, impact, glitch, typing, error buzz. Dropped at the playhead.
- **Voiceover**: record from the microphone while the video plays; lands on the timeline where you started.
- **Fit to video length** and volume presets for music clips.

**Looks**
- One-click looks (Vivid, Punch, Bright, Matte, Faded, Mono, Noir, Moody) previewed on your own footage, plus manual adjust.

**AI, all local and free**
- **Cut pauses**: finds silences from the audio level curve and removes them (or marks them for review).
- **Transcription** with word-level timing (Whisper via Transformers.js; WebGPU when available, otherwise CPU). The model downloads once from Hugging Face.
- **Edit by text**: delete words in the transcript and the video is cut to match. Struck-through words are already gone.
- **Captions** generated from the transcript in four styles (incl. the brand style), with the spoken word highlighted.
- **Cut fillers** (um, uh, erm…) when Whisper writes them down. It often doesn't.

**Agents**
- Every edit, from you or from an AI, is a JSON command in one protocol with one undo history.
- An agent works inside a **session**: a checkpoint is taken and your undo is locked (with the reason shown and an Unlock button), so a stray `⌘Z` can't break a multi-step edit.
- When it finishes you get a **timeline diff**: added clips green, changed yellow, removed red. Then **Approve all** or **Revert all**.
- **Tacks**: agents pin notes, questions and suggested cuts to time ranges. A tack goes *outdated* when the content under it changes.
- The built-in pause / caption / filler tools run as agents too, so you review their work the same way.

## Let Claude edit the timeline (MCP)

Register the bridge once with Claude Code:

```bash
claude mcp add be-editor -- node "$HOME/be-an-engineer-video-editor/bridge/server.mjs"   # where you cloned the repo
```

Then open the editor, go to **Agent → Connect agent bridge**, and ask Claude things like "tighten the pauses in the first 15 seconds and add captions". Tools: `help`, `read_project`, `apply_commands`, `begin_agent_session`, `end_agent_session`, `undo`, `detect_silences`, `get_transcript`, `seek`, `capture_frame` (Claude can look at the frame). The bridge listens on `127.0.0.1:7331` and only accepts the editor (`localhost:5274` and the Mac app). To drive the web version, start it with `BEE_ALLOWED_ORIGINS=https://<owner>.github.io`.

The editor also looks for a bridge by itself every few seconds, so an agent can attach to the open app without a click. For scripts there is `scripts/agent-http.mjs <folder>`: the same bridge with an HTTP front (`POST 127.0.0.1:5298/call {"method","params"}`), which also serves files from `<folder>` for `import_url`. Extra agent methods: `import_url`, `make_sfx`, `remove_asset`, `reload`, `play` / `pause`, `capture_frame {full: true}` for a full-size frame, `capture_source {clipId}` for the exact frame a clip's key receives, `render_audio` (the export's sound as a WAV without rendering the picture, for measuring loudness), and `probe_audio {from, to}`, which plays the preview with the speakers muted and returns the level of the mix over time plus how every audible clip behaved. That is how an agent listens.

The **Command console** in the Agent tab runs the same JSON commands by hand.

## Privacy

Media, projects, waveforms and transcripts stay in this browser profile (IndexedDB) and your own files. The only network requests are Google Fonts and, the first time you transcribe, the Whisper model download from huggingface.co.

## Keyboard

`Space` play/pause · `S` split · `⌫` delete · `⇧⌫` ripple delete · `⌘D` duplicate · `⌘A` select all · `←/→` one frame (`⇧` one second) · `Home/End` · `⌘=`/`⌘-` or `⌘`+scroll to zoom · `Esc` deselect

## Tests

```bash
npm test          # core: commands, cuts, history/agent sessions, tacks, silence, captions
npm run e2e       # real Chrome: import → agent cuts pauses → title → export → ffprobe checks → MCP bridge
npm run e2e:full  # + local Whisper transcription, captions, reload/restore
```

The e2e script expects the app on `localhost:5274` (`npm run build && npm start`) and test media from `scripts/make-test-media.sh` (ffmpeg + macOS `say`).

## Code map

| Path | What |
|---|---|
| `src/core/` | Project model, command protocol, undo history + agent sessions, diff, tacks. Pure TypeScript, no DOM. |
| `src/ai/` | Silence detection, transcript→captions/cuts, Whisper worker. |
| `src/media/` | Import/probe (Mediabunny), waveform + thumbnails, persistence. |
| `src/render/` | Compositor (shared by preview and export), real-time player, WebCodecs exporter. |
| `src/agent/` | Agent API (`window.bee`) and the browser end of the MCP bridge. |
| `src/store/` | App state and actions; built-in assistants. |
| `src/ui/` | React interface. |
| `bridge/server.mjs` | MCP server (stdio) ⇄ WebSocket relay to the editor. |
| `electron/main.cjs` | The Mac app: the built editor in its own window, served from `app://editor`. |
| `.github/workflows/` | Builds the `.dmg` (tag `v*` or by hand) and publishes the web version to GitHub Pages. |
