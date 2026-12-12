import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HOME_DIR } from "./chrome.js";
import { geminiKey } from "./gemini.js";
import { loadFeature, safeId, saveFeature, type FeaturePlanInput } from "./feature.js";

const run = promisify(execFile);
const FFMPEG = process.env.FLOW_MCP_FFMPEG ?? "ffmpeg";
const AUTOPILOT_FILE = join(HOME_DIR, "autopilot.json");
const MAX_RUNS = 20;

const FONT_CANDIDATES = [
  "/System/Library/Fonts/AppleSDGothicNeo.ttc",
  "/System/Library/Fonts/HelveticaNeue.ttc",
  "/System/Library/Fonts/Supplemental/AppleGothic.ttf",
  "/Library/Fonts/Arial Unicode.ttf",
];
const FONT_PATH = FONT_CANDIDATES.find((p) => existsSync(p));

export interface AutoFilmRequest {
  title: string;
  idea: string;
  project?: string;
  format: "trailer" | "short" | "medium";
  mode: "free_animatic" | "draft_video" | "final_video";
  aspect_ratio: "16:9" | "9:16";
  visual_style?: string;
  offline?: boolean;
  create_flow_project?: boolean;
  add_captions?: boolean;
  use_gemini_script?: boolean;
  budget_credits?: number;
  acknowledge_cost?: boolean;
}

export interface AutoRunState {
  id: string;
  project: string;
  title: string;
  mode: AutoFilmRequest["mode"];
  format: AutoFilmRequest["format"];
  offline: boolean;
  script_source?: "gemini" | "template";
  status: "running" | "done" | "failed" | "stopped";
  step: string;
  step_index: number;
  total_steps: number;
  percent: number;
  started_at: string;
  updated_at: string;
  finished_at?: string;
  log: string[];
  flow_project_url?: string;
  feature_path?: string;
  master_path?: string;
  captioned_path?: string;
  srt_path?: string;
  estimate?: unknown;
  error?: string;
}

export interface AutoCore {
  new_project(a: {
    title?: string;
    project?: string;
    local_only: boolean;
    init_feature: boolean;
    logline?: string;
    visual_style?: string;
    aspect_ratio: "16:9" | "9:16";
    keyframe_aspect_ratio?: string;
    default_model?: string;
  }): Promise<unknown>;
  feature_plan(a: FeaturePlanInput): Promise<unknown>;
  feature_status(a: { project?: string }): Promise<unknown>;
  feature_shoot(a: Record<string, unknown>): Promise<unknown>;
  feature_assemble(a: Record<string, unknown>): Promise<unknown>;
  character_audit(a: { project?: string }): Promise<unknown>;
  narrate(a: { project: string; text: string; character?: string; engine: "kokoro" | "gemini" }): Promise<unknown>;
  captions(a: { video: string; project?: string; language?: string; style?: string }): Promise<unknown>;
  wait(a: { job_ids?: string[]; timeout_seconds: number }): Promise<unknown>;
  queue_control(a: { action: "status" | "pause" | "resume" | "clear_finished" | "set_budget"; credit_limit?: number | null; reason?: string }): Promise<unknown>;
}

const cleanSentence = (s: string, max = 140) => s.trim().replace(/\s+/g, " ").slice(0, max);

