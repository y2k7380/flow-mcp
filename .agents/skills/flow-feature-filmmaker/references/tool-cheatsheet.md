# Flow MCP Reference Cheatsheet

## 1. All 35 MCP Tools by Stage

| Stage | Tools | Key Parameters |
|---|---|---|
| **Session & Projects** | `flow_status`, `flow_new_project`, `flow_projects` | `detailed`, `project`, `init_feature`, `local_only` |
| **Queue & Recovery** | `flow_wait`, `flow_cancel`, `flow_retry`, `flow_queue_control` | `job_ids`, `action`: `status`/`pause`/`resume`/`clear_finished`/`set_budget`, `credit_limit` |
| **Feature Bible & Autopilot** | `flow_feature_plan`, `flow_feature_status`, `flow_auto_film`, `flow_auto_status` | `acts`/`scenes`/`shots`, `mode`: `free_animatic`/`draft_video`/`final_video`, `format` |
| **Batch Shooting** | `flow_feature_shoot`, `flow_generate`, `flow_agent_images` | `phase`: `cast`/`locations`/`poster`/`keyframes`/`draft`/`final`/`restyle`/`upscale`, `budget_credits`, `max_credits_per_shot` |
| **Continuity & Coverage** | `flow_shot_explorer`, `flow_character_profile`, `flow_character_sheet`, `flow_character_audit`, `flow_techniques` | `angles`/`pack`, `pose`: `lock`/`natural`, `never_change`, `voice_description`, `wardrobes` |
| **Flow Cast & Editing** | `flow_character`, `flow_characters`, `flow_character_edit`, `flow_continue`, `flow_extend`, `flow_edit` | `describe`/`image`, `continue_mode`: `exact`/`likeness`, `seconds` (3–10) |
| **Library** | `flow_assets`, `flow_download`, `flow_trash` | `collection`, `quality`: `original`/`upscaled`, exact asset `name` |
| **Audio, Cut & Captions** | `flow_voices`, `flow_narrate`, `flow_assemble`, `flow_feature_assemble`, `flow_presenter`, `flow_transcribe`, `flow_captions` | `character`, `engine`: `kokoro`/`gemini`, `scope`: `scene`/`act`/`master`, `duck_music`, `loudness`, `style` |

## 2. Flow's 15 Stock Character Voices

Google Flow's character voice picker accepts **only these 15 names** (Gemini-only names passed to `flow_character` / `phase='cast'` are auto-mapped via `resolveFlowVoice`, e.g., `Kore` -> `Erinome`):

| Voice | Flow Profile | Suggested Kokoro Pairing (`kokoro_voice`) |
|---|---|---|
| `Achernar` | Female, soft, high pitch | `af_sky` / `bf_emma` |
| `Aoede` | Female, breezy, mid pitch | `af_bella` |
| `Autonoe` | Female, bright, mid pitch | `af_nova` |
| `Callirrhoe` | Female, easy-going, mid pitch | `af_sarah` |
| `Despina` | Female, smooth, mid pitch | `af_river` |
| `Erinome` | Female, clear, mid pitch | `af_nicole` / `af_heart` |
| `Gacrux` | Female, mature, mid pitch | `bf_alice` / `af_kore` |
| `Achird` | Male, friendly, mid pitch | `am_adam` / `am_liam` |
| `Algenib` | Male, gravelly, low pitch | `am_fenrir` / `am_onyx` |
| `Algieba` | Male, easy-going, mid-low pitch | `bm_george` |
| `Alnilam` | Male, firm, mid-low pitch | `am_echo` |
| `Charon` | Male, informative, lower pitch | `am_michael` |
| `Enceladus` | Male, breathy, lower pitch | `bm_lewis` |
| `Fenrir` | Male, excitable, younger pitch | `am_puck` |
| `Iapetus` | Male, clear, mid-low pitch | `bm_daniel` |

Assign a **unique** Flow `voice` and **unique** `kokoro_voice` per character; `flow_character_audit` flags collisions.

## 3. Current Flow Models & Credit Math (Dec 2026)

| Category | Model | Cost / Rules |
|---|---|---|
| **Images** | `Nano Banana 3` (default, 2K) | **0 credits** across all 14 shapes (`x1`–`x4`) |
| **Images (alt)** | `Nano Banana 2.1`, `Nano Banana 2 Lite` | **0 credits** (Pro leaves Dec 22, 2026) |
| **Video (default)** | `Omni 1.2 Flash` (3–15 s) | `360p`: **1 cr/s** ≤ 10 s, **2 cr/s** > 10 s; `720p`: **3 cr/s** ≤ 10 s, **6 cr/s** > 10 s |
| **Video (Extend)** | `Omni 1.2 Flash Extend` (3–10 s hop) | `360p`: **1 cr/s**, `720p`: **3 cr/s** (linear rate, avoids > 10 s surcharge) |
| **Video (alt)** | `Veo 3.1 - Lite` (fixed 8 s) | **10 credits** flat |
| **1080p Video** | Paid plans (Plus/Pro/Ultra) | **Free** for ≤ 10 s non-extended clips; > 10 s costs **1 cr/s** |

**Rule of thumb**: A 15 s single base clip at `720p` = 60 credits. A 10 s base + 5 s Extend at `720p` = 30 + 15 = **45 credits** (saves 15 credits/shot).
- Daily allowances: Free **50/day** (non-rollover), Plus **+200/mo**, Pro **+1,000/mo**, Ultra **+10,000–25,000/mo**.

## 4. Nano Banana 3 Shapes & Shot Explorer

- **14 Image Shapes**: `21:9`, `16:9`, `4:3`, `3:2`, `5:4`, `4:1`, `8:1`, `9:16`, `3:4`, `2:3`, `4:5`, `1:4`, `1:8`, `1:1`. (Video supports `16:9` and `9:16`.)
- **Shot Explorer Packs (`flow_shot_explorer`, 0 cr)**:
  - `turnaround`: `full-body`, `three-quarter`, `side-profile`, `rear-follow` (`exact` mode recommended with `pose: "lock"`).
  - `dialogue`: `establishing`, `medium`, `over-shoulder-l`, `over-shoulder-r`, `close-up`, `extreme-closeup`.
  - `action`: `establishing`, `low-angle-hero`, `dutch-tilt`, `bird-eye`, `rear-follow`, `closeup`.
  - `coverage`: 6 core film coverage angles.
  - `full-12`: 12 angles (`engine: "agent"` + Collection ZIP).

## 5. Crash & Multi-Day Recovery

- Queue state persists in `~/.flow-mcp/queue.json` (up to 2000 jobs). On restart, previously `running` jobs fail cleanly with a safety notice; queued jobs pause automatically so credits cannot vanish unmonitored.
- Recover lost downloads via `flow_assets` + `flow_download` (`0 cr`) before marking a shot for retry.
- Use `flow_feature_assemble` bottom-up: if one shot is restyled or replaced, only its scene (`sc.stale`) and act (`act.stale`) need re-assembly (`stream_copy` stays fast when clips match codec/resolution).
