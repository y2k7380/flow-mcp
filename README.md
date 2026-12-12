# flow-mcp

Drive **Google Flow** (flow.google.com) from Claude, Codex or any other MCP app,
using Flow's own credits (free with any Google account: 50 a day), not the pay-per-use video API.

It is a small program that runs on your own machine. It opens its own Chrome window, signs in
as you, and clicks Flow's real buttons. There is no browser extension, no hosted service and no
account to create.

```
Claude / Codex ──stdio──> flow-mcp ──Chrome DevTools Protocol──> Chrome (its own profile) ──> Flow
```

**MCP** = Model Context Protocol, the standard that lets Claude use outside tools.
New here? [GETTING-STARTED.md](GETTING-STARTED.md) takes you from nothing to your first video, step by step, and
[OVERVIEW.md](OVERVIEW.md) explains what it does in plain English, with no code names.

---

## What you need

| | |
|---|---|
| **macOS or Windows 10/11** | Developed and tested on macOS. Windows is supported (Chrome and the Recycle Bin have Windows versions), but it hasn't been run on a real PC yet, so please report anything that breaks |
| **Node.js 22 or newer** | `node --version` |
| **Google Chrome** | Any recent version |
| **A Google account** | Free. Flow gives every account 50 credits a day; a paid Google AI plan (Plus / Pro / Ultra) adds monthly credits and unlocks Extend and 1080p downloads (free up to 10 s, then 1 credit/s). Developed on a Pro plan |
| **FFmpeg** *(optional)* | Mac: `brew install ffmpeg` · Windows: `winget install Gyan.FFmpeg`. Needed only to join clips, mix music or record narration |
| **A Google AI Studio key** *(optional, free)* | Only for the Google narration voices. See below |
| **whisper.cpp** *(optional, free)* | Only for captions: it hears the words, on your computer. Mac: `brew install whisper-cpp` · Windows: `whisper-cli.exe` from [the whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases), on your PATH. The speech model it needs downloads by itself the first time you caption a video: 148 MB for English, 574 MB for any other language |

A display must stay awake: the Chrome window is really being driven, so the machine cannot be
headless or asleep mid-run.

---

## Install

```bash
git clone https://github.com/GTAI-1/flow-mcp.git
cd flow-mcp
npm install
npm run build
```

> **Mac: do not put this folder in `~/Desktop`, `~/Documents` or `~/Downloads`.** macOS protects those
> folders, and apps that launch the server from there can be refused permission to read its own
> files (`EPERM: operation not permitted`). `~/flow-mcp` or anywhere in your home folder is fine.
>
> **Windows: keep it out of folders OneDrive syncs** (often Desktop and Documents), where files can be held
> online-only. `C:\Users\<you>\flow-mcp` is fine.

Then sign in, once:

```bash
npm run login
```

That opens the dedicated Chrome window. Sign into Google by hand, open (or create) a Flow project,
and leave the window open. The program never types your password; it only uses the session you
created. That Chrome profile lives in `~/.flow-mcp/chrome-profile` and is separate from your
everyday browser.

---

## Connect it to Claude, Codex or Antigravity

**Claude Code**

```bash
claude mcp add --scope user flow -- node /absolute/path/to/flow-mcp/dist/index.js
```

`--scope user` makes it available in every folder; the default (`local`) only works in the folder you ran it from.

