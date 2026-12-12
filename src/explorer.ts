export interface ShotAngle {
  id: string;
  name: string;
  short: string;
  lens: string;
  group: "coverage" | "dialogue" | "dramatic" | "detail";
  prompt: string;
}

export const SHOT_ANGLES: ShotAngle[] = [
  {
    id: "establishing",
    name: "Establishing Wide",
    short: "Wide 24mm",
    lens: "24mm",
    group: "coverage",
    prompt: "Ultra-wide establishing shot pulling far back on a 24mm anamorphic lens, revealing the full environment geometry, atmospheric depth, and spatial scale around the subject.",
  },
  {
    id: "full-body",
    name: "Full Body / Master",
    short: "Full 35mm",
    lens: "35mm",
    group: "coverage",
    prompt: "Full-body master shot framed head to toe on a 35mm cinema lens at eye level, balanced negative space showing stance, silhouette, and ground contact.",
  },
  {
    id: "medium",
    name: "Medium Shot",
    short: "Medium 50mm",
    lens: "50mm",
    group: "coverage",
    prompt: "Classic waist-up medium shot on a 50mm prime lens at eye level, clean cinematic framing balancing expression, hand gestures, and surrounding context.",
  },
  {
    id: "medium-close",
    name: "Medium Close-Up",
    short: "MCU 85mm",
    lens: "85mm",
    group: "dialogue",
    prompt: "Chest-up medium close-up on an 85mm portrait lens with soft foreground/background falloff, emphasizing subtle facial expression and eye-line tension.",
  },
  {
    id: "close-up",
    name: "Close-Up",
    short: "CU 85mm",
    lens: "85mm",
    group: "dialogue",
    prompt: "Intimate head-and-shoulders close-up on an 85mm lens with shallow depth of field, sharp catchlights in the eyes and cinematic rim separation.",
  },
  {
    id: "extreme-close",
    name: "Extreme Close-Up",
    short: "ECU 100mm",
    lens: "100mm",
    group: "dramatic",
    prompt: "Tight extreme close-up on a 100mm macro lens isolating the eyes or key expressive feature, razor-thin focus plane, palpable skin and material micro-texture.",
  },
  {
    id: "over-shoulder",
    name: "Over-the-Shoulder",
    short: "OTS 50mm",
    lens: "50mm",
    group: "dialogue",
    prompt: "Over-the-shoulder perspective framed past an out-of-focus foreground shoulder/silhouette into the subject's sightline on a 50mm lens, classic dialogue depth.",
  },
  {
    id: "three-quarter",
    name: "3/4 Hero Angle",
    short: "3/4 50mm",
    lens: "50mm",
    group: "coverage",
    prompt: "Slightly low 3/4 oblique front-side hero angle on a 50mm lens, sculpting facial planes and costume contours with dimensional key and rim lighting.",
  },
  {
    id: "side-profile",
    name: "Side Profile",
    short: "Profile 85mm",
    lens: "85mm",
    group: "dialogue",
    prompt: "Strict 90-degree lateral side profile shot on an 85mm lens, crisp jawline silhouette and clean atmospheric backdrop separation.",
  },
  {
    id: "rear-follow",
    name: "Rear Follow",
    short: "Rear 35mm",
    lens: "35mm",
    group: "dramatic",
    prompt: "Rear third-person follow angle directly behind the subject's shoulders on a 35mm lens, looking forward into the scene along their path of motion.",
  },
  {
    id: "birds-eye",
    name: "Bird's-Eye Overhead",
    short: "Bird's-Eye",
    lens: "24mm",
    group: "dramatic",
    prompt: "High bird's-eye overhead camera looking steeply down (~75-90 degrees) on a 24mm lens, flattening floor geometry and isolating the subject in space.",
  },
  {
    id: "worms-eye",
    name: "Low-Angle Worm's-Eye",
    short: "Worm's-Eye",
    lens: "24mm",
    group: "dramatic",
    prompt: "Dramatic ground-level worm's-eye low angle tilted upward on a 24mm wide lens, giving the subject towering vertical presence against ceilings or sky.",
  },
  {
    id: "dutch-angle",
    name: "Dutch Canted Angle",
    short: "Dutch 35mm",
    lens: "35mm",
    group: "dramatic",
    prompt: "Tilted 15-degree Dutch canted horizon on a 35mm lens, creating off-balance psychological tension and diagonal energy across the frame.",
  },
  {
    id: "macro-detail",
    name: "Insert / Prop Macro",
    short: "Macro 100mm",
    lens: "100mm",
    group: "detail",
    prompt: "Close insert macro shot on a 100mm lens focusing tightly on the subject's hands, costume detail, or signature prop/object in use, creamy bokeh background.",
  },
];

