import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_DIR } from "./chrome.js";
import { characterLook, forgetCharacter, rememberCharacter } from "./flow.js";
import type { FeatureCharacter, FeatureManifest } from "./feature.js";

export interface CharacterProfile {
  name: string;
  look?: string;
  never_change?: string[];
  personality?: string;
  voice?: string;
  voice_description?: string;
  voice_style?: string;
  kokoro_voice?: string;
  voice_speed?: number;
  wardrobe_default?: string;
  wardrobes?: Record<string, string>;
  portrait?: string;
  sheet_paths?: string[];
  updated_at: string;
}

export interface ConsistencyIssue {
  severity: "error" | "warn";
  character?: string;
  shot_id?: string;
  message: string;
  fix: string;
}

const PROFILES_FILE = join(HOME_DIR, "character-profiles.json");
const LOOKS_FILE = join(HOME_DIR, "characters.json");

function loadProfilesMap(): Record<string, CharacterProfile> {
  try {
    const raw = JSON.parse(readFileSync(PROFILES_FILE, "utf8")) as Record<string, CharacterProfile>;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveProfilesMap(map: Record<string, CharacterProfile>): void {
  mkdirSync(HOME_DIR, { recursive: true });
  const tmp = `${PROFILES_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(map, null, 2), "utf8");
  renameSync(tmp, PROFILES_FILE);
}

function loadLegacyLooks(): Record<string, string> {
  try {
    const raw = JSON.parse(readFileSync(LOOKS_FILE, "utf8")) as Record<string, string>;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

const cleanList = (arr?: string[]) =>
  arr ? [...new Set(arr.map((s) => s.trim()).filter(Boolean))] : undefined;

export function listCharacterProfiles(): CharacterProfile[] {
  const map = loadProfilesMap();
  const out = new Map<string, CharacterProfile>();
  for (const [k, v] of Object.entries(map)) {
    if (v?.name) out.set(k.toLowerCase(), v);
  }
  const legacy = loadLegacyLooks();
  for (const [k, look] of Object.entries(legacy)) {
    const key = k.toLowerCase();
    if (!out.has(key) && look?.trim()) {
      out.set(key, {
        name: k,
        look: look.trim(),
        updated_at: new Date(0).toISOString(),
      });
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function getCharacterProfile(name: string): CharacterProfile | undefined {
  const key = name.trim().toLowerCase();
  if (!key) return undefined;
  const found = loadProfilesMap()[key];
  if (found) return found;
  const legacyLook = characterLook(name);
  return legacyLook ? { name: name.trim(), look: legacyLook, updated_at: new Date(0).toISOString() } : undefined;
}

export function saveCharacterProfile(input: Partial<CharacterProfile> & { name: string }): CharacterProfile {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Character name cannot be empty.");
  const key = cleanName.toLowerCase();
  const map = loadProfilesMap();
  const prev = map[key];

  const mergedWardrobes =
    prev?.wardrobes || input.wardrobes
      ? { ...(prev?.wardrobes ?? {}), ...(input.wardrobes ?? {}) }
      : undefined;

  const next: CharacterProfile = {
    ...(prev ?? {}),
    ...input,
    name: cleanName,
    ...(mergedWardrobes ? { wardrobes: mergedWardrobes } : {}),
    never_change: input.never_change !== undefined ? cleanList(input.never_change) : prev?.never_change,
    sheet_paths: input.sheet_paths !== undefined ? cleanList(input.sheet_paths) : prev?.sheet_paths,
    updated_at: new Date().toISOString(),
  };

  for (const k of Object.keys(next) as (keyof CharacterProfile)[]) {
    if (next[k] === undefined) delete next[k];
  }

  map[key] = next;
  saveProfilesMap(map);
  if (next.look?.trim()) rememberCharacter(cleanName, next.look);
  return next;
}

export function deleteCharacterProfile(name: string): boolean {
  const key = name.trim().toLowerCase();
  const map = loadProfilesMap();
  const existed = key in map;
  if (existed) {
    delete map[key];
    saveProfilesMap(map);
  }
  forgetCharacter(name);
  return existed;
}

export function buildIdentityAnchors(names: string[], featureChars?: FeatureCharacter[]): string {
  const items: string[] = [];
  const seenNames = new Set<string>();
  for (const rawName of names) {
    const clean = rawName.trim();
    const key = clean.toLowerCase();
    if (!key || seenNames.has(key)) continue;
    seenNames.add(key);

    const prof = getCharacterProfile(clean);
    const feat = featureChars?.find((c) => c.name.toLowerCase() === key);
    const anchors = cleanList([...(prof?.never_change ?? []), ...(feat?.never_change ?? [])]);
    if (anchors?.length) {
      items.push(`${feat?.name ?? prof?.name ?? clean}: ${anchors.join(", ")}`);
    }
  }
  if (!items.length) return "";
  return `NEVER-CHANGE ANCHORS — ${items.join("; ")}. Keep these exact details identical in every frame.`;
}

export function buildCharacterVoiceLock(
  names: string[],
  opts?: { featureChars?: FeatureCharacter[]; voiceMeta?: { name: string; description: string }[] },
): string {
  const metaMap = new Map((opts?.voiceMeta ?? []).map((v) => [v.name.toLowerCase(), v.description]));
  const specs: string[] = [];
  const seenNames = new Set<string>();

  for (const rawName of names) {
    const clean = rawName.trim();
    const key = clean.toLowerCase();
    if (!key || seenNames.has(key)) continue;
    seenNames.add(key);

    const prof = getCharacterProfile(clean);
    const feat = opts?.featureChars?.find((c) => c.name.toLowerCase() === key);
    const displayName = feat?.name ?? prof?.name ?? clean;
    const voice = feat?.voice ?? prof?.voice;
    const desc = feat?.voice_description ?? prof?.voice_description;
    const style = feat?.voice_style ?? prof?.voice_style;

    if (!voice && !desc && !style) continue;

    const pieces: string[] = [];
    if (desc?.trim()) pieces.push(desc.trim().replace(/\.$/, ""));
    if (voice?.trim()) {
      const hint = metaMap.get(voice.trim().toLowerCase());
      pieces.push(hint ? `${voice.trim()} timbre (${hint})` : `${voice.trim()} voice profile`);
    }
    if (style?.trim()) pieces.push(`delivery: ${style.trim().replace(/\.$/, "")}`);
    specs.push(`${displayName} speaks with ${pieces.join("; ")}`);
  }

  if (!specs.length) return "";
  const multi =
    specs.length >= 2 ? " Keep each speaker's voice clearly distinct and never swap voices between characters." : "";
  return `VOICE & SPEECH LOCK — ${specs.join(". ")}.${multi}`;
}

export function auditCharacterConsistency(opts: {
  profiles?: CharacterProfile[];
  feature?: FeatureManifest;
}): {
  ok: boolean;
  score: number;
  issues: ConsistencyIssue[];
  summary: string;
} {
  const profiles = opts.profiles ?? listCharacterProfiles();
  const feature = opts.feature;
  const issues: ConsistencyIssue[] = [];

  type MergedEntry = {
    name: string;
    look?: string;
    voice?: string;
    voice_description?: string;
    kokoro_voice?: string;
    never_change?: string[];
    portrait?: string;
    flow_asset?: string;
    sheet_paths?: string[];
    shotCount: number;
    hasStartFrameShot: string[];
    hasDialogueShot: string[];
  };

  const merged = new Map<string, MergedEntry>();
  for (const p of profiles) {
    merged.set(p.name.toLowerCase(), {
      name: p.name,
      look: p.look,
      voice: p.voice,
      voice_description: p.voice_description,
      kokoro_voice: p.kokoro_voice,
      never_change: p.never_change,
      portrait: p.portrait,
      sheet_paths: p.sheet_paths,
      shotCount: 0,
      hasStartFrameShot: [],
      hasDialogueShot: [],
    });
  }

  if (feature) {
    for (const c of feature.characters) {
      const key = c.name.toLowerCase();
      const cur = merged.get(key) ?? { name: c.name, shotCount: 0, hasStartFrameShot: [], hasDialogueShot: [] };
      merged.set(key, {
        ...cur,
        name: c.name,
        look: c.look ?? cur.look,
        voice: c.voice ?? cur.voice,
        voice_description: c.voice_description ?? cur.voice_description,
        kokoro_voice: c.kokoro_voice ?? cur.kokoro_voice,
        never_change: cleanList([...(cur.never_change ?? []), ...(c.never_change ?? [])]),
        portrait: c.portrait ?? cur.portrait,
        flow_asset: c.flow_asset ?? cur.flow_asset,
        sheet_paths: cleanList([...(cur.sheet_paths ?? []), ...(c.sheet_paths ?? [])]),
      });
    }

    for (const act of feature.acts) {
      for (const sc of act.scenes) {
        for (const sh of sc.shots) {
          const usesFrame = Boolean(sh.keyframe_path || sh.chain_previous);
          const hasSpeech = Boolean(sh.dialogue?.trim() || /["“”]/.test(sh.prompt));
          for (const chName of sh.characters ?? []) {
            const key = chName.toLowerCase();
            const cur = merged.get(key) ?? { name: chName, shotCount: 0, hasStartFrameShot: [], hasDialogueShot: [] };
            cur.shotCount++;
            if (usesFrame) cur.hasStartFrameShot.push(sh.id);
            if (hasSpeech) cur.hasDialogueShot.push(sh.id);
            merged.set(key, cur);
          }
        }
      }
    }
  }

  // 1) Duplicate voice assignments across characters
  const flowVoiceOwners = new Map<string, string[]>();
  const kokoroVoiceOwners = new Map<string, string[]>();
  for (const ch of merged.values()) {
    if (ch.voice?.trim()) {
      const k = ch.voice.trim().toLowerCase();
      flowVoiceOwners.set(k, [...(flowVoiceOwners.get(k) ?? []), ch.name]);
    }
    if (ch.kokoro_voice?.trim()) {
      const k = ch.kokoro_voice.trim().toLowerCase();
      kokoroVoiceOwners.set(k, [...(kokoroVoiceOwners.get(k) ?? []), ch.name]);
    }
  }
  for (const [voice, owners] of flowVoiceOwners.entries()) {
    if (owners.length >= 2) {
      issues.push({
        severity: "warn",
        character: owners.join(", "),
        message: `Flow/Gemini voice "${voice}" is shared by multiple characters (${owners.join(", ")}), risking speaker confusion in dialogue scenes.`,
        fix: `Assign distinct voice / voice_description values via flow_character_profile or feature_plan.`,
      });
    }
  }
  for (const [voice, owners] of kokoroVoiceOwners.entries()) {
    if (owners.length >= 2) {
      issues.push({
        severity: "warn",
        character: owners.join(", "),
        message: `Kokoro voice "${voice}" is shared by multiple characters (${owners.join(", ")}), making ADR narration indistinguishable.`,
        fix: `Assign distinct kokoro_voice IDs via flow_character_profile.`,
      });
    }
  }

  // 2-6) Per-character visual & vocal lock checks
  for (const ch of merged.values()) {
    if (!ch.look?.trim()) {
      const hasStart = ch.hasStartFrameShot.length > 0;
      issues.push({
        severity: hasStart ? "error" : "warn",
        character: ch.name,
        shot_id: ch.hasStartFrameShot[0],
        message: hasStart
          ? `${ch.name} has no \`look\` description but appears in frame-based/chained shot(s) (${ch.hasStartFrameShot.join(", ")}), where Flow drops character reference chips.`
          : `${ch.name} has no text \`look\` description saved for CHARACTER LOCK.`,
        fix: `Save \`look\` on ${ch.name} via flow_character_profile or feature_plan.`,
      });
    }

    const portraitOk = Boolean(ch.portrait && existsSync(ch.portrait));
    if (!ch.flow_asset && !portraitOk) {
      issues.push({
        severity: "warn",
        character: ch.name,
        message: `${ch.name} has no linked Flow character (\`flow_asset\`) or local portrait image on disk.`,
        fix: `Run phase='cast' (0 cr) or save a local \`portrait\` via flow_character_profile.`,
      });
    }

    if (ch.hasDialogueShot.length && !ch.voice?.trim() && !ch.voice_description?.trim()) {
      issues.push({
        severity: "warn",
        character: ch.name,
        shot_id: ch.hasDialogueShot[0],
        message: `${ch.name} speaks in shot(s) (${ch.hasDialogueShot.join(", ")}) with neither \`voice\` nor \`voice_description\` locked.`,
        fix: `Set \`voice\` and \`voice_description\` via flow_character_profile so video shots lock their vocal timbre.`,
      });
    }

    if (!ch.sheet_paths?.length && (ch.shotCount >= 2 || (!feature && profiles.some((p) => p.name.toLowerCase() === ch.name.toLowerCase())))) {
      issues.push({
        severity: "warn",
        character: ch.name,
        message: `${ch.name} has no multi-angle turnaround sheet (\`sheet_paths\`) yet.`,
        fix: `Run flow_character_sheet({ name: "${ch.name}" }) (0 cr) to lock front, 3/4, profile, and rear views.`,
      });
    }

    if (ch.shotCount >= 3 && !ch.never_change?.length) {
      issues.push({
        severity: "warn",
        character: ch.name,
        message: `${ch.name} appears in ${ch.shotCount} shots without \`never_change\` identity anchors.`,
        fix: `Add 2-4 visual anchors (e.g. ["scar on left brow", "brass watch"]) via flow_character_profile.`,
      });
    }
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warns = issues.filter((i) => i.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - errors * 20 - warns * 8));
  const summary =
    issues.length === 0
      ? `All ${merged.size} character(s) pass visual & voice consistency checks (100/100).`
      : `Consistency score ${score}/100 across ${merged.size} character(s): ${errors} error(s), ${warns} warning(s).`;

  return { ok: errors === 0, score, issues, summary };
}