export function generateAutoBlueprint(req: AutoFilmRequest): {
  plan: FeaturePlanInput;
  narrations: Record<string, string>;
} {
  const project = req.project?.trim() || safeId(req.title.trim() || "AutoFilm");
  const title = req.title.trim() || project;
  const idea = cleanSentence(req.idea, 500);
  const style =
    req.visual_style?.trim() ||
    "Anamorphic 35mm cinema, atmospheric depth, rich practical contrast, subtle film grain, cohesive palette";
  const isVertical = req.aspect_ratio === "9:16";
  const keyAspect = isVertical ? "9:16" : "21:9";

  const characters: FeaturePlanInput["characters"] = [
    {
      name: "Aria",
      look: "Sharp-eyed protagonist in a tailored weatherproof coat, expressive eyes, clean natural silhouette.",
      never_change: ["silver geometric hairpin", "dark weatherproof coat", "steady composed gaze"],
      personality: "Resourceful, observant, acts with quiet determination.",
      voice: "Erinome",
      voice_description: "Calm, warm mid-low female alto with crisp diction",
      voice_style: "intimate and measured",
      kokoro_voice: "af_nicole",
      voice_speed: 0.95,
      aspect_ratio: "3:4",
      wardrobes: {
        default: "Tailored dark charcoal weatherproof coat",
        climax: "Crisp ivory expedition jacket with matte silver clasp",
      },
    },
    {
      name: "Kael",
      look: "Keen strategist in structured layered jacket, wire-rimmed glasses, carrying a compact leather field satchel.",
      never_change: ["thin wire-rimmed glasses", "structured slate layered jacket"],
      personality: "Analytical, dry humor, unwavering ally under pressure.",
      voice: "Charon",
      voice_description: "Deep, grounded baritone male voice with steady cadence",
      voice_style: "composed and authoritative",
      kokoro_voice: "am_michael",
      voice_speed: 1.0,
      aspect_ratio: "3:4",
      wardrobes: {
        default: "Structured slate layered jacket with wire-rimmed glasses",
      },
    },
  ];

  const locations: FeaturePlanInput["locations"] = [
    {
      name: "Opening District",
      description: `Wide atmospheric setting introducing the world of "${title}" (${idea}). Wet reflective pavement and distant skyline light.`,
      lighting: "Cool steel ambient light balanced with warm amber practical lanterns.",
    },
    {
      name: "Inner Threshold",
      description: `Tense architectural interior at the heart of "${title}", dramatic shadows, glowing focal console or artifact.`,
      lighting: "Crisp high-contrast rim light with deep turquoise bounce.",
    },
    {
      name: "High Horizon",
      description: `Expansive elevated overlook above storm clouds opening onto dawn sky for the resolution of "${title}".`,
      lighting: "Golden sunrise rays slicing across crisp architectural lines.",
    },
  ];

  type SceneSpec = {
    id: string;
    title: string;
    location: string;
    time: string;
    narration: string;
    wardrobe?: Record<string, string>;
    shots: NonNullable<FeaturePlanInput["acts"]>[number]["scenes"][number]["shots"];
  };

  const s1_1: SceneSpec = {
    id: "S1-1",
    title: "The Catalyst",
    location: "Opening District",
    time: "Dusk",
    narration: `${title}. Everything changed the evening the first signal broke across the quiet horizon.`,
    shots: [
      {
        id: "SH-01",
        prompt: `Wide establishing cinematic shot opening the story (${idea}): Aria stands at the vantage point as light shifts across the skyline.`,
        duration: 8,
        characters: ["Aria"],
        technique: "crane-up",
        end_keyframe_prompt: `Closer three-quarter frame on Aria locking eyes on the distant focal beacon.`,
      },
      ...(req.format === "trailer"
        ? []
        : [
            {
              id: "SH-02",
              prompt: `Close-up on Aria stepping forward through mist, checking a compact brass compass or key artifact (${idea}).`,
              duration: 6,
              characters: ["Aria"],
              chain_previous: true,
            },
          ]),
    ],
  };

  const s1_2: SceneSpec = {
    id: "S1-2",
    title: "The Pact",
    location: "Opening District",
    time: "Night",
    narration: "Kael laid out the coordinates—once they crossed the threshold, there would be no way back.",
    shots: [
      {
        id: "SH-03",
        prompt: `Medium two-shot beneath soft practical streetlamp: Kael hands Aria a folded schematic while mist drifts past (${idea}).`,
        duration: 8,
        characters: ["Aria", "Kael"],
      },
      {
        id: "SH-04",
        prompt: `Over-the-shoulder close-up as Kael nods solemnly and pockets his field satchel.`,
        duration: 6,
        characters: ["Kael"],
        chain_previous: true,
      },
    ],
  };

  const s2_1: SceneSpec = {
    id: "S2-1",
    title: "The Crossing",
    location: "Inner Threshold",
    time: "Night",
    narration: "Inside the chamber, every reflection held the weight of what had been buried.",
    shots: [
      {
        id: "SH-05",
        prompt: `Steadicam continuous tracking shot following Aria entering the Inner Threshold toward the central artifact (${idea}).`,
        duration: 8,
        characters: ["Aria"],
        extensions: [
          {
            seconds: 6,
            prompt: "Camera glides smoothly around Aria as warm diagnostic lights wake across the chamber.",
          },
        ],
      },
      ...(req.format === "trailer"
        ? []
        : [
            {
              id: "SH-06",
              prompt: `Medium shot of Aria and Kael deciphering the illuminated central mechanism together.`,
              duration: 8,
              characters: ["Aria", "Kael"],
              end_keyframe_prompt: `Dramatic wide tableau as golden core light floods the chamber walls behind Aria and Kael.`,
            },
          ]),
    ],
  };

  const s2_2: SceneSpec = {
    id: "S2-2",
    title: "The Turn",
    location: "Inner Threshold",
    time: "Late Night",
    narration: "Seconds left on the clock—and the whole structure began to shift around them.",
    shots: [
      {
        id: "SH-07",
        prompt: `Dynamic handheld track as alarm beams sweep past Aria and Kael rushing through the shifting corridor (${idea}).`,
        duration: 8,
        characters: ["Aria", "Kael"],
        technique: "handheld",
      },
      {
        id: "SH-08",
        prompt: `Low-angle hero frame as Kael triggers the exit seal while Aria clears the archway.`,
        duration: 7,
        characters: ["Aria", "Kael"],
        chain_previous: true,
      },
    ],
  };

  const s3_1: SceneSpec = {
    id: "S3-1",
    title: "The Ascent",
    location: "High Horizon",
    time: "Dawn",
    narration: "Above the storm line, the sky broke open into clear morning light.",
    wardrobe: { Aria: "climax" },
    shots: [
      {
        id: "SH-09",
        prompt: `Sweeping wide shot on the High Horizon overlook as storm clouds part beneath Aria and Kael (${idea}).`,
        duration: 8,
        characters: ["Aria", "Kael"],
        wardrobe_key: "climax",
        end_keyframe_prompt: `Warm golden sunrise frame illuminating Aria in her crisp ivory coat facing the open sky.`,
      },
      ...(req.format === "trailer"
        ? [
            {
              id: "SH-10",
              prompt: `Pull-back aerial finale rising away from Aria on the sunlit High Horizon deck into expansive clouds.`,
              duration: 8,
              characters: ["Aria"],
              wardrobe_key: "climax",
            },
          ]
        : [
            {
              id: "SH-10",
              prompt: `Calm medium close-up moving smoothly from Kael to Aria in golden sunrise light.`,
              duration: 8,
              characters: ["Aria", "Kael"],
              wardrobe_key: "climax",
              continuation_mode: "agent_exact" as const,
            },
          ]),
    ],
  };

  const s3_2: SceneSpec = {
    id: "S3-2",
    title: "New Dawn",
    location: "High Horizon",
    time: "Morning",
    narration: "What began as a whisper in the dark now belonged to the open sky.",
    wardrobe: { Aria: "climax" },
    shots: [
      {
        id: "SH-11",
        prompt: `Close-up silhouette of Aria releasing the beacon at dawn with gentle anamorphic lens flare.`,
        duration: 8,
        characters: ["Aria"],
        wardrobe_key: "climax",
      },
      {
        id: "SH-12",
        prompt: `Slow pull-back aerial shot soaring away from Aria and Kael toward the sunlit horizon (${idea}).`,
        duration: 10,
        characters: ["Aria", "Kael"],
        wardrobe_key: "climax",
        technique: "pull-back-reveal",
      },
    ],
  };

  const extraShots = (baseId: string, label: string, loc: string): SceneSpec["shots"] =>
    req.format === "medium"
      ? [
          {
            id: `${baseId}-B`,
            prompt: `Cinematic atmospheric insert expanding ${label} inside ${loc}: shifting shadows, tactile environmental texture, lingering tension.`,
            duration: 8,
            characters: ["Aria"],
          },
        ]
      : [];

  const actSpecs: { id: string; title: string; intertitle: string; scenes: SceneSpec[] }[] =
    req.format === "trailer"
      ? [
          { id: "act-1", title: "Act I: Signal", intertitle: "ACT I\nTHE SIGNAL", scenes: [s1_1] },
          { id: "act-2", title: "Act II: Threshold", intertitle: "ACT II\nTHRESHOLD", scenes: [s2_1] },
          { id: "act-3", title: "Act III: Horizon", intertitle: "ACT III\nHORIZON", scenes: [s3_1] },
        ]
      : [
          {
            id: "act-1",
            title: "Act I: Signal",
            intertitle: "ACT I\nTHE SIGNAL",
            scenes: [
              { ...s1_1, shots: [...s1_1.shots, ...extraShots("S1-1", "the signal", s1_1.location)] },
              { ...s1_2, shots: [...s1_2.shots, ...extraShots("S1-2", "the pact", s1_2.location)] },
            ],
          },
          {
            id: "act-2",
            title: "Act II: Threshold",
            intertitle: "ACT II\nTHRESHOLD",
            scenes: [
              { ...s2_1, shots: [...s2_1.shots, ...extraShots("S2-1", "the crossing", s2_1.location)] },
              { ...s2_2, shots: [...s2_2.shots, ...extraShots("S2-2", "the turn", s2_2.location)] },
            ],
          },
          {
            id: "act-3",
            title: "Act III: Horizon",
            intertitle: "ACT III\nHORIZON",
            scenes: [
              { ...s3_1, shots: [...s3_1.shots, ...extraShots("S3-1", "the ascent", s3_1.location)] },
              { ...s3_2, shots: [...s3_2.shots, ...extraShots("S3-2", "new dawn", s3_2.location)] },
            ],
          },
        ];

  const narrations: Record<string, string> = {};
  const acts: FeaturePlanInput["acts"] = actSpecs.map((act) => ({
    id: act.id,
    title: act.title,
    intertitle: act.intertitle,
    scenes: act.scenes.map((sc) => {
      narrations[sc.id] = sc.narration;
      return {
        id: sc.id,
        title: sc.title,
        location: sc.location,
        time_of_day: sc.time,
        summary: sc.narration,
        ...(sc.wardrobe ? { wardrobe: sc.wardrobe } : {}),
        shots: sc.shots,
      };
    }),
  }));

  return {
    plan: {
      project,
      title,
      logline: idea,
      visual_style: style,
      aspect_ratio: req.aspect_ratio,
      keyframe_aspect_ratio: keyAspect,
      default_model: "Omni 1.2 Flash",
      default_resolution: req.mode === "draft_video" ? "360p" : "720p",
      poster_prompt: `Theatrical 2:3 movie poster for "${title}": ${idea}. ${style}. Clean composition with room for title typography at the top.`,
      characters,
      locations,
      acts,
    },
    narrations,
  };
}

