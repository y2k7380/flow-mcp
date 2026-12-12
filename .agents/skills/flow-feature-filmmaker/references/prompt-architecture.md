# Flow Prompt & Continuity Architecture

## 1. Prompt Order for Omni 1.2 Flash & Nano Banana 3

Follow this order on every shot:

1. **Subject & clear single action** (with beginning and end)
2. **Shot size & single explicit camera move** (`static locked-off tripod`, `slow push-in`, `tracking beside`, `crane up`)
3. **Location & environment**
4. **Visual style & lens/film look**
5. **Lighting & color contrast**
6. **Second-by-second dialogue / sound**

## 2. Second-by-Second Dialogue & Action Ordering

Place spoken lines **inside** the timed beat sequence rather than appending an unanchored dialogue block:

- Good: `"0.0-2.0 s: static medium shot; Aria holds the silver drive steady and says \"Sector Nine is live.\" in a calm, measured alto. 2.0-5.0 s: slow push-in as she slots the drive into the glowing console."`
- Avoid: putting `"Dialogue: ..."` after an untimed action paragraph — Omni often reverses the order of action and speech.
- Include visible camera-side environmental context for spoken observations (`"behind them the alley drops away steeply so we see they are running downhill"`).
- Default `on_screen_text: false` on scenes unless title overlays are wanted; `buildScenePrompt` injects strict no-subtitle instructions so speech stays audio-only.

## 3. Preserving Character & Voice Identity Across Cuts

Flow's composer takes **either** `start`/`end` frames **or** `reference_images` (characters/assets), never both simultaneously:

- **When `keyframe_path` / `chain_previous` drives `first_frame` (or `first_frame` + `last_frame`)**:
  - `composeShotPrompt` automatically injects character `look`, `never_change` identity anchors, resolved wardrobe (`wardrobe_key` / `scene.wardrobe`), and `VOICE & SPEECH LOCK` into the text prompt.
  - Ensure `voice_description` is filled on every speaking character in `flow_character_profile` / `flow_feature_plan`, because character chips cannot attach when a start frame is present.
- **When you need character chips + exact continuation together**:
  - Set `continuation_mode: "agent_exact"` (or `"agent_likeness"`) with `acknowledge_cost: true`, which uses Flow Agent continuation while keeping characters attached. Note Flow Agent continuation shows no quote upfront.
- **Turnaround & Multi-Angle Stills**:
  - Generate portraits with `describe` (`flow_character` or `phase='cast'`) rather than uploading real-person photos (uploaded photoreal faces risk safety blocks on video).
  - Generate `flow_character_sheet` (`4` angles, `exact` mode, `3:4`) before shooting multi-angle scenes.

## 4. Extend Hop Prompt Pattern (`extensions`)

Keep base clip `duration <= 10` and append sequential 3–10 s hops in `extensions`:

```json
{
  "duration": 10,
  "extensions": [
    {
      "seconds": 8,
      "prompt": "Slow dolly forward into medium close-up as Aria unlocks the vault seal and checks the readout, steady neon rim light."
    }
  ]
}
```

`feature_shoot` automatically prepends `"Continue the scene seamlessly for N seconds, picking up exactly where the clip ends."` and keeps style/character/lighting locked while blocking spurious on-screen text.

## 5. What Omni 1.2 Flash Renders Cleanly vs Breaks

- **Reliable**: Walking/running straight forward or parallel to camera, purposeful single gestures (closing a hatch, turning a key), weather/lighting shifts present from frame 0, talking to camera on a locked tripod, start→end keyframe morphs between matching compositions.
- **Avoid**:
  - Turning vehicles/characters sharply into a side street mid-tracking-shot (subjects slide sideways). Keep subjects moving straight and shift the setting from frame 0 instead.
  - Flipping bottles/phones upside-down and back (caps swap ends).
  - Liquids rising through clear straws (specify opaque/matte straws or rim drinking).
  - Dense chaotic particles (confetti, smashing glass clusters), throwing/catching small props across hands, or stating negative objects (`"never holding a phone"` spawns a phone).
