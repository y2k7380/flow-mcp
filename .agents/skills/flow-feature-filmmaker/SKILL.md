---
name: flow-feature-filmmaker
description: >-
  End-to-end production runbook for AI agents directing, resuming, auditing, or
  automating short and feature-length films (30-120+ minutes) via the flow-mcp
  MCP server and Google Flow. Use when creating projects, locking characters
  and voices, generating 0-credit stills or Shot Explorer turnarounds, shooting
  budgeted multi-day Omni 1.2 Flash + Extend batches, running flow_auto_film, or
  hierarchically assembling chaptered MP4 masters.
---

# Flow Feature Filmmaker

Operating manual for MCP agents driving Google Flow (`flow-mcp`). Follow these gates in order so long films stay visually/vocally consistent, credit-safe, and crash-resumable across sessions.

- Reference tables & credit math: [tool-cheatsheet.md](./references/tool-cheatsheet.md)
- Prompt rules & continuity patterns: [prompt-architecture.md](./references/prompt-architecture.md)

## Mode Selection

- **Zero-effort automatic movie**: Call `flow_auto_film` (`mode: "free_animatic"` for 0 credits, or `"draft_video"` / `"final_video"` with explicit user confirmation + `acknowledge_cost: true`) and monitor with `flow_auto_status`. Stop here unless finer director control is requested.
- **Directed short or feature film (30–120+ min)**: Follow Phases 0–4 below.

## Phase 0: Session & Multi-Day Resume Gate

Never queue Flow jobs blind. On every new session or resume:

1. Call `flow_status({ detailed: true })`. If it returns a `hint` (not signed in, no project open, or CDP offline), stop and relay the exact action (`npm run login`) to the user.
2. Check existing projects with `flow_projects()`. If resuming an existing feature, call `flow_feature_status({ project })` and inspect `manifest.flow_project_url`, `counts`, `failed_shots`, and `warnings`.
3. **Project match check**: Ensure Chrome is open on the feature's `flow_project_url` (or create & link one with `flow_new_project({ title, project, init_feature: true })`). `LocalCore` blocks mismatched live jobs, so align the tab first.
4. Check `flow_queue_control({ action: "status" })`. If paused after a restart with restored jobs, inspect with `flow_assets` / `flow_feature_status` before calling `resume` so nothing is duplicated.
5. Wait pattern: MCP calls return within ~45 s (`still_working: true`, `task_id`). Poll `flow_wait({ job_ids: [...], timeout_seconds: 35 })` until `finished: true`; never repeat the originating call.

## Phase 1: Incremental Feature Bible (`flow_feature_plan`)

1. Plan structure as `acts -> scenes -> shots` with global `visual_style`, `aspect_ratio` (`16:9` or `9:16`), and `keyframe_aspect_ratio`.
   - Set `keyframe_aspect_ratio` equal to `aspect_ratio` (`16:9` or `9:16`) whenever keyframes will drive video `first_frame` / `end_keyframe_path`; reserve `21:9` or other shapes for standalone stills/turnarounds unless cropping is intentional.
2. **Respect the 10 s Omni 1.2 Flash cliff**: Keep `duration <= 10` on base shots and chain 3–10 s native `extensions` (`[{ prompt, seconds }]`) for 15–60 s+ takes. Base clips > 10 s cost 2×/s and lose free 1080p upscaling.
3. **On resume**: Only pass deltas to `flow_feature_plan`; completed `done`/`approved` shots keep their files and credits unless explicitly listed in `reset_shot_ids`.

## Phase 2: Zero-Credit Pre-Production & Consistency Gate

Complete all 0-credit visual & voice setup before spending a single video credit:

1. **Cast & voice lock**:
   - Call `flow_character_profile` (`action: "save"`) for each recurring character with `look`, `never_change` anchors, a distinct Flow stock `voice` (one of Flow's 15 stock voices; see [tool-cheatsheet.md](./references/tool-cheatsheet.md)), `voice_description`, `voice_style`, `kokoro_voice`, `voice_speed`, and `wardrobes`.
   - Call `flow_feature_shoot({ project, phase: "cast" })` to create native Flow characters (`0 cr`, skips already-created ones and syncs portraits).
   - Optionally draw a 0-credit 4-angle turnaround (`flow_character_sheet`) or multi-angle coverage (`flow_shot_explorer`).
2. **Locations, Poster & Keyframes (`0 cr`)**:
   - `flow_feature_shoot({ project, phase: "locations" })`
   - `flow_feature_shoot({ project, phase: "poster" })` (Nano Banana 3 `2:3`)
   - `flow_feature_shoot({ project, phase: "keyframes", engine: "auto" })` — parallel Flow Agent + Collection ZIP for multi-shot scenes; exact mode for single stills and `end_keyframe_prompt` closers.
3. **Mandatory Audit Gate**:
   - Run `flow_character_audit({ project })`. Fix duplicate Flow/Kokoro voices, missing `voice_description` on speaking shots, or missing text looks on `chain_previous` / keyframed shots until `ok: true`.

## Phase 3: Budgeted Video Shooting (Paid)

1. Call `flow_feature_status({ project })` and report exact `remaining_draft_credits` / `remaining_final_credits` and daily quotas to the user. **Never spend credits without explicit user OK.**
2. Set a safety ceiling with `flow_queue_control({ action: "set_budget", credit_limit })` and batch `max_shots` / `budget_credits`.
3. **Recommended tiered flow**:
   - Shoot `phase: "draft"` (`360p`, 1 cr/s ≤ 10 s) first to validate blocking, timing, and lip/action physics.
   - Fix lighting/weather on finished clips with `phase: "restyle"` (`acknowledge_cost: true`) instead of regenerating from scratch.
   - Upgrade approved scenes with `phase: "final"` (`720p`, automatically downloads free `1080p` on ≤ 10 s non-extended clips on paid plans).
   - Upgrade older ≤ 10 s clips cleanly with `phase: "upscale"`.
4. **Never double-pay on lost files**: If a clip generated in Flow but failed to save locally, verify with `flow_assets()` and recover it free with `flow_download()`.

## Phase 4: Audio, Hierarchical Assembly & Captions

1. **ADR / Narration (`0 cr`)**: Generate character-locked voice tracks via `flow_narrate({ project, text, character, engine: "kokoro" })` (or `"gemini"` if `~/.flow-mcp/gemini-key` is configured; falls back to Kokoro automatically on quota exhaustion). Attach to `scene.narration_path` or `flow_assemble({ voice_lines })`.
2. **Hierarchical Mastering (`flow_feature_assemble`)**:
   - First `scope: "scene"` (per unfinished or stale scene; auto-chunks large clip counts, applies `watermark_margin=10` when extended shots exist if `remove_watermark: true`).
   - Next `scope: "act"` (adds `dip_seconds` transitions and preserves scene chapter offsets).
   - Finally `scope: "master"` (adds optional `title_card`, `include_intertitles`, `end_card`, `-14` LUFS leveling, and embedded Act + Scene MP4 chapters). Ensure zero `stale` scenes remain first.
3. **Captions (`0 cr`, local Whisper + Chrome)**:
   - Call `flow_transcribe({ video, language })` first, review/fix proper nouns with the user, then pass corrected text to `flow_captions({ video, language, style, text })` to burn styled captions + export `.srt`.