**Claude Desktop**: add to `claude_desktop_config.json` (Mac: `~/Library/Application Support/Claude/`, Windows:
`%APPDATA%\Claude\`). On Windows, write the path with doubled backslashes, like
`"C:\\Users\\you\\flow-mcp\\dist\\index.js"`:

```json
{ "mcpServers": { "flow": { "command": "node", "args": ["/absolute/path/to/flow-mcp/dist/index.js"] } } }
```

**Codex**: add to `~/.codex/config.toml` (on Windows, `%USERPROFILE%\.codex\config.toml`):

```toml
[mcp_servers.flow]
command = "node"
args = ["/absolute/path/to/flow-mcp/dist/index.js"]
```

Or run `codex mcp add flow -- node /absolute/path/to/flow-mcp/dist/index.js`. No timeout setting is needed:
Codex, like most MCP apps, gives up on a tool call after 60 seconds, so any call that runs longer than about
45 seconds (creating a character, a 1080p download) answers with a task id instead and keeps working, and
`flow_wait` collects the result.

**Antigravity** (Google's coding app): add a `flow` entry to `mcp_config.json`. On a Mac it lives in
`~/.gemini/antigravity/`; you can also open it from the agent panel's **…** menu → **Manage MCP Servers** →
**View raw config**. Keep any servers already listed and add this one beside them:

```json
{ "mcpServers": { "flow": { "command": "node", "args": ["/absolute/path/to/flow-mcp/dist/index.js"] } } }
```

**Other MCP apps** (Cursor, VS Code and others) take the same command and arguments in their own MCP
settings. ChatGPT in the browser or the ChatGPT app can't use it: its connectors only reach servers on
the internet, and this tool has to run on your own computer to drive your Chrome window.

Developed and tested with Claude. Codex and Antigravity speak the same protocol, so they should work the
same way, but neither has been tried yet, so please report how it goes. Running two of them at once is safe:
the first one started drives Flow, and the others pass their requests to it.

Restart the app, then ask it: *"check my Flow session"*. You should get your plan and credit balance
back. Everything after that is plain English; you never type tool names.

### Agent skill (recommended)

This repo includes a built-in filmmaker skill at [.agents/skills/flow-feature-filmmaker/SKILL.md](.agents/skills/flow-feature-filmmaker/SKILL.md) (with [tool-cheatsheet.md](.agents/skills/flow-feature-filmmaker/references/tool-cheatsheet.md) and [prompt-architecture.md](.agents/skills/flow-feature-filmmaker/references/prompt-architecture.md)) that teaches MCP agents the 0-credit pre-production workflow, character/voice locks, Omni 1.2 Flash Extend cost optimization, multi-day queue resumption, and hierarchical chaptered mastering. Antigravity discovers `.agents/skills/` inside the workspace automatically.

---

## Your first film

Nothing below costs a credit until step 4, and the assistant asks before spending.

1. **Check the session.** *"Check my Flow session."* This confirms sign-in, plan and credits.
2. **Make a character.** *"Create a character called Pip, a small lamplighter in a flat cartoon style."*
   Flow draws the portrait. Free.
3. **Draw the key frames.** *"Draw three stills with Pip: a dark rooftop, him lighting a lamp, the
   whole hillside glowing. Match each one to the last."* Free: stills cost nothing, so get the look
   right here before spending.
4. **Shoot it.** *"Turn those into three 10-second shots, each starting where the last one ended,
   360p, no more than 10 credits each."* This spends credits: 30 in all, inside the 50 free ones a day
   (Omni 1.2 Flash is 1 credit/s at 360p and 3 at 720p up to 10 s, and double per second past 10 s up to 15 s).
   The price is read from Flow's own quote first and the scene is skipped if it is over your cap.
5. **Narrate it.** *"Record this line with a warm documentary voice."* Free, any length.
6. **Cut it.** *"Join the three shots under the narration, don't freeze the last frame."*
   The finished file lands in `~/flow-mcp-out/<project>/`.

### Automatic mode (one-prompt movie)

Want zero back-and-forth? Ask your assistant:
> *"Run `flow_auto_film` titled 'Neon Horizon' about a courier unlocking an orbital memory vault, mode `free_animatic`."*

`flow_auto_film` runs end-to-end automatically (`plan` → `cast` → `locations` → `poster` → `keyframes` → `free_animatic` or budgeted `draft_video` / `final_video` → character-locked Kokoro voiceover → hierarchical chaptered MP4 assembly → optional Whisper captions). Poll progress anytime with `flow_auto_status`.
If a Google AI Studio key is saved in `~/.flow-mcp/gemini-key` (or `GEMINI_API_KEY`), Gemini writes the custom 3-act screenplay; without a key, it automatically uses a built-in 3-act blueprint at zero cost.

### Character consistency & Shot Explorer

- **Visual & vocal locks (`flow_character_profile`)**: Save `never_change` identity anchors, Flow stock voice (15 Flow character voices such as `Erinome`, `Aoede`, `Charon`, `Fenrir`, `Iapetus` — Gemini-only voice names like `Kore` are mapped automatically), `voice_description` timbre lock, and Kokoro ADR voice/speed. Anchors and dialogue locks are automatically injected into shot prompts and `flow_narrate({ character })`.
- **Turnaround sheets (`flow_character_sheet`)** & **Consistency audit (`flow_character_audit`)**: Generate 0-credit 4-angle turnaround reference sheets and audit cast/feature shots for voice collisions or missing anchors.
- **Nano Banana 3 Shot Explorer (`flow_shot_explorer`)**: Turn one reference image or `asset:<name>` into consistent multi-angle stills across 14 camera angles and 5 packs (`0 credits`).

---

## Tools

| Tool | Purpose |
|---|---|
| `flow_status` | Session state (signed in, project open, plan, credits left), queue, pacing, prompt playbook |
| `flow_new_project` | Create a new Google Flow project and/or local folder + starter `feature.json` bible (`project`, `init_feature`, `local_only`) — free |
| `flow_projects` | List local projects under `~/flow-mcp-out/` (folder, linked Flow URL, feature bible status, media files) |
| `flow_generate` | Queue scenes: prompt, image or video, model, aspect, duration, resolution, variants, first/last frame, reference images, `max_credits` cap |
| `flow_wait` | Wait for jobs, or for the task id of a slow call; returns file paths and results. Answers within about 40 s, so call again until `finished` is true |
| `flow_cancel` | Cancel a job that has not started |
| `flow_retry` | Re-queue failed jobs with the same settings and file names (a failed tile is first retried inside Flow with its own free Retry button: `retries`, default 1) |
| `flow_assets` | List images and videos already in the Flow project (usable as `asset:<title>`) |
| `flow_download` | Download existing project media without regenerating. Originals and 2K image upscales are free; 1080p video upscales require a paid plan (free up to 10 s, then 1 credit/s). A scene comes down as one stitched film. `collection` brings a whole Flow collection down as one ZIP of originals |
| `flow_trash` | Move an image, video or scene in the Flow project to Flow's Trash, where it can be restored. Exact title only; refuses if two items share it; never deletes permanently |
| `flow_agent_images` | Fast image batch: hands up to 50 scenes to Flow's own Agent mode, rendered in parallel (20 images in ~204 s), 0 credits. The finished images are gathered into a Flow collection and come down as ONE ZIP of originals, checked against the batch and downloaded again if one is missing; if that step fails, the batch stops and says where the images are, and never downloads them one by one. If Agent mode cannot be used at all, the batch stops with the reason. Each image is matched back to its scene by its stored prompt, so file numbers are right in any finish order. Scenes the agent drops are re-asked of it (up to 2 rounds), then re-run one by one. `references` attaches characters, places and objects once in the agent's composer (like its + button), and `scene_references` says which scenes use which, so a whole story stays on-model; scenes made one by one keep their references |
| `flow_shot_explorer` | Nano Banana 3 Shot Explorer (0 credits): turn one reference image or `asset:<name>` into consistent multi-angle cinema shots across 14 camera angles (establishing, full body, medium, close-up, ECU, OTS, 3/4, profile, rear, bird's-eye, worm's-eye, Dutch, macro) and 5 curated packs with pose lock or natural pose variation |
| `flow_edit` | Video-to-video edit of a clip already in the project (relight, weather, remove objects). Flow shows no quote first; about 20 credits for a 4 s clip |
| `flow_extend` | Make a clip in the project longer with Flow's own Extend: 3 to 10 s at a time, continuing seamlessly from its end into the same clip, so call it again for a longer single shot. The price is read first (1 credit a second at 360p, 3 at 720p) and `max_credits` applies. Google needs a paid AI plan for this one |
| `flow_continue` | Start a clip from the last frame of an existing one **with a character or your avatar still attached**. The composer allows a start frame or attached characters, never both, so this drives Flow's agent mode, which does both. No quote beforehand |
| `flow_character` | Create a reusable character from a description (Flow draws the portrait) or an image, with a personality and a stock voice; use it as `asset:<name>` |
| `flow_character_edit` | Restyle an existing character in place (free) and save the new portrait; name, personality and voice are kept, so every scene referencing it updates. Pass `look` with the updated description; with only a name it re-saves the current portrait |
| `flow_character_profile` | Save, list, or delete a character's visual & vocal consistency profile (`look`, `never_change` anchors, `voice`, `voice_description` timbre lock for video shots, `voice_style`, `kokoro_voice`, `voice_speed`, `wardrobes`, `sheet_paths`) — offline, 0 credits |
| `flow_character_sheet` | Generate a 0-credit 4-angle character turnaround sheet (full body, 3/4 hero, profile, rear) with pose lock |
| `flow_character_audit` | Audit characters and feature shots for duplicate voices, missing dialogue voice locks, missing text looks on frame shots, or missing turnaround sheets |
| `flow_characters` | List the project's characters |
| `flow_techniques` | 39 film-technique prompt presets (camera moves, product shots, transitions, image commands); pass an id as a scene's `technique` |
| `flow_narrate` | Free narration audio, any length: `kokoro` (the default, a voice that runs on your computer, 28 voices and a `speed`), or `gemini` (Google AI Studio text-to-speech, with the same voices Flow has, plus a `style` note; falls back to Kokoro when the daily limit is used up) |
| `flow_voices` | Narrator voices available, whether Kokoro's model is downloaded yet, and whether a Google key is set up |
| `flow_captions` | Burn spoken-word captions into any video, landscape or vertical, in one of five styles, at any height and size, in normal, capital or lowercase letters, in about 100 languages; returns the transcript so a misheard word can be fixed and the call repeated (local whisper.cpp, Chrome and FFmpeg, no credits) |
| `flow_transcribe` | Hear the words in any video or audio on your computer, with each word's start and end time (local whisper.cpp, free) |
| `flow_presenter` | Build an explainer from a single talking-presenter clip, cutting between full frame and a corner circle over B-roll footage with continuous audio (local FFmpeg, no credits) |
| `flow_assemble` | Join clips into one MP4 (a project's clips, or any you list, in order) with optional music and voiceover, and separate volume for the clips' own sound, plus optional MP4 chapter markers. Automatically chunks large clip counts so long films assemble reliably (local FFmpeg, no credits) |
| `flow_feature_plan` | Create or incrementally update a feature-length production bible (`feature.json`) with global visual style, 14-shape Nano Banana 3 `keyframe_aspect_ratio`, 2:3 `poster_prompt`, characters/wardrobes, locations, and acts → scenes → shots (incl. `end_keyframe_prompt`, native Omni 1.2 `extensions`, and `continuation_mode`), returning runtime, 360p/720p estimates, and Extend savings |
| `flow_feature_status` | Show feature-film progress across poster, locations, start/end keyframes, 360p/720p/1080p shots, assembled scenes/acts, master cut, optimization warnings, and queue state (or list all feature projects) |
| `flow_feature_shoot` | Drive Google Flow's latest features across a feature film: `cast` (0 cr native Flow characters), `locations` (0 cr), `poster` (0 cr 2:3), `keyframes` (0 cr start/end via Flow Agent + Collection ZIP or exact), `draft` (360p), `final` (720p + auto free 1080p ≤10 s + native Extend hops), `restyle` (video-to-video edit), and `upscale` (free ≤10 s 1080p) |
| `flow_feature_assemble` | Hierarchically assemble a feature film: `scene` → `act` → `master` with dip-to-black transitions, optional act intertitles, title/end cards, loudness mastering, and embedded Act + Scene MP4 chapters |
| `flow_auto_film` | Fully automatic end-to-end movie maker from title + one-line idea (`free_animatic` 0 cr, `draft_video` 360p, or `final_video` 720p/1080p; uses Gemini screenplay if key saved, else built-in 3-act blueprint) |
| `flow_auto_status` | Poll progress or stop a running `flow_auto_film` production |
| `flow_queue_control` | Pause, resume, clear finished jobs, or set a session `credit_limit` on the persistent generation queue (`~/.flow-mcp/queue.json`) |

### Feature-length films (30–120+ minutes)

Long films are produced in stages using a persistent production bible (`~/flow-mcp-out/<project>/feature.json`) and a crash-safe queue (`~/.flow-mcp/queue.json`), maximizing Flow's December 2026 features:

1. **Plan & optimize (`flow_feature_plan`)**: Define `visual_style`, `keyframe_aspect_ratio` (any of 14 Nano Banana 3 shapes), `poster_prompt`, cast (with `personality`, `voice`, `wardrobes`), `locations`, and `acts` → `scenes` → `shots` (including `end_keyframe_prompt` for start→end transitions and native Omni 1.2 `extensions` for 20–60 s+ continuous takes without the >10 s 2× rate surcharge).
2. **Pre-visualize for free (`flow_feature_shoot`)**: Run `phase: "cast"`, `phase: "locations"`, `phase: "poster"` (`2:3`), and `phase: "keyframes"` (`engine: "auto"` uses parallel Flow Agent + Collection ZIP + character/location `+` refs, and exact mode for start→end pairs) — all at **0 credits**.
3. **Shoot in budgeted batches + free 1080p**: Shoot `phase: "draft"` (360p) first with `budget_credits` and `flow_queue_control` (`set_budget`), use `phase: "restyle"` for lighting/weather tweaks without regenerating, then upgrade approved scenes to `phase: "final"` (which automatically fetches **free 1080p Full HD** on ≤10 s non-extended clips on paid plans) or run `phase: "upscale"` on existing ≤10 s clips.
4. **Long-form narration & mastering (`flow_narrate`, `flow_feature_assemble`)**: Scripts over 2,000 characters are automatically chunked and stitched seamlessly. `flow_feature_assemble` cuts shots into scenes (`scenes/*.mp4`, auto-raising `watermark_margin` on extended shots), stitches scenes into acts (`acts/*.mp4`), and masters the full feature with title/end cards, act intertitles, dip-to-black transitions, and Act + Scene MP4 chapters.

**Current Flow models (Dec 2026):**
- **Video:** `Omni 1.2 Flash` (default, 3–15 s; 360p 1 credit/s ≤10 s then 2 credits/s; 720p 3 credits/s ≤10 s then 6 credits/s) and `Veo 3.1 - Lite` (fixed 8 s, 10 credits). (`Omni 1.1 Flash`, `Veo 3.1 Fast`, and `Veo 3.1 Quality` were retired on Dec 5, 2026.)
- **Images:** `Nano Banana 3` (default, 0 credits, 2K, all 14 shapes), `Nano Banana 2.1` (all 14 shapes), and `Nano Banana 2 Lite` (5 classic shapes). (`Nano Banana Pro` leaves Flow on Dec 22, 2026.)

**Continuity between shots:** `chain_previous` (this clip starts on the last frame of the previous
one), `first_frame` + `last_frame` (animate between two stills you chose), `reference_images` (keep a
character or product consistent). Flow's *composer* takes either frames or references, never both, so
when you need a start frame **and** a character locked together, use `flow_continue`, which goes through
Flow's agent mode and does both.

Output lands in `~/flow-mcp-out/<project>/scene-NN.ext`.

### Narration voices

`flow_narrate` uses **Kokoro** by default: a free voice that runs on your own computer, with no key, no daily
limit and no length cap. Pick any of its 28 English voices (American and British) and a speed. The first take
downloads its model once (326 MB, about a minute); after that a take records in a couple of seconds.

#### Google's voices (optional)

For Google's voices (the same ones Flow offers) or Gemini AI screenwriting in `flow_auto_film`, get a free key from
[Google AI Studio](https://aistudio.google.com/apikey) and save it to `~/.flow-mcp/gemini-key` (`chmod 600`), or set
`GEMINI_API_KEY`. Either way, never paste the key into a chat; it would end up in the conversation history.

---

## Behaviour and settings

- One generation at a time, with a random 25–70 second pause between them. The page carries an
  invisible reCAPTCHA; this drives the real interface at human pace and does nothing to evade it.
- Before each generation the server reads Flow's own credit quote and skips the scene if it exceeds
  `max_credits` (default 25).
- Any Google account language works. The server finds Flow's buttons by their English names, so its
  Chrome window always shows Flow in English (it adds `?hl=en` to the address). Your account's own
  language setting is never changed, and prompts can be written in any language.
- Environment variables: `GEMINI_API_KEY`, `FLOW_MCP_PORT` (8787), `FLOW_MCP_OUTPUT`,
  `FLOW_MCP_HOME`, `FLOW_MCP_CDP_PORT` (9333), `FLOW_MCP_CHROME`, `FLOW_MCP_PAUSE_MIN_S`,
  `FLOW_MCP_PAUSE_MAX_S`.

## If something goes wrong

| Symptom | Cause |
|---|---|
| Mac: the server will not start, `EPERM: operation not permitted` | The folder is in a macOS-protected location. Move it out of `~/Desktop`, `~/Documents` or `~/Downloads` and update the path in your Claude config |
| *"Not signed in"* or *"no project open"* | Run `npm run login`, sign in, open a Flow project, leave the window open |
| A clip generated but no file arrived | The media is still in Flow. `flow_download` pulls it back for nothing. Never re-generate and pay twice |
| Everything times out | The Chrome window was closed, or the machine slept. Reopen it with `npm run login` |

---

## Scripts & verification

```bash
npm run build           # Compile TypeScript to dist/
npm run login           # Launch the dedicated Flow Chrome window for manual Google sign-in
npm test                # Run all 12 unit & integration feature-film test suites (offline)
npm run test:pipeline   # Spawn dist/index.js over MCP stdio + real Kokoro TTS + FFmpeg + Whisper captions
npm run test:live       # 0-credit live Flow session diagnostic against running Chrome CDP (port 9333)
npm run demo            # Generate an offline animatic + Flow-ready feature prototype in ~/flow-mcp-out/
```

---

## Updating

Tell your assistant: *"Update Flow MCP: in my flow-mcp folder, run git pull, then npm install, then npm run
build."* Then fully quit and reopen your assistant app so it loads the new version.

---

## Licence and risk

This automates Flow's web interface. It can break whenever Google changes that interface, and
automated use may be against Google's terms of service. Use it on your own account, at your own
risk.
