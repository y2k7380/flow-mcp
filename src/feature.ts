import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { buildCharacterVoiceLock, buildIdentityAnchors, getCharacterProfile } from "./characters.js";
import type { Job } from "./queue.js";

export type FeatureShotStatus =
  | "planned"
  | "keyframe_queued"
  | "keyframe_done"
  | "video_queued"
  | "done"
  | "approved"
  | "failed";

export interface FeatureCharacter {
  name: string;
  look?: string;
  never_change?: string[];
  flow_asset?: string;
  portrait?: string;
  personality?: string;
  voice?: string;
  voice_description?: string;
  voice_style?: string;
  kokoro_voice?: string;
  voice_speed?: number;
  aspect_ratio?: "3:4" | "1:1" | "9:16" | "16:9" | "4:3";
  wardrobes?: Record<string, string>;
  sheet_paths?: string[];
}

export interface FeatureExtension {
  prompt: string;
  seconds: number;
  job_id?: string;
  credits_spent?: number;
}

export interface FeatureLocation {
  name: string;
  description: string;
  lighting?: string;
  reference_image?: string;
  location_job_id?: string;
}

export interface FeatureShot {
  id: string;
  prompt: string;
  dialogue?: string;
  duration?: number;
  model?: string;
  resolution?: "360p" | "720p";
  characters?: string[];
  outfit?: string;
  wardrobe_key?: string;
  technique?: string;
  on_screen_text?: boolean;
  chain_previous?: boolean;
  reference_images?: string[];
  status?: FeatureShotStatus;
  keyframe_path?: string;
  keyframe_job_id?: string;
  end_keyframe_prompt?: string;
  end_keyframe_path?: string;
  end_keyframe_job_id?: string;
  extensions?: FeatureExtension[];
  continuation_mode?: "frame" | "agent_exact" | "agent_likeness";
  clip_path?: string;
  clip_resolution?: "360p" | "720p";
  draft_clip_path?: string;
  flow_title?: string;
  upscaled_1080p?: boolean;
  video_job_id?: string;
  base_credits_spent?: number;
  credits_spent?: number;
  notes?: string;
}

export interface FeatureScene {
  id: string;
  title: string;
  location?: string;
  time_of_day?: string;
  summary?: string;
  wardrobe?: Record<string, string>;
  narration_path?: string;
  music_path?: string;
  music_volume?: number;
  status?: "planned" | "assembled";
  assembled_path?: string;
  stale?: boolean;
  shots: FeatureShot[];
}

export interface FeatureAct {
  id: string;
  title: string;
  summary?: string;
  intertitle?: string;
  music_path?: string;
  assembled_path?: string;
  scene_chapters?: { title: string; offset: number; duration: number }[];
  stale?: boolean;
  scenes: FeatureScene[];
}

export interface FeatureManifest {
  version: 1;
  project: string;
  title: string;
  logline?: string;
  visual_style?: string;
  aspect_ratio: "16:9" | "9:16";
  keyframe_aspect_ratio?: string;
  default_model: string;
  default_resolution: "360p" | "720p";
  poster_prompt?: string;
  poster_path?: string;
  poster_job_id?: string;
  flow_project_id?: string;
  flow_project_url?: string;
  flow_project_title?: string;
  created_at: string;
  updated_at: string;
  characters: FeatureCharacter[];
  locations: FeatureLocation[];
  acts: FeatureAct[];
  master_path?: string;
  master_stale?: boolean;
}

export interface FeaturePlanInput {
  project: string;
  title?: string;
  logline?: string;
  visual_style?: string;
  aspect_ratio?: "16:9" | "9:16";
  keyframe_aspect_ratio?: string;
  default_model?: string;
  default_resolution?: "360p" | "720p";
  poster_prompt?: string;
  flow_project_id?: string;
  flow_project_url?: string;
  flow_project_title?: string;
  characters?: FeatureCharacter[];
  locations?: FeatureLocation[];
  acts?: FeatureAct[];
  reset_shot_ids?: string[];
}

export interface FeatureEstimate {
  total_acts: number;
  total_scenes: number;
  total_shots: number;
  total_extensions: number;
  estimated_seconds: number;
  estimated_minutes: number;
  draft_360p_credits: number;
  final_720p_credits: number;
  potential_extend_savings: number;
  credits_spent: number;
  remaining_draft_credits: number;
  remaining_final_credits: number;
  estimated_days: {
    free_draft: number;
    free_final: number;
    pro_final: number;
    ultra_final: number;
  };
}

export const safeId = (id: string): string => id.replace(/[^\w.-]+/g, "_");
export const featurePath = (dir: string): string => join(dir, "feature.json");