const GEMINI_SCRIPT_MODEL = process.env.FLOW_MCP_GEMINI_SCRIPT ?? "gemini-2.5-flash";

async function writeScreenplayWithGemini(
  req: AutoFilmRequest,
  fallback: { plan: FeaturePlanInput; narrations: Record<string, string> },
): Promise<{ plan: FeaturePlanInput; narrations: Record<string, string> } | null> {
  const key = geminiKey();
  if (!key || req.offline || req.use_gemini_script === false) return null;

  const shotTarget = req.format === "trailer" ? 4 : req.format === "short" ? 10 : 16;
  const sysPrompt = `Write a film production screenplay JSON for Google Flow (Omni 1.2 Flash + Nano Banana 3).
Title: "${req.title}"
Premise (may be in Korean or English): "${req.idea}"
Format: ${req.format} (~${shotTarget} shots across 3 acts: act-1, act-2, act-3).
Return ONLY valid JSON with keys:
{
  "logline": "One crisp English sentence",
  "visual_style": "Global cinematography, lens, color palette, atmosphere",
  "poster_prompt": "Theatrical 2:3 key art description",
  "characters": [
    { "name": "ShortName", "look": "Detailed fixed face/hair/clothing description", "never_change": ["anchor 1", "anchor 2"], "personality": "...", "voice": "Erinome", "voice_description": "vocal timbre description", "kokoro_voice": "af_heart" },
    { "name": "SecondName", "look": "...", "never_change": ["anchor 1", "anchor 2"], "personality": "...", "voice": "Charon", "voice_description": "...", "kokoro_voice": "am_michael" }
  ],
  "Valid Flow voices (pick only from these 15 for character 'voice')": "Achernar, Achird, Algenib, Algieba, Alnilam, Aoede, Autonoe, Callirrhoe, Charon, Despina, Enceladus, Erinome, Fenrir, Gacrux, Iapetus",
  "locations": [
    { "name": "Loc1", "description": "...", "lighting": "..." },
    { "name": "Loc2", "description": "...", "lighting": "..." }
  ],
  "acts": [
    {
      "id": "act-1",
      "title": "Act I: ...",
      "intertitle": "ACT I\\n...",
      "scenes": [
        {
          "id": "S1-1",
          "title": "...",
          "location": "Loc1",
          "time_of_day": "Night",
          "narration": "1-2 evocative English narrator sentences for voiceover.",
          "shots": [
            { "id": "SH-01", "prompt": "Detailed visual action + camera movement (<=10s)", "duration": 8, "characters": ["ShortName"] }
          ]
        }
      ]
    }
  ]
}
Keep shot prompts cinematic and concrete in English; use unique Kokoro/Flow voices per character; keep shot duration between 5 and 10 seconds.`;

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_SCRIPT_MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: sysPrompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.8 },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = raw.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    type GeminiShot = NonNullable<FeaturePlanInput["acts"]>[number]["scenes"][number]["shots"][number];
    type GeminiScene = Omit<NonNullable<FeaturePlanInput["acts"]>[number]["scenes"][number], "shots"> & {
      narration?: string;
      shots?: GeminiShot[];
    };
    type GeminiAct = Omit<NonNullable<FeaturePlanInput["acts"]>[number], "scenes"> & { scenes?: GeminiScene[] };
    const parsed = JSON.parse(text) as {
      logline?: string;
      visual_style?: string;
      poster_prompt?: string;
      characters?: FeaturePlanInput["characters"];
      locations?: FeaturePlanInput["locations"];
      acts?: GeminiAct[];
    };
    if (!Array.isArray(parsed.acts) || !parsed.acts.length) return null;
    const narrations: Record<string, string> = {};
    const acts: FeaturePlanInput["acts"] = parsed.acts.map((a, ai) => ({
      id: a.id || `act-${ai + 1}`,
      title: a.title || `Act ${ai + 1}`,
      intertitle: a.intertitle || `ACT ${ai + 1}`,
      scenes: (a.scenes ?? []).map((sc, si) => {
        const scId = sc.id || `S${ai + 1}-${si + 1}`;
        if (sc.narration?.trim()) narrations[scId] = sc.narration.trim();
        return {
          id: scId,
          title: sc.title || `Scene ${si + 1}`,
          location: sc.location,
          time_of_day: sc.time_of_day,
          summary: sc.narration?.trim() || sc.summary,
          shots: (sc.shots ?? []).map((sh, ki) => ({
            id: sh.id || `SH-${ai + 1}-${si + 1}-${ki + 1}`,
            prompt: sh.prompt || req.idea,
            duration: Math.max(4, Math.min(10, Math.round(sh.duration ?? 8))),
            characters: Array.isArray(sh.characters) ? sh.characters : undefined,
            end_keyframe_prompt: sh.end_keyframe_prompt,
            technique: sh.technique,
          })),
        };
      }),
    }));
    const validShots = acts.reduce((n, a) => n + a.scenes.reduce((m, s) => m + s.shots.length, 0), 0);
    if (!validShots) return null;

    return {
      plan: {
        ...fallback.plan,
        logline: parsed.logline || fallback.plan.logline,
        visual_style: req.visual_style?.trim() || parsed.visual_style || fallback.plan.visual_style,
        poster_prompt: parsed.poster_prompt || fallback.plan.poster_prompt,
        characters: parsed.characters?.length ? parsed.characters : fallback.plan.characters,
        locations: parsed.locations?.length ? parsed.locations : fallback.plan.locations,
        acts,
      },
      narrations: Object.keys(narrations).length ? narrations : fallback.narrations,
    };
  } catch {
    return null;
  }
}