export interface ShotPack {
  id: "coverage" | "dialogue" | "dramatic" | "turnaround" | "director12";
  name: string;
  description: string;
  angles: string[];
}

export const SHOT_PACKS: Record<ShotPack["id"], ShotPack> = {
  coverage: {
    id: "coverage",
    name: "Scene Coverage (6)",
    description: "Standard master-to-insert film coverage: wide, full body, medium, close-up, OTS, macro insert.",
    angles: ["establishing", "full-body", "medium", "close-up", "over-shoulder", "macro-detail"],
  },
  dialogue: {
    id: "dialogue",
    name: "Dialogue & Eyeline (4)",
    description: "Reverse-ready conversation angles: medium close-up, close-up, OTS, side profile.",
    angles: ["medium-close", "close-up", "over-shoulder", "side-profile"],
  },
  dramatic: {
    id: "dramatic",
    name: "Action & Suspense (5)",
    description: "Dynamic cinema perspectives: worm's-eye, bird's-eye, Dutch canted, rear follow, ECU.",
    angles: ["worms-eye", "birds-eye", "dutch-angle", "rear-follow", "extreme-close"],
  },
  turnaround: {
    id: "turnaround",
    name: "Character Turnaround (4)",
    description: "Consistent multi-view character/asset sheet: full body, 3/4 hero, side profile, rear follow.",
    angles: ["full-body", "three-quarter", "side-profile", "rear-follow"],
  },
  director12: {
    id: "director12",
    name: "Director Master Sheet (12)",
    description: "Complete 12-angle studio lookbook covering wide, portrait, action, overhead, and insert views.",
    angles: [
      "establishing",
      "full-body",
      "three-quarter",
      "medium",
      "medium-close",
      "close-up",
      "extreme-close",
      "over-shoulder",
      "side-profile",
      "rear-follow",
      "birds-eye",
      "worms-eye",
    ],
  },
};

const ANGLE_BY_ID = new Map(SHOT_ANGLES.map((a) => [a.id, a]));

export function resolveAngles(opts: {
  angles?: string[];
  pack?: string;
  custom_angles?: string[];
}): ShotAngle[] {
  const custom = (opts.custom_angles ?? []).map((text, idx) => {
    const clean = text.trim();
    return {
      id: `custom-${idx + 1}`,
      name: `Custom Angle ${idx + 1}`,
      short: `Custom ${idx + 1}`,
      lens: "custom",
      group: "dramatic" as const,
      prompt: clean.replace(/\.?$/, "."),
    };
  });

  let ids: string[];
  if (opts.angles?.length) {
    ids = opts.angles;
  } else if (opts.pack) {
    const p = SHOT_PACKS[opts.pack as ShotPack["id"]];
    if (!p) throw new Error(`Unknown Shot Explorer pack "${opts.pack}". Valid packs: ${Object.keys(SHOT_PACKS).join(", ")}.`);
    ids = p.angles;
  } else if (custom.length) {
    ids = [];
  } else {
    ids = SHOT_PACKS.coverage.angles;
  }

  const out: ShotAngle[] = [];
  for (const id of ids) {
    const found = ANGLE_BY_ID.get(id);
    if (!found) {
      throw new Error(`Unknown camera angle "${id}". Valid angles: ${SHOT_ANGLES.map((a) => a.id).join(", ")}.`);
    }
    out.push(found);
  }
  return [...out, ...custom];
}

export function buildExplorerPrompt(
  angle: ShotAngle,
  opts: { subject?: string; scene?: string; style?: string; pose: "lock" | "natural"; characterLook?: string },
): string {
  const parts: string[] = [
    `Re-photograph the exact scene and subject from the reference image from a new camera setup — ${angle.name}: ${angle.prompt}`,
    opts.pose === "lock"
      ? "Strictly keep the exact same person/object identity, facial structure, hairstyle, wardrobe, props, color palette, lighting direction, and exact body posture/pose; move ONLY the camera."
      : "Strictly keep the exact same person/object identity, facial structure, hairstyle, wardrobe, props, color palette, and lighting world, while allowing natural posture shifts appropriate to this camera angle.",
  ];
  if (opts.characterLook?.trim()) parts.push(`Subject lock: ${opts.characterLook.trim().replace(/\.?$/, ".")}`);
  if (opts.subject?.trim()) parts.push(`Subject focus: ${opts.subject.trim().replace(/\.?$/, ".")}`);
  if (opts.scene?.trim()) parts.push(`Environment & lighting: ${opts.scene.trim().replace(/\.?$/, ".")}`);
  if (opts.style?.trim()) parts.push(`Visual style: ${opts.style.trim().replace(/\.?$/, ".")}`);
  parts.push("Photoreal cinematic still, no split screen, no collage, no text, no watermarks.");
  return parts.join(" ");
}