export function loadFeature(dir: string): FeatureManifest | null {
  const path = featurePath(dir);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as FeatureManifest;
}

export function saveFeature(dir: string, m: FeatureManifest): void {
  mkdirSync(dir, { recursive: true });
  m.updated_at = new Date().toISOString();
  const target = featurePath(dir);
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(m, null, 2), "utf8");
  renameSync(tmp, target);
}

export function listFeatureProjects(outputRoot: string): {
  project: string;
  title: string;
  acts: number;
  scenes: number;
  shots: number;
  done_shots: number;
  updated_at: string;
  flow_project_url?: string;
  master_path?: string;
}[] {
  if (!existsSync(outputRoot)) return [];
  const out: {
    project: string;
    title: string;
    acts: number;
    scenes: number;
    shots: number;
    done_shots: number;
    updated_at: string;
    flow_project_url?: string;
    master_path?: string;
  }[] = [];
  for (const entry of readdirSync(outputRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(outputRoot, entry.name);
    if (!existsSync(featurePath(dir))) continue;
    try {
      const m = loadFeature(dir);
      if (!m) continue;
      let scenes = 0;
      let shots = 0;
      let done_shots = 0;
      for (const act of m.acts) {
        scenes += act.scenes.length;
        for (const sc of act.scenes) {
          shots += sc.shots.length;
          done_shots += sc.shots.filter((sh) => sh.clip_path && existsSync(sh.clip_path)).length;
        }
      }
      out.push({
        project: m.project,
        title: m.title,
        acts: m.acts.length,
        scenes,
        shots,
        done_shots,
        updated_at: m.updated_at,
        ...(m.flow_project_url ? { flow_project_url: m.flow_project_url } : {}),
        ...(m.master_path && existsSync(m.master_path) ? { master_path: m.master_path } : {}),
      });
    } catch {
      // Skip unreadable manifests.
    }
  }
  return out.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function mergeFeaturePlan(existing: FeatureManifest | null, input: FeaturePlanInput): FeatureManifest {
  const now = new Date().toISOString();
  const base: FeatureManifest = existing
    ? structuredClone(existing)
    : {
        version: 1,
        project: input.project,
        title: input.title ?? input.project,
        aspect_ratio: input.aspect_ratio ?? "16:9",
        default_model: input.default_model ?? "Omni 1.2 Flash",
        default_resolution: input.default_resolution ?? "360p",
        created_at: now,
        updated_at: now,
        characters: [],
        locations: [],
        acts: [],
      };

  if (input.title !== undefined) base.title = input.title;
  if (input.logline !== undefined) base.logline = input.logline;
  if (input.visual_style !== undefined) base.visual_style = input.visual_style;
  if (input.aspect_ratio !== undefined) base.aspect_ratio = input.aspect_ratio;
  if (input.keyframe_aspect_ratio !== undefined) base.keyframe_aspect_ratio = input.keyframe_aspect_ratio;
  if (input.default_model !== undefined) base.default_model = input.default_model;
  if (input.default_resolution !== undefined) base.default_resolution = input.default_resolution;
  if (input.poster_prompt !== undefined) base.poster_prompt = input.poster_prompt;
  if (input.flow_project_id !== undefined) base.flow_project_id = input.flow_project_id;
  if (input.flow_project_url !== undefined) base.flow_project_url = input.flow_project_url;
  if (input.flow_project_title !== undefined) base.flow_project_title = input.flow_project_title;

  for (const ch of input.characters ?? []) {
    const idx = base.characters.findIndex((c) => c.name.toLowerCase() === ch.name.toLowerCase());
    if (idx < 0) {
      base.characters.push({ ...ch });
    } else {
      const prev = base.characters[idx];
      base.characters[idx] = {
        ...prev,
        ...ch,
        wardrobes: { ...(prev.wardrobes ?? {}), ...(ch.wardrobes ?? {}) },
      };
    }
  }

  for (const loc of input.locations ?? []) {
    const idx = base.locations.findIndex((l) => l.name.toLowerCase() === loc.name.toLowerCase());
    if (idx < 0) {
      base.locations.push({ ...loc });
    } else {
      const prev = base.locations[idx];
      base.locations[idx] = {
        ...prev,
        ...loc,
        reference_image: loc.reference_image ?? prev.reference_image,
        location_job_id: loc.location_job_id ?? prev.location_job_id,
      };
    }
  }

  const resetSet = new Set(input.reset_shot_ids ?? []);

  for (const act of input.acts ?? []) {
    const actIdx = base.acts.findIndex((a) => a.id === act.id);
    if (actIdx < 0) {
      base.acts.push({
        ...act,
        scenes: act.scenes.map((sc) => ({
          ...sc,
          status: sc.status ?? "planned",
          shots: sc.shots.map((sh) => ({ ...sh, status: sh.status ?? (sh.clip_path ? "done" : "planned") })),
        })),
      });
      continue;
    }
    const prevAct = base.acts[actIdx];
    prevAct.title = act.title;
    if (act.summary !== undefined) prevAct.summary = act.summary;
    if (act.intertitle !== undefined) prevAct.intertitle = act.intertitle;
    if (act.music_path !== undefined) prevAct.music_path = act.music_path;
    if (act.assembled_path !== undefined) prevAct.assembled_path = act.assembled_path;

    for (const sc of act.scenes) {
      const scIdx = prevAct.scenes.findIndex((s) => s.id === sc.id);
      if (scIdx < 0) {
        prevAct.scenes.push({
          ...sc,
          status: sc.status ?? "planned",
          shots: sc.shots.map((sh) => ({ ...sh, status: sh.status ?? (sh.clip_path ? "done" : "planned") })),
        });
        continue;
      }
      const prevSc = prevAct.scenes[scIdx];
      prevSc.title = sc.title;
      if (sc.location !== undefined) prevSc.location = sc.location;
      if (sc.time_of_day !== undefined) prevSc.time_of_day = sc.time_of_day;
      if (sc.summary !== undefined) prevSc.summary = sc.summary;
      if (sc.wardrobe !== undefined) prevSc.wardrobe = { ...(prevSc.wardrobe ?? {}), ...sc.wardrobe };
      if (sc.narration_path !== undefined) prevSc.narration_path = sc.narration_path;
      if (sc.music_path !== undefined) prevSc.music_path = sc.music_path;
      if (sc.music_volume !== undefined) prevSc.music_volume = sc.music_volume;
      if (sc.assembled_path !== undefined) prevSc.assembled_path = sc.assembled_path;
      if (sc.status !== undefined) prevSc.status = sc.status;

      for (const sh of sc.shots) {
        const shIdx = prevSc.shots.findIndex((x) => x.id === sh.id);
        if (shIdx < 0) {
          prevSc.shots.push({ ...sh, status: sh.status ?? (sh.clip_path ? "done" : "planned") });
          continue;
        }
        const prevSh = prevSc.shots[shIdx];
        if (resetSet.has(sh.id)) {
          prevSc.shots[shIdx] = { ...sh, status: sh.status ?? "planned" };
        } else {
          const mergedExts = (sh.extensions ?? prevSh.extensions)?.map((ext, idx) => {
            const prevExt = prevSh.extensions?.[idx];
            if (prevExt && prevExt.prompt === ext.prompt && prevExt.seconds === ext.seconds) {
              return { ...prevExt, ...ext, job_id: ext.job_id ?? prevExt.job_id, credits_spent: ext.credits_spent ?? prevExt.credits_spent };
            }
            return ext;
          });
          prevSc.shots[shIdx] = {
            ...prevSh,
            ...sh,
            extensions: mergedExts,
            status: sh.status ?? prevSh.status ?? "planned",
            keyframe_path: sh.keyframe_path ?? prevSh.keyframe_path,
            keyframe_job_id: sh.keyframe_job_id ?? prevSh.keyframe_job_id,
            end_keyframe_path: sh.end_keyframe_path ?? prevSh.end_keyframe_path,
            end_keyframe_job_id: sh.end_keyframe_job_id ?? prevSh.end_keyframe_job_id,
            clip_path: sh.clip_path ?? prevSh.clip_path,
            clip_resolution: sh.clip_resolution ?? prevSh.clip_resolution ?? (sh.clip_path ? sh.resolution : undefined),
            draft_clip_path: sh.draft_clip_path ?? prevSh.draft_clip_path,
            flow_title: sh.flow_title ?? prevSh.flow_title,
            upscaled_1080p: sh.upscaled_1080p ?? prevSh.upscaled_1080p,
            video_job_id: sh.video_job_id ?? prevSh.video_job_id,
            base_credits_spent: sh.base_credits_spent ?? prevSh.base_credits_spent,
            credits_spent: sh.credits_spent ?? prevSh.credits_spent,
          };
        }
      }
    }
  }

  for (const act of base.acts) {
    for (const sc of act.scenes) {
      for (const sh of sc.shots) {
        if (resetSet.has(sh.id)) {
          sh.status = "planned";
          delete sh.keyframe_path;
          delete sh.keyframe_job_id;
          delete sh.end_keyframe_path;
          delete sh.end_keyframe_job_id;
          delete sh.clip_path;
          delete sh.clip_resolution;
          delete sh.draft_clip_path;
          delete sh.flow_title;
          delete sh.upscaled_1080p;
          delete sh.video_job_id;
          delete sh.base_credits_spent;
          delete sh.credits_spent;
          sh.extensions?.forEach((ext) => { delete ext.job_id; delete ext.credits_spent; });
          if (sc.assembled_path) sc.stale = true;
          if (act.assembled_path) act.stale = true;
          if (base.master_path) base.master_stale = true;
        }
      }
    }
  }

  return base;
}

export function estimateShotCredits(model: string, resolution: "360p" | "720p", durationSec: number): number {
  if (/veo/i.test(model)) return 10;
  const d = Math.max(3, Math.min(15, Math.round(durationSec)));
  if (resolution === "360p") return d <= 10 ? d : 10 + 2 * (d - 10);
  return d <= 10 ? 3 * d : 30 + 6 * (d - 10);
}

export function estimateExtensionCredits(resolution: "360p" | "720p", seconds: number): number {
  const s = Math.max(3, Math.min(10, Math.round(seconds)));
  return resolution === "360p" ? s : 3 * s;
}

export function shotTotalDuration(shot: FeatureShot, defaultModel: string): number {
  const model = shot.model ?? defaultModel;
  const base = /veo/i.test(model) ? 8 : Math.max(3, Math.min(15, shot.duration ?? 8));
  return base + (shot.extensions ?? []).reduce((sum, ext) => sum + Math.max(3, Math.min(10, Math.round(ext.seconds))), 0);
}

export function estimateFeature(m: FeatureManifest): FeatureEstimate {
  let total_scenes = 0;
  let total_shots = 0;
  let total_extensions = 0;
  let estimated_seconds = 0;
  let draft_360p_credits = 0;
  let final_720p_credits = 0;
  let potential_extend_savings = 0;
  let credits_spent = 0;
  let remaining_draft_credits = 0;
  let remaining_final_credits = 0;

  for (const act of m.acts) {
    total_scenes += act.scenes.length;
    for (const sc of act.scenes) {
      for (const sh of sc.shots) {
        total_shots++;
        const model = sh.model ?? m.default_model;
        const dur = /veo/i.test(model) ? 8 : Math.max(3, Math.min(15, sh.duration ?? 8));
        const extSec = (sh.extensions ?? []).reduce((sum, ext) => sum + Math.max(3, Math.min(10, Math.round(ext.seconds))), 0);
        const extDraft = (sh.extensions ?? []).reduce((sum, ext) => sum + estimateExtensionCredits("360p", ext.seconds), 0);
        const extFinal = (sh.extensions ?? []).reduce((sum, ext) => sum + estimateExtensionCredits("720p", ext.seconds), 0);
        total_extensions += sh.extensions?.length ?? 0;
        const dCost = estimateShotCredits(model, "360p", dur) + extDraft;
        const fCost = estimateShotCredits(model, "720p", dur) + extFinal;
        if (!/veo/i.test(model) && dur > 10 && !(sh.extensions?.length)) {
          potential_extend_savings += 3 * (dur - 10);
        }
        estimated_seconds += dur + extSec;
        draft_360p_credits += dCost;
        final_720p_credits += fCost;
        credits_spent += sh.credits_spent ?? 0;
        const hasClip = Boolean(sh.clip_path && existsSync(sh.clip_path)) || sh.status === "done" || sh.status === "approved";
        const hasFinal = Boolean(sh.clip_path && existsSync(sh.clip_path) && (sh.clip_resolution ?? sh.resolution) === "720p") || sh.status === "approved";
        if (!hasClip) remaining_draft_credits += dCost;
        if (!hasFinal) remaining_final_credits += fCost;
      }
    }
  }

  return {
    total_acts: m.acts.length,
    total_scenes,
    total_shots,
    total_extensions,
    estimated_seconds,
    estimated_minutes: Number((estimated_seconds / 60).toFixed(1)),
    draft_360p_credits,
    final_720p_credits,
    potential_extend_savings,
    credits_spent,
    remaining_draft_credits,
    remaining_final_credits,
    estimated_days: {
      free_draft: Math.ceil(remaining_draft_credits / 50),
      free_final: Math.ceil(remaining_final_credits / 50),
      pro_final: Math.ceil(remaining_final_credits / 150),
      ultra_final: Math.ceil(remaining_final_credits / 1000),
    },
  };
}

export function resolveShotOutfit(m: FeatureManifest, scene: FeatureScene, shot: FeatureShot): string | undefined {
  if (shot.outfit?.trim()) return shot.outfit.trim();
  const parts: string[] = [];
  for (const name of shot.characters ?? []) {
    const ch = m.characters.find((c) => c.name.toLowerCase() === name.toLowerCase());
    const key = shot.wardrobe_key ?? scene.wardrobe?.[name];
    if (key) {
      const resolved = ch?.wardrobes?.[key] ?? key;
      parts.push(shot.characters && shot.characters.length > 1 ? `${name}: ${resolved}` : resolved);
    }
  }
  return parts.length ? parts.join("; ") : undefined;
}

export function composeShotPrompt(
  m: FeatureManifest,
  scene: FeatureScene,
  shot: FeatureShot,
  opts: { phase: "keyframe" | "video"; hasStartFrame: boolean },
): { prompt: string; outfit?: string; reference_images: string[] } {
  const parts: string[] = [shot.prompt.trim().replace(/\.?$/, ".")];
  if (shot.dialogue?.trim() && !shot.prompt.includes(shot.dialogue.trim())) {
    parts.push(`Dialogue: "${shot.dialogue.trim().replace(/^["']|["']$/g, "")}".`);
  }
  if (scene.location) {
    const loc = m.locations.find((l) => l.name.toLowerCase() === scene.location!.toLowerCase());
    const desc = [
      loc?.description,
      loc?.lighting,
      scene.time_of_day,
    ].filter(Boolean).join(", ");
    if (desc) parts.push(`Setting (${scene.location}): ${desc}.`);
  }
  if (m.visual_style?.trim()) {
    parts.push(`Visual style: ${m.visual_style.trim().replace(/\.?$/, ".")}`);
  }

  const outfit = resolveShotOutfit(m, scene, shot);
  const refs: string[] = [];
  const pushRef = (r?: string) => {
    if (!r) return;
    if (!r.startsWith("asset:") && !existsSync(r)) return;
    if (!refs.includes(r)) refs.push(r);
  };

  for (const r of shot.reference_images ?? []) pushRef(r);
  for (const charName of shot.characters ?? []) {
    const ch = m.characters.find((c) => c.name.toLowerCase() === charName.toLowerCase());
    if (!ch) continue;
    if (ch.flow_asset) pushRef(ch.flow_asset.startsWith("asset:") ? ch.flow_asset : `asset:${ch.flow_asset}`);
    else if (ch.portrait) pushRef(ch.portrait);
  }
  if (scene.location) {
    const loc = m.locations.find((l) => l.name.toLowerCase() === scene.location!.toLowerCase());
    if (loc?.reference_image) pushRef(loc.reference_image);
  }

  if (opts.phase === "video" && opts.hasStartFrame) {
    // Flow's composer cannot combine frames and reference images, so keep character/wardrobe cues in text when starting from a frame.
    const charNotes = (shot.characters ?? [])
      .map((name) => {
        const ch = m.characters.find((c) => c.name.toLowerCase() === name.toLowerCase());
        const look = ch?.look ?? getCharacterProfile(name)?.look;
        return look ? `${name}: ${look}` : "";
      })
      .filter(Boolean);
    if (charNotes.length) parts.push(`Characters: ${charNotes.join("; ")}.`);
    if (outfit) parts.push(`Wardrobe: ${outfit}.`);
    const anchors = buildIdentityAnchors(shot.characters ?? [], m.characters);
    if (anchors) parts.push(anchors);
    const voiceLock = buildCharacterVoiceLock(shot.characters ?? [], { featureChars: m.characters });
    if (voiceLock) parts.push(voiceLock);
    return { prompt: parts.join(" "), reference_images: [] };
  }

  const anchors = buildIdentityAnchors(shot.characters ?? [], m.characters);
  if (anchors) parts.push(anchors);
  if (opts.phase === "video") {
    const voiceLock = buildCharacterVoiceLock(shot.characters ?? [], { featureChars: m.characters });
    if (voiceLock) parts.push(voiceLock);
  }

  return { prompt: parts.join(" "), outfit, reference_images: refs.slice(0, 3) };
}

export function flowTitleOf(job: Job): string {
  const renamed = job.note?.match(/renamed in Flow to ([^·]+)/)?.[1]?.trim();
  return renamed || `${basename(job.params.output_dir)}-${job.params.file_stem}`;
}

export function syncFeatureFromJobs(dir: string, jobs: Job[]): boolean {
  const m = loadFeature(dir);
  if (!m) return false;
  let changed = false;
  const byId = new Map(jobs.map((j) => [j.id, j]));

  if (m.poster_path && !existsSync(m.poster_path)) {
    delete m.poster_path;
    changed = true;
  }
  const posterJob =
    (m.poster_job_id && byId.get(m.poster_job_id)) ||
    jobs.find((j) => j.params.feature_meta?.phase === "poster");
  if (posterJob?.status === "done" && posterJob.files[0] && m.poster_path !== posterJob.files[0]) {
    m.poster_path = posterJob.files[0];
    m.poster_job_id = posterJob.id;
    changed = true;
  }

  for (const loc of m.locations) {
    const job =
      (loc.location_job_id && byId.get(loc.location_job_id)) ||
      jobs.find((j) => j.params.feature_meta?.phase === "location" && j.params.feature_meta.location_name === loc.name);
    if (job?.status === "done" && job.files[0] && loc.reference_image !== job.files[0]) {
      loc.reference_image = job.files[0];
      loc.location_job_id = job.id;
      changed = true;
    }
  }

  for (const act of m.acts) {
    for (const sc of act.scenes) {
      for (const sh of sc.shots) {
        if (sh.keyframe_path && !existsSync(sh.keyframe_path)) {
          delete sh.keyframe_path;
          if (sh.status === "keyframe_done") sh.status = "planned";
          changed = true;
        }
        if (sh.end_keyframe_path && !existsSync(sh.end_keyframe_path)) {
          delete sh.end_keyframe_path;
          changed = true;
        }
        if (sh.draft_clip_path && !existsSync(sh.draft_clip_path)) {
          delete sh.draft_clip_path;
          changed = true;
        }
        if (sh.clip_path && !existsSync(sh.clip_path)) {
          delete sh.clip_path;
          delete sh.clip_resolution;
          delete sh.upscaled_1080p;
          if (sh.status === "done" || sh.status === "approved") sh.status = sh.keyframe_path ? "keyframe_done" : "planned";
          changed = true;
        }
        const kJob =
          (sh.keyframe_job_id && byId.get(sh.keyframe_job_id)) ||
          jobs.find(
            (j) =>
              j.params.feature_meta?.phase === "keyframe" &&
              (j.params.feature_meta.shot_id === sh.id || j.params.feature_meta.shot_ids?.includes(sh.id)),
          );
        if (kJob) {
          let file: string | undefined;
          if (kJob.params.feature_meta?.shot_ids) {
            const batchIdx = kJob.params.feature_meta.shot_ids.indexOf(sh.id);
            const sceneNum =
              kJob.params.feature_meta.agent_numbers?.[batchIdx] ??
              kJob.params.agent_numbers?.[batchIdx] ??
              (batchIdx >= 0 ? batchIdx + 1 : -1);
            if (sceneNum > 0) {
              const rx = new RegExp(`^scene-0*${sceneNum}(?:-v\\d+)?\\.`, "i");
              file = kJob.files.find((f) => rx.test(basename(f)));
            }
          } else {
            file = kJob.files[0];
          }
          if (kJob.status === "done" && file) {
            if (sh.keyframe_path !== file) { sh.keyframe_path = file; changed = true; }
            if (!sh.clip_path && sh.status !== "keyframe_done" && sh.status !== "video_queued" && sh.status !== "done" && sh.status !== "approved") {
              sh.status = "keyframe_done";
              changed = true;
            }
          } else if (kJob.status === "failed" && sh.status === "keyframe_queued") {
            sh.status = "failed";
            changed = true;
          }
        }
        const ekJob =
          (sh.end_keyframe_job_id && byId.get(sh.end_keyframe_job_id)) ||
          jobs.find((j) => j.params.feature_meta?.phase === "end_keyframe" && j.params.feature_meta.shot_id === sh.id);
        if (ekJob?.status === "done" && ekJob.files[0] && sh.end_keyframe_path !== ekJob.files[0]) {
          sh.end_keyframe_path = ekJob.files[0];
          sh.end_keyframe_job_id = ekJob.id;
          changed = true;
        }
        const vJob =
          (sh.video_job_id && byId.get(sh.video_job_id)) ||
          jobs.find((j) => j.params.feature_meta?.phase === "video" && j.params.feature_meta.shot_id === sh.id);
        if (vJob) {
          if (vJob.status === "done" && vJob.files[0]) {
            const res = vJob.params.feature_meta?.resolution ?? vJob.params.resolution ?? "720p";
            const title = flowTitleOf(vJob);
            if (res === "360p" && sh.draft_clip_path !== vJob.files[0]) {
              sh.draft_clip_path = vJob.files[0];
              changed = true;
            }
            const keepExistingFinal = res === "360p" && sh.clip_resolution === "720p" && sh.clip_path && existsSync(sh.clip_path);
            if (!keepExistingFinal && sh.clip_path !== vJob.files[0]) {
              sh.clip_path = vJob.files[0];
              sh.clip_resolution = res;
              sh.flow_title = title;
              sh.upscaled_1080p = vJob.params.download_quality === "upscaled";
              if (sc.assembled_path) sc.stale = true;
              if (act.assembled_path) act.stale = true;
              if (m.master_path) m.master_stale = true;
              changed = true;
            } else if (!keepExistingFinal && (sh.clip_resolution !== res || sh.flow_title !== title)) {
              sh.clip_resolution = res;
              sh.flow_title = title;
              changed = true;
            }
            if (vJob.credits !== undefined && sh.base_credits_spent !== vJob.credits) {
              sh.base_credits_spent = vJob.credits;
              changed = true;
            }
            if (sh.status !== "done" && sh.status !== "approved") { sh.status = "done"; changed = true; }
          } else if (vJob.status === "failed" && sh.status === "video_queued") {
            sh.status = "failed";
            changed = true;
          }
        }
        for (const [extIdx, ext] of (sh.extensions ?? []).entries()) {
          const eJob =
            (ext.job_id && byId.get(ext.job_id)) ||
            jobs.find((j) => j.params.feature_meta?.phase === "extend" && j.params.feature_meta.shot_id === sh.id && j.params.feature_meta.extension_index === extIdx);
          if (eJob?.status === "done" && eJob.files[0]) {
            if (sh.clip_path !== eJob.files[0]) {
              sh.clip_path = eJob.files[0];
              if (sc.assembled_path) sc.stale = true;
              if (act.assembled_path) act.stale = true;
              if (m.master_path) m.master_stale = true;
              changed = true;
            }
            if (eJob.credits !== undefined && ext.credits_spent !== eJob.credits) {
              ext.credits_spent = eJob.credits;
              changed = true;
            }
          } else if (eJob?.status === "failed" && sh.status !== "approved" && sh.status !== "failed") {
            sh.status = "failed";
            changed = true;
          }
        }
        const restyleJob = jobs.find((j) => j.params.feature_meta?.phase === "restyle" && j.params.feature_meta.shot_id === sh.id && j.status === "done");
        if (restyleJob?.files[0] && sh.clip_path !== restyleJob.files[0]) {
          sh.clip_path = restyleJob.files[0];
          sh.flow_title = flowTitleOf(restyleJob);
          if (sc.assembled_path) sc.stale = true;
          if (act.assembled_path) act.stale = true;
          if (m.master_path) m.master_stale = true;
          changed = true;
        }
        const upscaleJob = jobs.find((j) => j.params.feature_meta?.phase === "upscale" && j.params.feature_meta.shot_id === sh.id && j.status === "done");
        if (upscaleJob?.files[0] && (sh.clip_path !== upscaleJob.files[0] || !sh.upscaled_1080p)) {
          sh.clip_path = upscaleJob.files[0];
          sh.upscaled_1080p = true;
          if (sc.assembled_path) sc.stale = true;
          if (act.assembled_path) act.stale = true;
          if (m.master_path) m.master_stale = true;
          changed = true;
        }
        const totalShotCredits = (sh.base_credits_spent ?? 0) + (sh.extensions ?? []).reduce((s, e) => s + (e.credits_spent ?? 0), 0);
        if (totalShotCredits > 0 && sh.credits_spent !== totalShotCredits) {
          sh.credits_spent = totalShotCredits;
          changed = true;
        }
      }
      if (sc.assembled_path && !existsSync(sc.assembled_path)) {
        delete sc.assembled_path;
        sc.status = "planned";
        changed = true;
      }
    }
    if (act.assembled_path && !existsSync(act.assembled_path)) {
      delete act.assembled_path;
      changed = true;
    }
  }

  if (m.master_path && !existsSync(m.master_path)) {
    delete m.master_path;
    changed = true;
  }

  if (changed) saveFeature(dir, m);
  return changed;
}

export function summarizeFeature(m: FeatureManifest) {
  let keyframes_done = 0;
  let end_keyframes_done = 0;
  let videos_done = 0;
  let draft_videos_done = 0;
  let final_videos_done = 0;
  let extended_shots = 0;
  let upscaled_1080p_done = 0;
  let approved = 0;
  let failed = 0;
  let scenes_assembled = 0;
  let acts_assembled = 0;
  const failed_shots: string[] = [];
  const next_unfinished_scenes: { act_id: string; scene_id: string; title: string; remaining_shots: number }[] = [];
  const warnings: string[] = [];

  for (const ch of m.characters) {
    if (!ch.flow_asset && !ch.portrait) warnings.push(`Character "${ch.name}" has no flow_asset or portrait yet (run flow_feature_shoot phase: "cast").`);
  }
  for (const loc of m.locations) {
    if (!loc.reference_image || !existsSync(loc.reference_image)) {
      warnings.push(`Location "${loc.name}" has no reference still yet (run flow_feature_shoot phase: "locations").`);
    }
  }
  if (m.poster_prompt && (!m.poster_path || !existsSync(m.poster_path))) {
    warnings.push(`Movie poster is planned but not generated yet (run flow_feature_shoot phase: "poster", 0 credits).`);
  }
  if (m.keyframe_aspect_ratio && m.keyframe_aspect_ratio !== m.aspect_ratio) {
    warnings.push(
      `keyframe_aspect_ratio (${m.keyframe_aspect_ratio}) differs from video aspect_ratio (${m.aspect_ratio}); stills used as video first_frame will be cropped/letterboxed unless matched.`,
    );
  }
  if (m.master_stale && m.master_path && existsSync(m.master_path)) {
    warnings.push("Master cut is stale (shots/scenes changed since it was assembled); re-run flow_feature_assemble scope: 'master'.");
  }

  const acts = m.acts.map((act) => {
    const actReady = Boolean(act.assembled_path && existsSync(act.assembled_path));
    if (actReady) acts_assembled++;
    if (actReady && act.stale) warnings.push(`Act "${act.id}" cut is stale; re-run flow_feature_assemble scope: 'act', act_id: '${act.id}'.`);
    const scenes = act.scenes.map((sc) => {
      if (!sc.shots.length) warnings.push(`Scene "${sc.id}" (${sc.title}) has 0 shots.`);
      let scKey = 0;
      let scVid = 0;
      for (const sh of sc.shots) {
        if (sh.keyframe_path && existsSync(sh.keyframe_path)) { keyframes_done++; scKey++; }
        if (sh.end_keyframe_path && existsSync(sh.end_keyframe_path)) end_keyframes_done++;
        if (sh.extensions?.length) extended_shots++;
        if (sh.upscaled_1080p) upscaled_1080p_done++;
        const model = sh.model ?? m.default_model;
        if (!/veo/i.test(model) && (sh.duration ?? 8) > 10 && !(sh.extensions?.length)) {
          const extra = (sh.duration ?? 8) - 10;
          warnings.push(`Shot "${sh.id}" is ${sh.duration} s (Omni 1.2 charges 2x past 10 s); splitting into 10 s + ${extra} s Extend saves ${3 * extra} credits at 720p.`);
        }
        if (sh.clip_path && existsSync(sh.clip_path)) {
          videos_done++; scVid++;
          if ((sh.clip_resolution ?? sh.resolution) === "720p") final_videos_done++;
          else draft_videos_done++;
        }
        if (sh.status === "approved") approved++;
        if (sh.status === "failed") { failed++; failed_shots.push(sh.id); }
      }
      const scAssembled = Boolean(sc.assembled_path && existsSync(sc.assembled_path));
      if (scAssembled) scenes_assembled++;
      if (scAssembled && sc.stale) warnings.push(`Scene "${sc.id}" cut is stale; re-run flow_feature_assemble scope: 'scene', scene_id: '${sc.id}'.`);
      const remaining = sc.shots.length - scVid;
      if (remaining > 0 && next_unfinished_scenes.length < 10) {
        next_unfinished_scenes.push({ act_id: act.id, scene_id: sc.id, title: sc.title, remaining_shots: remaining });
      }
      return {
        id: sc.id,
        title: sc.title,
        location: sc.location,
        shots: sc.shots.length,
        keyframes_done: scKey,
        videos_done: scVid,
        assembled: scAssembled,
        stale: Boolean(sc.stale),
        assembled_path: scAssembled ? sc.assembled_path : undefined,
      };
    });
    return {
      id: act.id,
      title: act.title,
      assembled: actReady,
      stale: Boolean(act.stale),
      assembled_path: actReady ? act.assembled_path : undefined,
      scenes,
    };
  });

  return {
    project: m.project,
    title: m.title,
    logline: m.logline,
    aspect_ratio: m.aspect_ratio,
    default_model: m.default_model,
    default_resolution: m.default_resolution,
    ...(m.flow_project_id ? { flow_project_id: m.flow_project_id } : {}),
    ...(m.flow_project_url ? { flow_project_url: m.flow_project_url } : {}),
    ...(m.flow_project_title ? { flow_project_title: m.flow_project_title } : {}),
    characters: m.characters.map((c) => ({ name: c.name, has_ref: Boolean(c.flow_asset || c.portrait) })),
    locations: m.locations.map((l) => ({ name: l.name, has_ref: Boolean(l.reference_image && existsSync(l.reference_image)) })),
    counts: {
      keyframes_done,
      end_keyframes_done,
      videos_done,
      draft_videos_done,
      final_videos_done,
      extended_shots,
      upscaled_1080p_done,
      approved,
      failed,
      scenes_assembled,
      acts_assembled,
    },
    failed_shots,
    next_unfinished_scenes,
    poster_path: m.poster_path && existsSync(m.poster_path) ? m.poster_path : undefined,
    master_path: m.master_path && existsSync(m.master_path) ? m.master_path : undefined,
    master_stale: Boolean(m.master_stale),
    warnings,
    acts,
  };
}
