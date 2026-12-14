# Hono Media Backend (Video & Audio Ingestion & Streaming)

A high-performance backend built with [Hono](https://hono.dev) and [Bun](https://bun.com) designed specifically to:
1. **Take inputs (Route 1)**: Receive video files, audio files, and basic text/metadata inputs via `multipart/form-data`.
2. **Output/Emit media (Route 2)**: Stream video and audio with HTTP 206 Partial Content (Range requests) for smooth browser playback, seeking, and scrubbing.

---

## Browser access

SimpleCut calls Hono directly. Send a WorkOS access token in the
`Authorization: Bearer <token>` header for protected endpoints. Hono
verifies the token through Convex and uses the verified user for ownership
checks. Only allow trusted frontend origins in `CORS_ORIGINS`. Never send a
shared internal secret or WorkOS identity headers from browser code.

The editor can use `/api/gemini/transform`, `/api/gemini/caption` and
`/api/gemini/workflow` directly. The original Hono paths remain available.

## 🚀 Quick Start

### 1. Install Dependencies
```bash
bun install
```

### 2. Start the Server
```bash
# Start in development mode with auto-reload
bun run dev

# Or standard run
bun run start
```
The server will start at: `http://localhost:3001`

### 3. Run Automated Tests
```bash
bun test
```

---

## 📡 The Two Core Routes

### 1. Input Route: `POST /api/upload`
Accepts `multipart/form-data` with video, audio, and basic metadata.

#### Form Fields:
- `video`: Video file (`.mp4`, `.webm`, `.mov`, `.mkv`, etc.)
- `audio`: Audio file (`.mp3`, `.wav`, `.m4a`, `.aac`, etc.)
- `title`: Basic string input (e.g. title of the clip)
- `description`: Basic string input (e.g. description or notes)
- `metadata`: Optional JSON string with custom properties

#### Example `curl` Request:
```bash
curl -X POST -H "Authorization: Bearer $WORKOS_ACCESS_TOKEN" http://localhost:3001/api/upload \
  -F "title=Sample Episode" \
  -F "description=First test recording" \
  -F "video=@/path/to/video.mp4" \
  -F "audio=@/path/to/audio.mp3" \
  -F 'metadata={"genre":"tech"}'
```

#### JSON Response (HTTP 201):
```json
{
  "success": true,
  "message": "Media inputs received and processed successfully.",
  "data": {
    "id": "med_8f23475e-1ca",
    "title": "Sample Episode",
    "description": "First test recording",
    "createdAt": "2026-11-20T13:51:55.000Z",
    "metadata": { "genre": "tech" },
    "video": {
      "originalName": "video.mp4",
      "filename": "video_med_8f23475e-1ca.mp4",
      "size": 1248576,
      "mimeType": "video/mp4",
      "streamUrl": "/api/stream/video/video_med_8f23475e-1ca.mp4",
      "downloadUrl": "/api/download/video/video_med_8f23475e-1ca.mp4"
    },
    "audio": {
      "originalName": "audio.mp3",
      "filename": "audio_med_8f23475e-1ca.mp3",
      "size": 654321,
      "mimeType": "audio/mpeg",
      "streamUrl": "/api/stream/audio/audio_med_8f23475e-1ca.mp3",
      "downloadUrl": "/api/download/audio/audio_med_8f23475e-1ca.mp3"
    }
  }
}
```

---

### 2. Output / Emit Route: `GET /api/stream/:type/:filename`
Emits the video or audio stream with full HTTP Range request support (`206 Partial Content`).

- **Video Stream**: `GET /api/stream/video/:filename`
- **Audio Stream**: `GET /api/stream/audio/:filename`

#### Features:
- **HTTP 206 Partial Content**: Supports `Range: bytes=start-end` headers so HTML5 `<video>` and `<audio>` tags can buffer smoothly, start instantly, and seek to any position.
- **Accurate MIME types**: Automatically detects and sets `video/mp4`, `audio/mpeg`, etc.
- **Cache-Control & Range Headers**: Sends `Accept-Ranges: bytes` and `Content-Range`.

#### HTML Usage:
Protected audio and video requests need a bearer header. Use
`resolveMediaSource` in SimpleCut for native media controls and release
the temporary object URL when playback ends.

---

### 3. Video Transformation & Face Swap Route: `POST /api/transform`
Set `E2B_API_KEY` on the Hono backend for cloud rendering. The backend serves edited output from the existing stream and download routes. `E2B_TEMPLATE` selects the sandbox image. The default `base` image installs FFmpeg when needed.

- **Video Transformation** uses hybrid routing by default. The server handles trim outputs up to 12 seconds, audio extraction, and stream-copy muting for inputs up to 64 MiB. Local FFmpeg runs have a 15-second budget and a two-job concurrency limit. Heavy renders and local capacity misses go to E2B. Set `MEDIA_EDIT_MODE=e2b` for E2B-only file editing.
- **Face Swap**: Only if the user explicitly specifies **faceswap** (e.g. `face swap` or `faceswap` in prompt or `mode="faceswap"`), only then does it start the **Colab / Python pipeline** (`process_genjustu.py`, `pyStarted: true`, `colabStarted: true`).

#### Example request for a trim
```bash
curl -X POST -H "Authorization: Bearer $WORKOS_ACCESS_TOKEN" http://localhost:3001/api/transform \
  -F "title=Podcast Clip" \
  -F "prompt=Trim from 2s to 8s" \
  -F "video=@/path/to/video.mp4"
```
Response:
```json
{
  "success": true,
  "type": "video_transformation",
  "mode": "hono_direct",
  "isFaceswap": false,
  "pyStarted": false,
  "colabStarted": false,
  "message": "Trimmed video to 2s–8s.",
  "data": { ... }
}
```

#### Example Request (Face Swap - Starts Colab / Python):
```bash
curl -X POST -H "Authorization: Bearer $WORKOS_ACCESS_TOKEN" http://localhost:3001/api/transform \
  -F "title=Face Swap Test" \
  -F "prompt=Faceswap video character with target face" \
  -F "video=@/path/to/video.mp4"
```
Response:
```json
{
  "success": true,
  "type": "faceswap",
  "mode": "colab_faceswap",
  "isFaceswap": true,
  "pyStarted": true,
  "colabStarted": true,
  "jobId": "job_abc123",
  "message": "Face Swap specified: Colab/Python pipeline initiated.",
  "data": { ... }
}
```

---

## 🛠️ Additional Helper Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/` | Built-in interactive browser web UI to test uploading & streaming |
| `POST` | `/api/transform` | Route for video transformation (Hono direct) & Face Swap (Colab pipeline) |
| `GET` | `/api/transform/jobs/:id` | Check Face Swap / Colab pipeline job status and execution logs |
| `GET` | `/api/transform/jobs` | List all transformation jobs |
| `GET` | `/api/media/:filename` | Shortcut to stream any media file |
| `GET` | `/api/download/:type/:filename` | Emits media as an attachment (`Content-Disposition: attachment`) |
| `GET` | `/api/list` | Returns JSON list of all uploaded media records |
| `GET` | `/api/health` | Health check (returns status, Bun version, uptime) |
| `GET` | `/api/workflow/skills` | Lists the prebuilt skills the Gemini agent can use (read-only) |
| `GET` | `/api/workflow/plugins` | Lists installed plugins and the tools/skills they added (read-only) |
| `POST` | `/api/effects` | Renders face-tracking video effects from an explicit plan (no Gemini needed) |

---

## 🧩 Gemini Agent Skills & Plugins

The agent at `POST /api/workflow/agent` supports **skills** and **plugins**. Both are set up by developers in this repo and loaded once at startup. No API route lets end users add or change them.

| | What it is | Where it lives |
|---|---|---|
| **Tool** | A function Gemini can call (`face_swap`, `caption`, ...) | `gemini-agent-workflow.ts` or a plugin |
| **Skill** | Instructions that tell Gemini *when* and *how* to use tools. No code. | `skills/<name>/SKILL.md` or a plugin's skills folder |
| **Plugin** | A TypeScript package that adds tools and/or skills | `plugins/<name>/index.ts`, listed in `plugins/index.ts` |

### How a request uses skills
1. The name and description of every skill go into Gemini's system instruction.
2. When the request matches a skill, Gemini calls `activate_skill`, receives the full `SKILL.md` instructions, and then calls a tool following them.
3. If the prompt contains one of a skill's trigger keywords, the skill is active from the start. This overrides the built-in keyword routing (for example, "music for my reels" goes through the `vertical-short-video` skill instead of straight to `create_music`).
4. A `mode` in the request always wins, and trigger keywords are ignored.
5. If Gemini fails or picks nothing, the old keyword routing is used.

The response includes `skillsUsed` and `pipelineDetails.selectedBy` (`heuristic`, `gemini`, or `default`).

The sound-effects tool searches Openverse using the active skill's guidance. Use `action: "search"` to preview matches or `action: "insert"` to place the selected effect on the editor timeline. An insertion with no timestamp uses the playhead.

### Editable camera motion and audio

Select a clip in Simple Cut and ask in Studio chat. The background edit route
receives the clip selection and timing with the request. Each tool creates one
undoable batch of native keyframes. The original media stays unchanged.

| Plugin | Skill | Example request |
| --- | --- | --- |
| `clip-motion` | `slow-zoom` | Slowly zoom in by 12% over the whole photo. |
| `clip-motion` | `punch-in` | Punch in at 2 seconds for 0.8 seconds. |
| `audio-mix` | `audio-fades` | Fade the music in and out over one second at each end. |
| `audio-mix` | `audio-ducking` | Duck the music by 12 dB from 2 to 5 seconds. |

Use a separate music track to lower music under speech. The tool needs a timed
interval and cannot separate a mixed recording. Select the intended clip when
multiple clips overlap. On timelines with more than 64 clips, the server receives
only selected clips and clips at the playhead.

Register trusted tools in `plugins/index.ts`. The Cloudflare package scripts
refresh `bundled-assets.ts` from `skills/*/SKILL.md` and
`plugins/*/skills/*/SKILL.md`. Run `bun run cf:sync-assets` before committing
skill changes. New native edits also need a validated handler in Simple Cut.

### Editable Studio layers

In Studio chat, try **At 8 seconds, add an editable PARIS title, a Paris route animation, and a soft click as separate layers.** The HTML Motion plugin returns native text, graphics, and Openverse cues alongside animation recipes. The **Layers** control also lets you add an installed HTML animation directly or save editing instructions as a project skill. Attach a video in chat when the skill needs a reference.

Studio stores queued animation IDs with the project. The backend stores their render state and transparent frame sheets under `uploads/studio-layers`. Keep that directory on a persistent volume when deploying Hono. Preview and export use the same frame sheet. Select an animation in the timeline to change its color or speed, or retry that layer from its properties.

Register a trusted HTML template with `registerHtmlMotionTemplate` in `plugins/html-motion/renderer.ts`. Supply an ID, a display name, the named parts the template can draw, and a local HTML file. Declare any extra select, number, or text controls that Studio should expose. At each frame the worker calls `window.renderFrame({ time, duration, color, speed, part, parameters })` in a transparent 512 × 288 viewport. Bundle assets into the template. The worker captures twelve frames per second and serves the completed image through the project's layer endpoint. `E2B_HTML_TEMPLATE` overrides the worker image.

### Add a skill
Skills use the [Agent Skills format](https://agentskills.io/specification). Create `skills/<skill-name>/SKILL.md`; the folder name must equal `name`:

```markdown
---
name: podcast-highlights
description: What the skill does and when to use it. Gemini picks skills based on this text.
allowed-tools: caption create_music
metadata:
  triggers: podcast, episode clip
---

# Instructions for Gemini
Which tool to call and which arguments to pick...
```

- `allowed-tools` (optional, space-separated): while the skill is active, Gemini can only call these tools.
- `metadata.triggers` (optional, comma-separated): whole-word keywords that activate the skill up front.
- Only the `SKILL.md` body is sent to Gemini. Files in `scripts/` or `references/` are never read or run, so put executable logic in a plugin tool.
- A skill in `skills/` replaces a plugin skill that has the same name.

Restart the server to load new or changed skills.

### Add a plugin
Create `plugins/<plugin-name>/index.ts` and add it to `INSTALLED_PLUGINS` in `plugins/index.ts`:

```ts
import { join } from "node:path";
import { definePlugin } from "../../agent-plugins";
import type { AgentTool } from "../../gemini-agent-workflow";

const myTool: AgentTool = {
  name: "my_tool",
  description: "What it does and when Gemini should call it.",
  parameters: { type: "OBJECT", properties: { prompt: { type: "string", description: "User request" } }, required: ["prompt"] },
  execute: async (args, context) => ({ success: true, message: `Handled: ${args.prompt}` }),
};

export default definePlugin({
  name: "my-plugin",
  version: "1.0.0",
  description: "Short description.",
  tools: [myTool],                          // optional
  skillsDir: join(import.meta.dir, "skills"), // optional
});
```

A plugin tool can't reuse the name of a tool that already exists. `plugins/social-video/` is a working example that ships one skill.

### Video effects plugin (`plugins/video-effects/`)
The 42 face-tracking effects from [claude-video-effects](https://github.com/Vibha-Ramprakash/claude-video-effects) (MIT): orbit, spotlight, glass-widgets, led-sign, comment-box, slow-push and more. It adds:
- the `video_effects` tool, which runs `engine/scripts/fx.py` and saves `effects_<id>.mp4` with the original audio;
- the `video-effects` skill, which tells Gemini how to fill in the plan. It activates on `/effects`, "video effect(s)" or a hyphenated effect name, and while active Gemini can only call `video_effects`.

**Setup:** configure `E2B_API_KEY` in the backend. Effect rendering uses the higher-memory `desktop` E2B template when the general template is `base`. Set `E2B_EFFECTS_TEMPLATE` to select a template explicitly. The worker installs missing dependencies inside E2B. Word-timed effects fetch the speech model on a cache miss.

**Through the agent:**
```bash
curl -X POST -H "Authorization: Bearer $WORKOS_ACCESS_TOKEN" http://localhost:3001/api/workflow/agent \
  -H "Content-Type: application/json" \
  -d '{"prompt": "/effects spotlight when I say \"delete Instagram\" with the word FOCUS behind me", "videoFilename": "video_med_xxx.mp4"}'
```

**Directly, without Gemini:**
```bash
curl -X POST -H "Authorization: Bearer $WORKOS_ACCESS_TOKEN" http://localhost:3001/api/effects \
  -H "Content-Type: application/json" \
  -d '{"videoFilename": "video_med_xxx.mp4", "effects": [
        {"fx": "backdrop-word", "start": 0.2, "end": 2.7, "text": "INSTAGRAM"},
        {"fx": "lean-in", "atWord": "delete Instagram", "duration": 2, "options": ["zoom=1.3"]}
      ]}'
```
Multipart works too (`video` file + `effects` as a JSON string). Each effect takes `fx`, timing (`start`/`end` in seconds, or `atWord` + `duration`, or nothing for the whole clip), `text`, and other options as `"key=value"` strings or as top-level keys. Plan files in the original `{"effects": [...]}` format are accepted as `plan`. Errors return 400 (bad plan or missing video) or 500 (setup or render failed).

**Good to know:**
- Rendering runs on the sandbox CPU and blocks the request. Long clips and `quality: "4k"` can take longer. `E2B_TIMEOUT_MS` controls the sandbox lifetime.
- `atWord` transcribes the video with faster-whisper. The first use installs it and downloads a speech model; timings are cached in `<video>.words.json`.
- The `images` option (a folder of your own reels) is ignored for safety, so reel effects use frames from the video itself.
- Some defaults show the original author's name and handle ("Vibha", `@vibha.in.progress`), and some effects mention Claude. Pass `name`/`handle`/`text` to replace them.
- Engine source and licences: `plugins/video-effects/engine/NOTICE.md`.

---

## 📁 Storage Structure

Uploaded files and metadata are stored safely inside the `uploads/` directory:
```
uploads/
├── video/          # Stores emitted video files
├── audio/          # Stores emitted audio files
└── metadata.json   # Index of all upload records and metadata
```
Filenames are sanitized with unique IDs to prevent path traversal and collision.