const PALETTES = [
  { c0: "#07131e", c1: "#0e3042", c2: "#0a1c2a", c3: "#274156", accent: "#38bdf8", chord: "0.04*(sin(2*PI*146.83*t)+0.6*sin(2*PI*220*t))" },
  { c0: "#051a17", c1: "#0b3d35", c2: "#1d1909", c3: "#3e2b0d", accent: "#f59e0b", chord: "0.04*(sin(2*PI*130.81*t)+0.6*sin(2*PI*196*t))" },
  { c0: "#141026", c1: "#2a204d", c2: "#472c1b", c3: "#824e23", accent: "#fde68a", chord: "0.04*(sin(2*PI*164.81*t)+0.6*sin(2*PI*246.94*t))" },
];

export async function stillToClip(
  imagePath: string,
  outMp4: string,
  seconds: number,
  aspectRatio: "16:9" | "9:16",
): Promise<string> {
  const [w, h] = aspectRatio === "9:16" ? [720, 1280] : [1280, 720];
  const frames = Math.max(24, Math.round(seconds * 24));
  const vf = [
    `scale=${w * 2}:${h * 2}:force_original_aspect_ratio=increase`,
    `crop=${w * 2}:${h * 2}`,
    `zoompan=z='min(zoom+0.0012,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${w}x${h}:fps=24`,
    "fade=t=in:st=0:d=0.2",
    `fade=t=out:st=${Math.max(0, seconds - 0.2).toFixed(2)}:d=0.2`,
    "format=yuv420p",
  ].join(",");

  await run(
    FFMPEG,
    [
      "-y",
      "-v",
      "error",
      "-loop",
      "1",
      "-t",
      seconds.toFixed(2),
      "-i",
      imagePath,
      "-f",
      "lavfi",
      "-t",
      seconds.toFixed(2),
      "-i",
      "aevalsrc=0.02*(sin(2*PI*146.83*t)+0.5*sin(2*PI*220*t)):c=stereo:s=48000",
      "-vf",
      vf,
      "-af",
      `afade=t=in:st=0:d=0.2,afade=t=out:st=${Math.max(0, seconds - 0.25).toFixed(2)}:d=0.25`,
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
      outMp4,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return outMp4;
}

export async function renderStoryboardClip(
  outMp4: string,
  opts: {
    actTitle: string;
    sceneTitle: string;
    shotId: string;
    prompt: string;
    seconds?: number;
    aspectRatio: "16:9" | "9:16";
    actIndex?: number;
  },
): Promise<string> {
  const seconds = opts.seconds ?? 2.5;
  const [w, h] = opts.aspectRatio === "9:16" ? [720, 1280] : [1280, 720];
  const theme = PALETTES[(opts.actIndex ?? 0) % PALETTES.length];
  const work = mkdtempSync(join(tmpdir(), "flow-auto-card-"));
  try {
    const headFile = join(work, "h.txt");
    const shotFile = join(work, "s.txt");
    const bodyFile = join(work, "b.txt");
    writeFileSync(headFile, `${opts.actTitle.toUpperCase()}  |  ${opts.sceneTitle.toUpperCase()}`);
    writeFileSync(shotFile, `${opts.shotId}`);
    const words = opts.prompt.trim().split(/\s+/);
    const lines: string[] = [];
    let cur = "";
    const maxChars = w < 900 ? 34 : 60;
    for (const word of words) {
      if ((cur ? cur.length + 1 : 0) + word.length > maxChars) {
        if (cur) lines.push(cur);
        cur = word;
      } else cur = cur ? `${cur} ${word}` : word;
    }
    if (cur) lines.push(cur);
    writeFileSync(bodyFile, lines.slice(0, 4).join("\n"));

    const fontOpt = FONT_PATH ? `fontfile=${FONT_PATH}:` : "";
    const esc = (p: string) => p.replace(/[\\:']/g, "\\$&");
    const barH = Math.round(h * 0.11);
    const vf = [
      `gradients=s=${w}x${h}:r=24:d=${seconds}:c0=${theme.c0}:c1=${theme.c1}:c2=${theme.c2}:c3=${theme.c3}:x0=0:y0=0:x1=${w}:y1=${h}`,
      `drawbox=x=0:y=0:w=${w}:h=${barH}:color=black@0.92:t=fill`,
      `drawbox=x=0:y=${h - barH}:w=${w}:h=${barH}:color=black@0.92:t=fill`,
      `drawtext=${fontOpt}textfile=${esc(headFile)}:fontcolor=${theme.accent}:fontsize=${Math.round(w * 0.019)}:x=${Math.round(w * 0.05)}:y=${Math.round(barH * 0.35)}`,
      `drawtext=${fontOpt}textfile=${esc(shotFile)}:fontcolor=white:fontsize=${Math.round(w * 0.032)}:x=${Math.round(w * 0.05)}:y=${Math.round(h * 0.22)}`,
      `drawtext=${fontOpt}textfile=${esc(bodyFile)}:fontcolor=white@0.88:fontsize=${Math.round(w * 0.021)}:line_spacing=8:x=${Math.round(w * 0.05)}:y=${Math.round(h * 0.34)}`,
      "fade=t=in:st=0:d=0.2",
      `fade=t=out:st=${Math.max(0, seconds - 0.2).toFixed(2)}:d=0.2`,
      "format=yuv420p",
    ].join(",");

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
        seconds.toFixed(2),
        "-i",
        `aevalsrc=${theme.chord}:c=stereo:s=48000`,
        "-af",
        `afade=t=in:st=0:d=0.2,afade=t=out:st=${Math.max(0, seconds - 0.25).toFixed(2)}:d=0.25`,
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
        outMp4,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    return outMp4;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export class AutoPilot {
  private runs: AutoRunState[] = [];
  private activeId: string | null = null;
  private cancelled = new Set<string>();

  constructor(private projectDirFn: (project: string) => string) {
    this.load();
  }

  private load(): void {
    try {
      const raw = JSON.parse(readFileSync(AUTOPILOT_FILE, "utf8")) as AutoRunState[];
      if (Array.isArray(raw)) {
        const now = new Date().toISOString();
        this.runs = raw.slice(-MAX_RUNS).map((r) =>
          r.status === "running"
            ? { ...r, status: "stopped", updated_at: now, finished_at: now, error: "Server restarted while Auto Film was running." }
            : r,
        );
      }
    } catch {
      this.runs = [];
    }
  }

  private save(): void {
    try {
      mkdirSync(HOME_DIR, { recursive: true });
      const tmp = `${AUTOPILOT_FILE}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.runs.slice(-MAX_RUNS), null, 2), "utf8");
      renameSync(tmp, AUTOPILOT_FILE);
    } catch {
      // Non-fatal persistence failure.
    }
  }

  status(runId?: string): { active: AutoRunState | null; run: AutoRunState | null; runs: AutoRunState[] } {
    const clean = (r: AutoRunState | null): AutoRunState | null =>
      r
        ? {
            ...r,
            master_path: r.master_path && existsSync(r.master_path) ? r.master_path : undefined,
            captioned_path: r.captioned_path && existsSync(r.captioned_path) ? r.captioned_path : undefined,
            srt_path: r.srt_path && existsSync(r.srt_path) ? r.srt_path : undefined,
          }
        : null;
    const active = clean(this.activeId ? this.runs.find((r) => r.id === this.activeId) ?? null : null);
    const runItem = clean(runId ? this.runs.find((r) => r.id === runId) ?? null : this.runs.at(-1) ?? null);
    return { active, run: runItem, runs: [...this.runs].reverse().slice(0, 8).map((r) => clean(r)!) };
  }

  async stop(core: AutoCore, runId?: string): Promise<AutoRunState | null> {
    const targetId = runId || this.activeId;
    if (!targetId) return this.runs.at(-1) ?? null;
    this.cancelled.add(targetId);
    const state = this.runs.find((r) => r.id === targetId);
    if (state && state.status === "running") {
      state.status = "stopped";
      state.step = "stopped";
      state.updated_at = new Date().toISOString();
      state.finished_at = state.updated_at;
      state.log.push("Stopped by user.");
      this.save();
    }
    if (this.activeId === targetId) this.activeId = null;
    await core.queue_control({ action: "pause", reason: "Auto Film stopped by user" }).catch(() => undefined);
    return state ?? null;
  }

  async start(req: AutoFilmRequest, core: AutoCore): Promise<AutoRunState> {
    if ((req.mode === "draft_video" || req.mode === "final_video") && !req.acknowledge_cost) {
      throw new Error("Video modes (`draft_video`, `final_video`) spend Flow credits; pass `acknowledge_cost: true` after confirming.");
    }
    if (this.activeId) {
      const cur = this.runs.find((r) => r.id === this.activeId);
      if (cur?.status === "running") {
        throw new Error(`An Auto Film run ("${cur.title}", id=${cur.id}) is already in progress. Check status or stop it first.`);
      }
    }

    const { plan, narrations } = generateAutoBlueprint(req);
    const project = plan.project;
    const totalSteps = req.add_captions ? 7 : 6;
    const now = new Date().toISOString();
    const state: AutoRunState = {
      id: `auto-${randomUUID().slice(0, 8)}`,
      project,
      title: plan.title ?? project,
      mode: req.mode,
      format: req.format,
      offline: Boolean(req.offline),
      script_source: "template",
      status: "running",
      step: "plan",
      step_index: 1,
      total_steps: totalSteps,
      percent: 5,
      started_at: now,
      updated_at: now,
      log: [`Started Auto Film "${plan.title}" (${req.format}, ${req.mode}, offline=${Boolean(req.offline)})`],
    };

    this.runs.push(state);
    if (this.runs.length > MAX_RUNS) this.runs = this.runs.slice(-MAX_RUNS);
    this.activeId = state.id;
    this.save();

    void this.execute(state, req, plan, narrations, core);
    return structuredClone(state);
  }

  private pushStep(state: AutoRunState, step: string, stepIndex: number, percent: number, msg: string): void {
    state.step = step;
    state.step_index = stepIndex;
    state.percent = percent;
    state.updated_at = new Date().toISOString();
    state.log.push(msg);
    this.save();
  }

  private isAborted(id: string): boolean {
    return this.cancelled.has(id);
  }

  private async waitJobs(core: AutoCore, runId: string, jobIds: string[]): Promise<void> {
    if (!jobIds.length) return;
    while (!this.isAborted(runId)) {
      const res = (await core.wait({ job_ids: jobIds, timeout_seconds: 30 })) as { finished?: boolean };
      if (res?.finished) return;
    }
  }

  private async execute(
    state: AutoRunState,
    req: AutoFilmRequest,
    plan: FeaturePlanInput,
    narrations: Record<string, string>,
    core: AutoCore,
  ): Promise<void> {
    const project = plan.project;
    try {
      // 1. Plan + project setup (use Gemini AI screenwriter when key exists and online)
      this.pushStep(state, "plan", 1, 12, "Writing screenplay & feature production bible…");
      const aiScript = await writeScreenplayWithGemini(req, { plan, narrations });
      if (aiScript) {
        plan = aiScript.plan;
        narrations = aiScript.narrations;
        state.script_source = "gemini";
        state.log.push(`Screenplay written by Gemini (${GEMINI_SCRIPT_MODEL}).`);
        this.save();
      } else {
        state.log.push("Using built-in 3-act screenplay blueprint.");
        this.save();
      }
      if (this.isAborted(state.id)) return;

      const npRes = (await core.new_project({
        title: plan.title,
        project,
        local_only: Boolean(req.offline || req.create_flow_project === false),
        init_feature: true,
        logline: plan.logline,
        visual_style: plan.visual_style,
        aspect_ratio: plan.aspect_ratio ?? "16:9",
        keyframe_aspect_ratio: plan.keyframe_aspect_ratio,
        default_model: plan.default_model,
      })) as { url?: string };
      if (npRes?.url) state.flow_project_url = npRes.url;

      const planRes = (await core.feature_plan(plan)) as { path?: string; estimate?: unknown };
      state.feature_path = planRes.path;
      state.estimate = planRes.estimate;
      await core.character_audit({ project }).catch(() => undefined);
      if (this.isAborted(state.id)) return;

      // 2. Cast (0 cr)
      this.pushStep(state, "cast", 2, 24, req.offline ? "Skipping live Flow cast (offline mode)…" : "Creating Flow cast characters (0 cr)…");
      if (!req.offline) {
        const castRes = (await core.feature_shoot({ project, phase: "cast", max_shots: 10 })) as { created?: number };
        state.log.push(`Created ${castRes.created ?? 0} Flow character(s).`);
        this.save();
      }
      if (this.isAborted(state.id)) return;

      // 3. Locations + Poster + Keyframes (0 cr)
      this.pushStep(state, "previs", 3, 42, req.offline ? "Preparing offline pre-vis canvas…" : "Generating locations, 2:3 poster & keyframes (0 cr)…");
      if (!req.offline) {
        const locRes = (await core.feature_shoot({ project, phase: "locations", max_shots: 10 })) as { jobs?: { id: string }[] };
        const postRes = (await core.feature_shoot({ project, phase: "poster" })) as { jobs?: { id: string }[] };
        await this.waitJobs(
          core,
          state.id,
          [...(locRes.jobs ?? []), ...(postRes.jobs ?? [])].map((j) => j.id),
        );
        if (this.isAborted(state.id)) return;

        // Reload keyframes in batches up to completion; fall back to exact mode if Flow Agent stalls/rejects.
        let keyEngine: "auto" | "exact" = "auto";
        for (let round = 0; round < 6 && !this.isAborted(state.id); round++) {
          const kr = (await core.feature_shoot({ project, phase: "keyframes", engine: keyEngine, max_shots: 25 })) as {
            queued?: number;
            jobs?: { id: string }[];
          };
          if (!kr.queued || !kr.jobs?.length) break;
          await this.waitJobs(core, state.id, kr.jobs.map((j) => j.id));
          if (keyEngine === "auto") {
            const mAfterKeys = loadFeature(this.projectDirFn(project));
            const anyFailed = mAfterKeys?.acts.some((a) => a.scenes.some((s) => s.shots.some((sh) => sh.status === "failed")));
            if (anyFailed) {
              keyEngine = "exact";
              state.log.push("Flow Agent keyframe batch failed — retrying remaining keyframes one by one (exact).");
              this.save();
            }
          }
        }
      }
      if (this.isAborted(state.id)) return;

      // 4. Shoot (free animatic OR budgeted Flow video)
      const dir = this.projectDirFn(project);
      if (req.mode === "free_animatic") {
        this.pushStep(state, "shoot", 4, 62, "Rendering animatic motion clips from keyframes/storyboard (0 cr)…");
        const m = loadFeature(dir);
        if (!m) throw new Error(`Feature bible missing in ${dir}`);
        for (let actIdx = 0; actIdx < m.acts.length; actIdx++) {
          const act = m.acts[actIdx];
          for (const sc of act.scenes) {
            const scDir = join(dir, "scenes", safeId(sc.id));
            mkdirSync(scDir, { recursive: true });
            for (const sh of sc.shots) {
              if (this.isAborted(state.id)) return;
              const outMp4 = join(scDir, `shot-${safeId(sh.id)}-auto.mp4`);
              if (sh.keyframe_path && existsSync(sh.keyframe_path)) {
                await stillToClip(sh.keyframe_path, outMp4, 3.2, m.aspect_ratio);
              } else {
                await renderStoryboardClip(outMp4, {
                  actTitle: act.title,
                  sceneTitle: sc.title,
                  shotId: sh.id,
                  prompt: sh.prompt,
                  seconds: 2.5,
                  aspectRatio: m.aspect_ratio,
                  actIndex: actIdx,
                });
              }
              sh.clip_path = outMp4;
              sh.clip_resolution = "720p";
              sh.upscaled_1080p = false;
              sh.status = "done";
            }
          }
        }
        saveFeature(dir, m);
      } else {
        const phase = req.mode === "draft_video" ? "draft" : "final";
        this.pushStep(state, "shoot", 4, 62, `Shooting Flow video batches (${phase})…`);
        if (req.budget_credits) {
          await core.queue_control({ action: "set_budget", credit_limit: req.budget_credits });
        }
        for (let round = 0; round < 30 && !this.isAborted(state.id); round++) {
          const sr = (await core.feature_shoot({
            project,
            phase,
            max_shots: 6,
            budget_credits: req.budget_credits,
            max_credits_per_shot: 35,
            engine: "auto",
            use_keyframes_as_first_frame: true,
            auto_1080p_free: true,
            force_paid_upscale: false,
          })) as { queued?: number; stopped_by_budget?: boolean; jobs?: { id: string }[] };
          if (!sr.queued || !sr.jobs?.length) break;
          await this.waitJobs(core, state.id, sr.jobs.map((j) => j.id));
          if (sr.stopped_by_budget) {
            state.log.push("Reached credit budget limit — proceeding to assembly with filmed shots.");
            break;
          }
        }
      }
      if (this.isAborted(state.id)) return;

      // 5. Voice narration (Kokoro 0 cr)
      this.pushStep(state, "voice", 5, 78, "Recording character-locked AI narration (Kokoro, 0 cr)…");
      const mAfterShoot = loadFeature(dir);
      if (mAfterShoot) {
        let sceneIdx = 0;
        for (const act of mAfterShoot.acts) {
          for (const sc of act.scenes) {
            if (this.isAborted(state.id)) return;
            const line = narrations[sc.id];
            if (line && !sc.narration_path) {
              try {
                const speaker = mAfterShoot.characters[sceneIdx % Math.max(1, mAfterShoot.characters.length)]?.name;
                const spoken = (await core.narrate({
                  project,
                  text: line,
                  ...(speaker ? { character: speaker } : {}),
                  engine: "kokoro",
                })) as { output?: string };
                if (spoken?.output && existsSync(spoken.output)) {
                  sc.narration_path = spoken.output;
                }
              } catch (err) {
                state.log.push(`Kokoro narration skipped for ${sc.id}: ${err instanceof Error ? err.message : String(err)}`);
              }
            }
            sceneIdx++;
          }
        }
        saveFeature(dir, mAfterShoot);
      }
      if (this.isAborted(state.id)) return;

      // 6. Hierarchical assembly (scene -> act -> master)
      this.pushStep(state, "assemble", 6, 90, "Assembling scenes → acts → chaptered master MP4…");
      const mAsm = loadFeature(dir);
      if (!mAsm) throw new Error(`Feature bible missing in ${dir}`);
      const removeWatermark = !req.offline && req.mode !== "free_animatic";
      for (const act of mAsm.acts) {
        for (const sc of act.scenes) {
          if (this.isAborted(state.id)) return;
          if (sc.shots.every((sh) => sh.clip_path && existsSync(sh.clip_path))) {
            await core.feature_assemble({
              project,
              scope: "scene",
              scene_id: sc.id,
              duck_music: true,
              loudness: -14,
              remove_watermark: removeWatermark,
            });
          }
        }
        const mCheck = loadFeature(dir);
        const curAct = mCheck?.acts.find((a) => a.id === act.id);
        if (curAct?.scenes.every((s) => s.assembled_path && existsSync(s.assembled_path))) {
          await core.feature_assemble({ project, scope: "act", act_id: act.id, dip_seconds: 0.35 });
        }
      }
      const masterRes = (await core.feature_assemble({
        project,
        scope: "master",
        title_card: { text: `${state.title.toUpperCase()}\nFlow MCP`, seconds: 2.5 },
        include_intertitles: true,
        end_card: { text: `${state.title.toUpperCase()}\nFin`, seconds: 2.5 },
        dip_seconds: 0.45,
        loudness: -14,
      })) as { output?: string; duration?: number };
      state.master_path = masterRes.output;
      state.log.push(`Master assembled (${Math.round(masterRes.duration ?? 0)}s): ${masterRes.output}`);
      this.save();
      if (this.isAborted(state.id)) return;

      // 7. Optional auto captions
      if (req.add_captions && state.master_path && existsSync(state.master_path)) {
        this.pushStep(state, "captions", 7, 96, "Generating local Whisper transcript & stylized captions…");
        try {
          const cap = (await core.captions({ video: state.master_path, project, language: "en", style: "bold" })) as {
            output?: string;
            srt?: string;
          };
          state.captioned_path = cap.output;
          state.srt_path = cap.srt;
          state.log.push(`Captioned master ready: ${cap.output}`);
        } catch (err) {
          state.log.push(`Auto captions skipped: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      state.status = "done";
      state.step = "done";
      state.step_index = state.total_steps;
      state.percent = 100;
      state.finished_at = new Date().toISOString();
      state.updated_at = state.finished_at;
      state.log.push("Auto Film complete!");
      this.save();
    } catch (err) {
      if (!this.isAborted(state.id)) {
        state.status = "failed";
        state.step = "failed";
        state.error = err instanceof Error ? err.message : String(err);
        state.finished_at = new Date().toISOString();
        state.updated_at = state.finished_at;
        state.log.push(`Failed: ${state.error}`);
        this.save();
      }
    } finally {
      if (this.activeId === state.id) this.activeId = null;
      this.cancelled.delete(state.id);
    }
  }
}
