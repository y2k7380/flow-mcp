#!/usr/bin/env node
// Generates two ready-to-inspect feature-film prototypes under ~/flow-mcp-out/:
//   1) NeonHorizon_FlowReady  - Clean production bible (status: "planned"), ready for live shooting after `npm run login`.
//   2) NeonHorizon_Animatic   - End-to-end assembled & chaptered playable pre-vis master MP4 (0 credits, local FFmpeg).

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { LocalCore, OUTPUT_ROOT, projectDir } from "../dist/core.js";
import { loadFeature, safeId, saveFeature } from "../dist/feature.js";

const run = promisify(execFile);
const FFMPEG = process.env.FLOW_MCP_FFMPEG ?? "ffmpeg";
const FONT_CANDIDATES = [
  "/System/Library/Fonts/HelveticaNeue.ttc",
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/Library/Fonts/Arial Unicode.ttf",
];
const FONT_PATH = FONT_CANDIDATES.find((p) => existsSync(p));

const blueprint = (project) => ({
  project,
  title: "NEON HORIZON",
  logline:
    "In 2049 Neo-Seoul, a memory courier intercepts an orbital distress signal that forces her to break into a flooded subterranean vault and ascend past the cloud line.",
  visual_style:
    "Anamorphic 35mm sci-fi noir, wet obsidian reflections, electric cyan and amber sodium practicals, subtle atmospheric rain haze, natural film grain.",
  aspect_ratio: "16:9",
  keyframe_aspect_ratio: "21:9",
  default_model: "Omni 1.2 Flash",
  default_resolution: "720p",
  poster_prompt:
    "Theatrical 2:3 sci-fi noir movie poster for NEON HORIZON: lone courier in wet trench coat standing on a neon-lit Seoul rooftop looking up toward a piercing orbital elevator beam through rainclouds, cyan and amber rim light, minimal space for title at top.",
  characters: [
    {
      name: "Minji",
      look: "Korean woman in her late 20s, sharp jawline, rain-dampened black bob haircut, high-collar charcoal technical trench coat with brass zipper, subtle glowing teal neural port behind her left ear.",
      personality: "Calm, hyper-observant, speaks concisely under pressure.",
      voice: "Erinome",
      voice_description: "Calm, slightly husky mid-low Korean female alto, measured diction",
      voice_style: "quietly urgent noir delivery",
      kokoro_voice: "af_heart",
      voice_speed: 0.95,
      never_change: ["rain-dampened black bob haircut", "glowing teal neural port behind left ear", "high-collar charcoal trench coat"],
      aspect_ratio: "3:4",
      wardrobes: {
        default: "High-collar charcoal technical rain trench coat over dark slate knitwear",
        vault: "Matte silver insulated thermal dive suit with chest telemetry strip",
      },
    },
    {
      name: "Sora",
      look: "East Asian woman in her early 30s, silver-streaked tied-back dark hair, angular tortoiseshell smartglasses, dark slate archivist jacket with copper lapel pins.",
      personality: "Analytical, dry wit, fierce loyalty masked by composure.",
      voice: "Aoede",
      voice_description: "Crisp, analytical mid-high East Asian female voice, dry composure",
      voice_style: "calm and analytical",
      kokoro_voice: "af_bella",
      voice_speed: 1.0,
      never_change: ["silver-streaked tied-back dark hair", "angular tortoiseshell smartglasses", "copper lapel pins"],
      aspect_ratio: "3:4",
      wardrobes: {
        default: "Structured dark slate archivist jacket with copper lapel pins",
        horizon: "Clean white quilted orbital flight coat with subtle cobalt seam piping",
      },
    },
  ],
  locations: [
    {
      name: "Rainy Seoul Rooftop",
      description:
        "Slick concrete helipad high above neon-drenched Neo-Seoul skyscrapers, wet holographic signage reflecting across puddles, glass stairwell bulkhead.",
      lighting: "Cold cyan neon spill countered by warm sodium vapor floodlights through misting rain.",
    },
    {
      name: "Underground Memory Vault",
      description:
        "Cavernous subterranean data catacomb lined with tall backlit frosted-glass crystal server monoliths and flooded catwalks.",
      lighting: "Deep teal underwater bounce light mixed with crisp emerald diagnostic lasers.",
    },
    {
      name: "Orbital Elevator Deck",
      description:
        "Glass-walled observation carriage climbing a crystalline carbon tether high above sunlit cloud decks toward deep twilight space.",
      lighting: "Warm golden-hour horizon sunlight cutting through crisp silver interior architecture.",
    },
  ],
  acts: [
    {
      id: "act-1",
      title: "Act I: The Signal",
      intertitle: "ACT I\nTHE SIGNAL",
      summary: "Minji intercepts an encrypted burst on a rain-lashed rooftop and brings it to Sora.",
      scenes: [
        {
          id: "S1-1",
          title: "Rooftop Intercept",
          location: "Rainy Seoul Rooftop",
          time_of_day: "Night",
          summary: "Signal lock during a monsoon squall.",
          shots: [
            {
              id: "SH-01",
              prompt:
                "Wide low-angle crane shot rising behind Minji as she checks a rugged wrist receiver at the wet rooftop edge, rain droplets streaking past neon towers below.",
              duration: 8,
              characters: ["Minji"],
              technique: "low-angle crane push-in",
              end_keyframe_prompt:
                "Close over-the-shoulder frame on Minji's wrist receiver flashing a crisp cyan orbital trajectory wave against the blurred Seoul skyline.",
              notes: "Start+End keyframe interpolation + free 1080p (<=10s)",
            },
            {
              id: "SH-02",
              prompt:
                "Close-up profile on Minji turning away from the rooftop ledge toward the glass stairwell door as thunder flashes across her damp trench collar.",
              duration: 6,
              characters: ["Minji"],
              chain_previous: true,
              notes: "Frame-chained from SH-01 + free 1080p (<=10s)",
            },
          ],
        },
        {
          id: "S1-2",
          title: "The Decrypted Coordinate",
          location: "Rainy Seoul Rooftop",
          time_of_day: "Late Night",
          summary: "Sora decodes the vault key beneath the stairwell awning.",
          shots: [
            {
              id: "SH-03",
              prompt:
                "Medium two-shot under the glass stairwell canopy: Sora projects a translucent blue vault schematic onto a rain-streaked pane while Minji watches over her shoulder.",
              duration: 8,
              characters: ["Minji", "Sora"],
              dialogue: "Sora says quietly: That coordinate isn't in the cloud. It's buried under Sector Nine.",
              notes: "Dual character lock + free 1080p (<=10s)",
            },
            {
              id: "SH-04",
              prompt:
                "Tight insert pushing in on Sora tapping two copper lapel pins together to lock the decryption key into a silver drive.",
              duration: 6,
              characters: ["Sora"],
              chain_previous: true,
              notes: "Chained insert + free 1080p (<=10s)",
            },
          ],
        },
      ],
    },
    {
      id: "act-2",
      title: "Act II: The Vault",
      intertitle: "ACT II\nTHE VAULT",
      summary: "Breaching the flooded subterranean crystal archive under Sector Nine.",
      scenes: [
        {
          id: "S2-1",
          title: "Descent into Memory",
          location: "Underground Memory Vault",
          time_of_day: "Subterranean",
          summary: "One continuous tracking shot down the flooded server aisle.",
          wardrobe: { Minji: "vault" },
          shots: [
            {
              id: "SH-05",
              prompt:
                "Steadicam tracking shot following Minji in her matte silver thermal dive suit stepping carefully down a half-flooded steel catwalk into the glowing subterranean vault.",
              duration: 8,
              characters: ["Minji"],
              wardrobe_key: "vault",
              extensions: [
                {
                  seconds: 7,
                  prompt:
                    "Camera glides uninterrupted past towering frosted-glass server monoliths into the central octagonal core as emerald lasers awaken.",
                },
              ],
              notes: "Omni 1.2 Flash 8s + 7s native Extend (15s continuous long-take)",
            },
            {
              id: "SH-06",
              prompt:
                "Medium shot across the glowing hexagonal console: Minji slides the silver drive into the submerged crystal reader while Sora monitors handheld diagnostics behind her.",
              duration: 8,
              characters: ["Minji", "Sora"],
              wardrobe_key: "vault",
              end_keyframe_prompt:
                "Dramatic wide tableau as every glass monolith behind Minji and Sora shifts from dim teal to brilliant amber gold.",
              notes: "Start+End keyframe lock + free 1080p (<=10s)",
            },
          ],
        },
        {
          id: "S2-2",
          title: "Breach Protocol",
          location: "Underground Memory Vault",
          time_of_day: "Subterranean",
          summary: "Lockdown alarms force an immediate extraction.",
          wardrobe: { Minji: "vault" },
          shots: [
            {
              id: "SH-07",
              prompt:
                "Dynamic whip-pan and handheld track as amber security shutters begin descending down the flooded corridor behind Minji and Sora.",
              duration: 10,
              characters: ["Minji", "Sora"],
              wardrobe_key: "vault",
              technique: "whip-pan handheld chase",
              notes: "Max 10s free-1080p window",
            },
            {
              id: "SH-08",
              prompt:
                "Low-angle shot at the blast door threshold as Sora pulls the manual override lever and sparks shower across the wet floor.",
              duration: 7,
              characters: ["Sora"],
              chain_previous: true,
              notes: "Frame-chained exit beat + free 1080p (<=10s)",
            },
          ],
        },
      ],
    },
    {
      id: "act-3",
      title: "Act III: Horizon",
      intertitle: "ACT III\nHORIZON",
      summary: "Ascending the orbital elevator past the storm layer into clear dawn light.",
      scenes: [
        {
          id: "S3-1",
          title: "Ascent Above the Clouds",
          location: "Orbital Elevator Deck",
          time_of_day: "Dawn",
          summary: "Breaking through the storm clouds into golden orbital light.",
          wardrobe: { Sora: "horizon" },
          shots: [
            {
              id: "SH-09",
              prompt:
                "Wide symmetrical interior shot inside the glass orbital elevator carriage as grey storm clouds fall rapidly away below the floor windows.",
              duration: 8,
              characters: ["Minji", "Sora"],
              wardrobe_key: "horizon",
              end_keyframe_prompt:
                "Sun-drenched panoramic cabin frame bathed in warm gold as the carriage clears the cloud ceiling above Earth's curved horizon.",
              notes: "Start+End illumination shift + free 1080p (<=10s)",
            },
            {
              id: "SH-10",
              prompt:
                "Calm medium close-up moving smoothly from Sora to Minji by the panoramic window as golden orbital sunlight traces the silver carbon tether.",
              duration: 8,
              characters: ["Minji", "Sora"],
              wardrobe_key: "horizon",
              continuation_mode: "agent_exact",
              notes: "Flow Agent exact continuation mode + free 1080p (<=10s)",
            },
          ],
        },
        {
          id: "S3-2",
          title: "First Light",
          location: "Orbital Elevator Deck",
          time_of_day: "High Altitude Dawn",
          summary: "Transmitting the unlocked memory beacon across the horizon.",
          wardrobe: { Sora: "horizon" },
          shots: [
            {
              id: "SH-11",
              prompt:
                "Close-up silhouette of Minji placing the silver drive onto the sunlit glass telemetry pedestal, soft lens flare blooming across the lens.",
              duration: 8,
              characters: ["Minji"],
              notes: "Hero closing beat + free 1080p (<=10s)",
            },
            {
              id: "SH-12",
              prompt:
                "Pull-back aerial shot outside the orbital glass carriage gleaming along the crystalline tether above a sea of sunlit clouds.",
              duration: 10,
              characters: ["Minji", "Sora"],
              wardrobe_key: "horizon",
              end_keyframe_prompt:
                "Expansive high-altitude vista of the sunlit curvature of Earth meeting deep violet space.",
              notes: "Final pullback + free 1080p (<=10s)",
            },
          ],
        },
      ],
    },
  ],
});

// Distinct visual + harmonic palette per Act so each scene in the playable prototype looks and sounds distinct.
const ACT_THEME = {
  "act-1": { c0: "#07131e", c1: "#0e3042", c2: "#0a1c2a", c3: "#274156", accent: "#38bdf8", chord: "0.04*(sin(2*PI*146.83*t)+0.6*sin(2*PI*220*t)+0.4*sin(2*PI*293.66*t))" },
  "act-2": { c0: "#051a17", c1: "#0b3d35", c2: "#1d1909", c3: "#3e2b0d", accent: "#f59e0b", chord: "0.04*(sin(2*PI*130.81*t)+0.6*sin(2*PI*196*t)+0.4*sin(2*PI*261.63*t))" },
  "act-3": { c0: "#141026", c1: "#2a204d", c2: "#472c1b", c3: "#824e23", accent: "#fde68a", chord: "0.04*(sin(2*PI*164.81*t)+0.6*sin(2*PI*246.94*t)+0.4*sin(2*PI*329.63*t))" },
};

function wrapLines(text, maxChars = 64) {
  const words = text.trim().split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line ? line.length + 1 : 0) + w.length > maxChars) {
      if (line) lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3).join("\n");
}

async function renderAnimaticClip(tmpWork, outFile, { act, scene, shot, seconds = 3.0 }) {
  const theme = ACT_THEME[act.id] ?? ACT_THEME["act-1"];
  const headerFile = join(tmpWork, `${safeId(shot.id)}-head.txt`);
  const titleFile = join(tmpWork, `${safeId(shot.id)}-title.txt`);
  const bodyFile = join(tmpWork, `${safeId(shot.id)}-body.txt`);
  const badgeFile = join(tmpWork, `${safeId(shot.id)}-badge.txt`);

  const planDur = shot.duration + (shot.extensions ?? []).reduce((s, e) => s + e.seconds, 0);
  writeFileSync(headerFile, `${act.title.toUpperCase()}  |  ${scene.id} ${scene.title.toUpperCase()}`);
  writeFileSync(titleFile, `${shot.id}   (${planDur}s PLANNED${scene.location ? ` - ${scene.location}` : ""})`);
  writeFileSync(bodyFile, wrapLines(shot.prompt, 62));
  writeFileSync(badgeFile, `[FLOW FEATURE] ${shot.notes ?? "21:9 Keyframe + 16:9 Omni 1.2 Flash"}`);

  const fontOpt = FONT_PATH ? `fontfile=${FONT_PATH}:` : "";
  const escPath = (p) => p.replace(/[\\:']/g, "\\$&");
  const vf = [
    `gradients=s=1280x720:r=24:d=${seconds}:c0=${theme.c0}:c1=${theme.c1}:c2=${theme.c2}:c3=${theme.c3}:x0=0:y0=0:x1=1280:y1=720`,
    // Subtle 2.39:1 cinema letterbox framing
    "drawbox=x=0:y=0:w=iw:h=84:color=black@0.92:t=fill",
    "drawbox=x=0:y=ih-84:w=iw:h=84:color=black@0.92:t=fill",
    "drawbox=x=48:y=108:w=iw-96:h=ih-216:color=white@0.12:t=1",
    `drawtext=${fontOpt}textfile=${escPath(headerFile)}:fontcolor=${theme.accent}:fontsize=22:x=64:y=32`,
    `drawtext=${fontOpt}textfile=${escPath(titleFile)}:fontcolor=white:fontsize=36:x=64:y=142`,
    `drawtext=${fontOpt}textfile=${escPath(bodyFile)}:fontcolor=white@0.88:fontsize=24:line_spacing=10:x=64:y=220`,
    `drawtext=${fontOpt}textfile=${escPath(badgeFile)}:fontcolor=#93c5fd:fontsize=20:x=64:y=668`,
    "fade=t=in:st=0:d=0.25",
    `fade=t=out:st=${(seconds - 0.25).toFixed(2)}:d=0.25`,
    "format=yuv420p",
  ].join(",");

  const af = `afade=t=in:st=0:d=0.25,afade=t=out:st=${(seconds - 0.35).toFixed(2)}:d=0.35`;
  await run(
    FFMPEG,
    [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      vf,
      "-f",
      "lavfi",
      "-t",
      String(seconds),
      "-i",
      `aevalsrc=${theme.chord}:c=stereo:s=48000`,
      "-af",
      af,
      "-shortest",
      "-c:v",
      "libx264",
      "-crf",
      "20",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ar",
      "48000",
      "-ac",
      "2",
      outFile,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

async function main() {
  const core = new LocalCore();

  // 1) Clean Flow-ready bible (untouched by synthetic clips)
  const flowProject = "NeonHorizon_FlowReady";
  rmSync(projectDir(flowProject), { recursive: true, force: true });
  const flowPlan = await core.feature_plan(blueprint(flowProject));

  // 2) Playable Animatic prototype exercising scene -> act -> master assembly
  const animProject = "NeonHorizon_Animatic";
  const animDir = projectDir(animProject);
  rmSync(animDir, { recursive: true, force: true });
  await core.feature_plan(blueprint(animProject));

  const m = loadFeature(animDir);
  if (!m) throw new Error("Failed to load NeonHorizon_Animatic feature.json");

  const tmpWork = mkdtempSync(join(tmpdir(), "flow-proto-"));
  try {
    console.log(`Rendering 12 pre-vis storyboard clips into ${animDir} ...`);
    for (const act of m.acts) {
      for (const scene of act.scenes) {
        const scDir = join(animDir, "scenes", safeId(scene.id));
        mkdirSync(scDir, { recursive: true });
        for (const shot of scene.shots) {
          const clipPath = join(scDir, `shot-${safeId(shot.id)}-animatic.mp4`);
          await renderAnimaticClip(tmpWork, clipPath, { act, scene, shot, seconds: 3.0 });
          shot.clip_path = clipPath;
          shot.clip_resolution = "720p";
          shot.upscaled_1080p = false;
          shot.status = "done";
        }
      }
    }
  } finally {
    rmSync(tmpWork, { recursive: true, force: true });
  }
  saveFeature(animDir, m);

  console.log("Assembling 6 scenes -> 3 acts -> 1 chaptered master MP4 ...");
  for (const act of m.acts) {
    for (const scene of act.scenes) {
      await core.feature_assemble({ project: animProject, scope: "scene", scene_id: scene.id });
    }
    await core.feature_assemble({ project: animProject, scope: "act", act_id: act.id, dip_seconds: 0.4 });
  }

  const masterRes = await core.feature_assemble({
    project: animProject,
    scope: "master",
    title_card: { text: "NEON HORIZON\nFlow MCP Feature Prototype", seconds: 3 },
    include_intertitles: true,
    end_card: { text: "NEON HORIZON\nReady for Google Flow Production", seconds: 3 },
    dip_seconds: 0.5,
    loudness: -14,
  });

  const animStatus = await core.feature_status({ project: animProject });
  const flowStatus = await core.feature_status({ project: flowProject });

  console.log(
    JSON.stringify(
      {
        output_root: OUTPUT_ROOT,
        flow_ready: {
          path: flowPlan.path,
          estimate: flowPlan.estimate,
          counts: flowStatus.manifest.counts,
        },
        animatic: {
          path: animStatus.path,
          master: masterRes,
          counts: animStatus.manifest.counts,
        },
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
