import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = mkdtempSync(join(tmpdir(), "flow-feature-test-"));
const homeDir = join(root, "home");
const outDir = join(root, "out");
mkdirSync(homeDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

process.env.FLOW_MCP_HOME = homeDir;
process.env.FLOW_MCP_OUTPUT = outDir;
process.env.FLOW_MCP_PAUSE_MIN_S = "0";
process.env.FLOW_MCP_PAUSE_MAX_S = "0";
process.env.FLOW_MCP_ASSEMBLE_CHUNK = "4";

const { JobQueue } = await import("../dist/queue.js");
const { splitNarrationText } = await import("../dist/kokoro.js");
const { assemble, concatReels, defaultClips, voiceTrack } = await import("../dist/assemble.js");
const { LocalCore, resolveFlowVoice } = await import("../dist/core.js");
const { composeShotPrompt, loadFeature, summarizeFeature, syncFeatureFromJobs } = await import("../dist/feature.js");

const FFMPEG = process.env.FLOW_MCP_FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.FLOW_MCP_FFPROBE ?? "ffprobe";

async function makeClip(file, seconds = 0.5, freq = 440) {
  await run(FFMPEG, [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", `testsrc2=size=320x180:rate=24:duration=${seconds}`,
    "-f", "lavfi", "-i", `sine=frequency=${freq}:sample_rate=48000:duration=${seconds}`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "96k", "-ar", "48000", "-ac", "2",
    file,
  ]);
}

async function makeWav(file, seconds = 0.4, freq = 520) {
  await run(FFMPEG, [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", `sine=frequency=${freq}:sample_rate=48000:duration=${seconds}`,
    "-ac", "2", "-c:a", "pcm_s16le",
    file,
  ]);
}

async function probeJson(file) {
  const { stdout } = await run(FFPROBE, [
    "-v", "error", "-show_format", "-show_chapters", "-of", "json", file,
  ]);
  return JSON.parse(stdout);
}

const waitUntil = async (fn, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("Timed out waiting for condition");
};

try {
  // ---------------------------------------------------------------------------
  // Test 1: JobQueue persistence, crash recovery, pause/resume & credit budget
  // ---------------------------------------------------------------------------
  console.log("Test 1: JobQueue persistence, crash recovery, pause/resume & budget...");
  const qFile = join(homeDir, "test-queue.json");
  const q1 = new JobQueue(
    async (job) => {
      job.credits = 5;
      return [`/tmp/${job.params.file_stem}.mp4`];
    },
    { stateFile: qFile },
  );
  q1.add({ prompt: "shot 1", type: "video", max_credits: 25, output_dir: outDir, file_stem: "shot-01" });
  q1.add({ prompt: "shot 2", type: "video", max_credits: 25, output_dir: outDir, file_stem: "shot-02" });
  await waitUntil(() => q1.list().every((j) => j.status === "done"));
  assert.equal(q1.sessionCreditsSpent, 10);
  assert.equal(existsSync(qFile), true);

  // Simulate server crash mid-run with 1 running job and 2 queued jobs.
  const crashState = {
    version: 1,
    creditLimit: null,
    sessionCreditsSpent: 0,
    jobs: [
      { id: "run1", status: "running", params: { prompt: "crashed", type: "video", max_credits: 25, output_dir: outDir, file_stem: "s1" }, files: [], attempts: 1, createdAt: new Date().toISOString() },
      { id: "que1", status: "queued", params: { prompt: "q1", type: "video", max_credits: 25, output_dir: outDir, file_stem: "s2" }, files: [], attempts: 0, createdAt: new Date().toISOString() },
      { id: "que2", status: "queued", params: { prompt: "q2", type: "video", max_credits: 25, output_dir: outDir, file_stem: "s3" }, files: [], attempts: 0, createdAt: new Date().toISOString() },
    ],
  };
  writeFileSync(qFile, JSON.stringify(crashState, null, 2));

  const q2 = new JobQueue(
    async (job) => {
      job.credits = 5;
      return [`/tmp/${job.params.file_stem}.mp4`];
    },
    { stateFile: qFile },
  );
  assert.equal(q2.get("run1").status, "failed");
  assert.match(q2.get("run1").error, /restarted while this job was running/i);
  assert.equal(q2.paused, true);
  assert.equal(q2.get("que1").status, "queued");
  assert.equal(q2.get("que2").status, "queued");

  q2.setCreditLimit(5);
  q2.resume();
  await waitUntil(() => q2.get("que1").status === "done");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(q2.paused, true);
  assert.match(q2.pausedReason, /Credit budget reached/i);
  assert.equal(q2.get("que2").status, "queued");

  q2.setCreditLimit(20);
  await waitUntil(() => q2.get("que2").status === "done");
  assert.equal(q2.clearFinished().removed, 3);
  assert.equal(q2.list().length, 0);

  // ---------------------------------------------------------------------------
  // Test 2: splitNarrationText() for long-form scripts
  // ---------------------------------------------------------------------------
  console.log("Test 2: splitNarrationText() long-form chunking...");
  const enSentence = "The train pulls out of the misty station as the city lights flicker below. ";
  const koSentence = "안개 낀 역을 떠나는 기차 창밖으로 도시의 불빛이 천천히 멀어진다. ";
  const longScript = Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? enSentence : koSentence)).join(i => (i % 5 === 0 ? "\n\n" : ""));
  const chunks = splitNarrationText(longScript, 2000);
  assert.ok(chunks.length >= 3, `Expected >=3 chunks, got ${chunks.length}`);
  for (const ch of chunks) assert.ok(ch.length <= 2000, `Chunk exceeded 2000 chars: ${ch.length}`);
  assert.equal(chunks.join("").replace(/\s+/g, ""), longScript.replace(/\s+/g, ""));

  // ---------------------------------------------------------------------------
  // Test 3: Natural sort + Chunked assemble() + MP4 chapters
  // ---------------------------------------------------------------------------
  console.log("Test 3: Natural numeric sorting + chunked assemble() + MP4 chapters...");
  const sortDir = join(root, "sort-check");
  mkdirSync(sortDir, { recursive: true });
  for (const n of [1, 2, 10, 100]) writeFileSync(join(sortDir, `scene-${String(n).padStart(2, "0")}.mp4`), "");
  const sortedNames = defaultClips(sortDir).map((p) => p.split("/").pop());
  assert.deepEqual(sortedNames, ["scene-01.mp4", "scene-02.mp4", "scene-10.mp4", "scene-100.mp4"]);

  const chunkDir = join(root, "chunk-clips");
  mkdirSync(chunkDir, { recursive: true });
  for (let i = 1; i <= 12; i++) {
    await makeClip(join(chunkDir, `scene-${String(i).padStart(2, "0")}.mp4`), 0.5, 300 + i * 20);
  }
  const asmRes = await assemble({
    dir: chunkDir,
    music_volume: 0.25,
    output_name: "chunked-master",
    loudness: -14,
    chapters: [
      { title: "Opening", start: 0, end: 2.0 },
      { title: "Middle", start: 2.0, end: 4.0 },
      { title: "Finale", start: 4.0, end: 6.0 },
    ],
  });
  assert.equal(existsSync(asmRes.output), true);
  assert.ok(asmRes.duration >= 5.5 && asmRes.duration <= 6.5, `Unexpected duration ${asmRes.duration}`);
  const asmProbe = await probeJson(asmRes.output);
  assert.equal(asmProbe.chapters.length, 3);
  assert.deepEqual(asmProbe.chapters.map((c) => c.tags.title), ["Opening", "Middle", "Finale"]);

  // ---------------------------------------------------------------------------
  // Test 4: voiceTrack() hierarchical batching (> 32 lines)
  // ---------------------------------------------------------------------------
  console.log("Test 4: voiceTrack() hierarchical batching with 36 lines...");
  const lineWav = join(root, "line.wav");
  await makeWav(lineWav, 0.35);
  const voiceLines = Array.from({ length: 36 }, (_, i) => ({ file: lineWav, at: i * 0.5 }));
  const vtOut = join(root, "voice-master.wav");
  const vtRes = await voiceTrack(voiceLines, vtOut);
  assert.equal(existsSync(vtRes.file), true);
  const vtProbe = await probeJson(vtRes.file);
  assert.ok(Number(vtProbe.format.duration) >= 17.5, `Unexpected voice track duration ${vtProbe.format.duration}`);

  // ---------------------------------------------------------------------------
  // Test 5: concatReels() with dip-to-black, stream_copy & chapters
  // ---------------------------------------------------------------------------
  console.log("Test 5: concatReels() with dip-to-black, stream_copy & chapters...");
  const reelDir = join(root, "reels");
  mkdirSync(reelDir, { recursive: true });
  const r1 = join(reelDir, "reel1.mp4");
  const r2 = join(reelDir, "reel2.mp4");
  await makeClip(r1, 1.0, 440);
  await makeClip(r2, 1.0, 660);

  const dipRes = await concatReels({
    dir: reelDir,
    output_name: "dip-master",
    dip_seconds: 0.25,
    reels: [
      { file: r1, title: "Act I", sub_chapters: [{ title: "Scene 1", offset: 0, duration: 0.5 }, { title: "Scene 2", offset: 0.5, duration: 0.5 }] },
      { file: r2, title: "Act II" },
    ],
  });
  assert.equal(existsSync(dipRes.output), true);
  const dipProbe = await probeJson(dipRes.output);
  assert.equal(dipProbe.chapters.length, 3);
  assert.deepEqual(dipProbe.chapters.map((c) => c.tags.title), ["Scene 1", "Scene 2", "Act II"]);

  const copyRes = await concatReels({
    dir: reelDir,
    output_name: "copy-master",
    stream_copy: true,
    reels: [{ file: r1, title: "Reel One" }, { file: r2, title: "Reel Two" }],
  });
  assert.equal(existsSync(copyRes.output), true);
  const copyProbe = await probeJson(copyRes.output);
  assert.equal(copyProbe.chapters.length, 2);

  // ---------------------------------------------------------------------------
  // Test 6: End-to-end LocalCore feature_plan -> feature_status -> feature_assemble
  // ---------------------------------------------------------------------------
  console.log("Test 6: End-to-end LocalCore feature workflow...");
  const core = new LocalCore();
  const proj = "FeatureTest";
  const projPath = join(outDir, proj);
  const sc1Dir = join(projPath, "scenes", "A1-S01");
  const sc1bDir = join(projPath, "scenes", "A1-S02");
  const sc2Dir = join(projPath, "scenes", "A2-S01");
  mkdirSync(sc1Dir, { recursive: true });
  mkdirSync(sc1bDir, { recursive: true });
  mkdirSync(sc2Dir, { recursive: true });
  const c1 = join(sc1Dir, "shot-A1-S01-01-360p.mp4");
  const c2 = join(sc1bDir, "shot-A1-S02-01-360p.mp4");
  const c3 = join(sc2Dir, "shot-A2-S01-01-360p.mp4");
  const c4 = join(sc2Dir, "shot-A2-S01-02-360p.mp4");
  await Promise.all([makeClip(c1, 0.5, 400), makeClip(c2, 0.5, 450), makeClip(c3, 0.5, 500), makeClip(c4, 0.5, 550)]);

  const planRes = await core.feature_plan({
    project: proj,
    title: "The Long Road",
    logline: "A traveler crosses the continent.",
    visual_style: "35mm anamorphic, golden hour",
    aspect_ratio: "16:9",
    default_model: "Omni 1.2 Flash",
    default_resolution: "360p",
    characters: [{ name: "Mina", look: "young woman in a red wool coat", wardrobes: { winter: "heavy red wool coat" } }],
    locations: [{ name: "Station", description: "Rainy stone train station at dusk" }],
    acts: [
      {
        id: "A1",
        title: "Act I: Departure",
        scenes: [
          {
            id: "A1-S01",
            title: "Boarding",
            location: "Station",
            shots: [
              { id: "A1-S01-01", prompt: "Wide shot of Mina stepping onto the platform", duration: 8, characters: ["Mina"], wardrobe_key: "winter" },
            ],
          },
          {
            id: "A1-S02",
            title: "Departure Platform",
            location: "Station",
            shots: [
              { id: "A1-S02-01", prompt: "Close-up of Mina looking at the clock", duration: 8, characters: ["Mina"] },
            ],
          },
        ],
      },
      {
        id: "A2",
        title: "Act II: Arrival",
        scenes: [
          {
            id: "A2-S01",
            title: "Dawn",
            location: "Station",
            shots: [
              { id: "A2-S01-01", prompt: "Train arriving in morning mist", duration: 8 },
              { id: "A2-S01-02", prompt: "Mina walks toward the exit", duration: 8, characters: ["Mina"] },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(existsSync(planRes.path), true);
  assert.equal(planRes.estimate.total_shots, 4);
  assert.equal(planRes.estimate.estimated_seconds, 32);
  assert.equal(planRes.estimate.draft_360p_credits, 32);
  assert.equal(planRes.estimate.final_720p_credits, 96);

  // Attach synthetic 360p clip paths via feature_plan upsert.
  await core.feature_plan({
    project: proj,
    acts: [
      {
        id: "A1",
        title: "Act I: Departure",
        scenes: [
          { id: "A1-S01", title: "Boarding", shots: [{ id: "A1-S01-01", prompt: "Wide shot of Mina stepping onto the platform", resolution: "360p", clip_path: c1, status: "done" }] },
          { id: "A1-S02", title: "Departure Platform", shots: [{ id: "A1-S02-01", prompt: "Close-up of Mina looking at the clock", resolution: "360p", clip_path: c2, status: "done" }] },
        ],
      },
      {
        id: "A2",
        title: "Act II: Arrival",
        scenes: [
          { id: "A2-S01", title: "Dawn", shots: [{ id: "A2-S01-01", prompt: "Train arriving in morning mist", resolution: "360p", clip_path: c3, status: "done" }, { id: "A2-S01-02", prompt: "Mina walks toward the exit", resolution: "360p", clip_path: c4, status: "done" }] },
        ],
      },
    ],
  });

  const st = await core.feature_status({ project: proj });
  assert.equal(st.manifest.counts.videos_done, 4);
  assert.equal(st.manifest.counts.draft_videos_done, 4);
  assert.equal(st.estimate.remaining_draft_credits, 0);
  assert.equal(st.estimate.remaining_final_credits, 96);

  const s1Res = await core.feature_assemble({ project: proj, scope: "scene", scene_id: "A1-S01", clip_volume: 1, include_intertitles: true, dip_seconds: 0 });
  const s1bRes = await core.feature_assemble({ project: proj, scope: "scene", scene_id: "A1-S02", clip_volume: 1, include_intertitles: true, dip_seconds: 0 });
  const s2Res = await core.feature_assemble({ project: proj, scope: "scene", scene_id: "A2-S01", clip_volume: 1, include_intertitles: true, dip_seconds: 0 });
  assert.equal(existsSync(s1Res.output), true);
  assert.equal(existsSync(s1bRes.output), true);
  assert.equal(existsSync(s2Res.output), true);

  const a1Res = await core.feature_assemble({ project: proj, scope: "act", act_id: "A1", clip_volume: 1, include_intertitles: false, dip_seconds: 0.1 });
  const a2Res = await core.feature_assemble({ project: proj, scope: "act", act_id: "A2", clip_volume: 1, include_intertitles: false, dip_seconds: 0.1 });
  assert.equal(existsSync(a1Res.output), true);
  assert.equal(existsSync(a2Res.output), true);

  const masterRes = await core.feature_assemble({ project: proj, scope: "master", clip_volume: 1, include_intertitles: false, dip_seconds: 0.1 });
  assert.equal(existsSync(masterRes.output), true);
  const masterProbe = await probeJson(masterRes.output);
  // Master preserves scene-level sub_chapters from assembled acts!
  assert.deepEqual(masterProbe.chapters.map((c) => c.tags.title), ["Boarding", "Departure Platform", "Dawn"]);

  // ---------------------------------------------------------------------------
  // Test 7: Audit regressions (safety caps, chain_previous guard, duplicate shoot, agent sync, draft->final)
  // ---------------------------------------------------------------------------
  console.log("Test 7: Audit regressions (guards, partial agent sync, draft->final upgrade)...");
  const guardProj = "GuardTest";
  const guardDir = join(outDir, guardProj);
  mkdirSync(join(guardDir, "scenes", "G-S01"), { recursive: true });
  await core.feature_plan({
    project: guardProj,
    title: "Guard Test",
    default_model: "Omni 1.2 Flash",
    acts: [
      {
        id: "G1",
        title: "Act 1",
        scenes: [
          {
            id: "G-S01",
            title: "Scene 1",
            shots: [
              { id: "G-01", prompt: "Opening shot", duration: 15 },
              { id: "G-02", prompt: "Chained shot", duration: 4, chain_previous: true },
              { id: "G-03", prompt: "Third shot", duration: 4 },
            ],
          },
        ],
      },
    ],
  });

  // Pause queue so queued test jobs never touch Chrome.
  const qc = await core.queue_control({ action: "pause", reason: "offline test" });
  assert.equal(qc.paused, true);

  // 7a. max_credits_per_shot atomic pre-flight rejection (15s 720p = 60 credits > 25)
  await assert.rejects(
    () => core.feature_shoot({ project: guardProj, phase: "final", shot_ids: ["G-01"], max_credits_per_shot: 25, max_shots: 10, engine: "exact", use_keyframes_as_first_frame: true }),
    /exceeds max_credits_per_shot/i,
  );
  assert.equal((await core.queue_control({ action: "status" })).counts.queued, 0);

  // 7b. chain_previous atomic pre-flight rejection when predecessor not filmed and not in batch
  await assert.rejects(
    () => core.feature_shoot({ project: guardProj, phase: "draft", shot_ids: ["G-02"], max_credits_per_shot: 25, max_shots: 10, engine: "exact", use_keyframes_as_first_frame: true }),
    /preceding shot "G-01" has not been filmed/i,
  );
  assert.equal((await core.queue_control({ action: "status" })).counts.queued, 0);

  // 7c. Duplicate in-progress shoot prevention
  const k1 = await core.feature_shoot({ project: guardProj, phase: "keyframes", max_shots: 10, max_credits_per_shot: 25, engine: "exact", use_keyframes_as_first_frame: true });
  assert.equal(k1.queued, 3);
  const k2 = await core.feature_shoot({ project: guardProj, phase: "keyframes", max_shots: 10, max_credits_per_shot: 25, engine: "exact", use_keyframes_as_first_frame: true });
  assert.equal(k2.queued, 0);
  assert.equal(k2.skipped_in_progress, 3);

  // 7d. Agent keyframe partial-failure matching by scene-NN filename
  const kDir = join(guardDir, "scenes", "G-S01");
  const kf1 = join(kDir, "scene-01.jpg");
  const kf3 = join(kDir, "scene-03.jpg");
  writeFileSync(kf1, "jpg1");
  writeFileSync(kf3, "jpg3");
  const fakeAgentJob = {
    id: "ag-test-1",
    status: "done",
    params: {
      prompt: "Keyframes",
      type: "image",
      max_credits: 0,
      output_dir: kDir,
      file_stem: "scene-01",
      agent_numbers: [1, 2, 3],
      feature_meta: { project: guardProj, phase: "keyframe", shot_ids: ["G-01", "G-02", "G-03"], agent_numbers: [1, 2, 3] },
    },
    files: [kf1, kf3], // scene-02 missing!
    attempts: 1,
    createdAt: new Date().toISOString(),
  };
  syncFeatureFromJobs(guardDir, [fakeAgentJob]);
  const afterSync = JSON.parse(readFileSync(join(guardDir, "feature.json"), "utf8"));
  const gShots = afterSync.acts[0].scenes[0].shots;
  assert.equal(gShots[0].keyframe_path, kf1);
  assert.equal(gShots[1].keyframe_path, undefined); // Must NOT receive scene-03.jpg!
  assert.equal(gShots[2].keyframe_path, kf3);

  // 7e. Draft (360p) -> Final (720p) upgrade queues -720p jobs for already-drafted shots
  const fUp = await core.feature_shoot({ project: proj, phase: "final", max_shots: 10, max_credits_per_shot: 30, engine: "exact", use_keyframes_as_first_frame: true });
  assert.equal(fUp.queued, 4);
  assert.ok(fUp.jobs.every((j) => j.scene.endsWith("-720p")));

  // ---------------------------------------------------------------------------
  // Test 8: Latest Flow features (Extend savings, start+end keyframes, auto-1080p, poster, restyle, upscale)
  // ---------------------------------------------------------------------------
  console.log("Test 8: Latest Flow features (Extend, start+end keyframes, auto-1080p, poster, restyle, upscale)...");
  const latestProj = "LatestFlowTest";
  const latestDir = join(outDir, latestProj);
  const lScDir = join(latestDir, "scenes", "L-S01");
  mkdirSync(lScDir, { recursive: true });
  const lStart = join(lScDir, "kf-start.jpg");
  const lEnd = join(lScDir, "kf-end.jpg");
  writeFileSync(lStart, "start-jpg");
  writeFileSync(lEnd, "end-jpg");

  const latestPlan = await core.feature_plan({
    project: latestProj,
    title: "Neon Horizon",
    logline: "A night courier crosses a neon megacity.",
    visual_style: "anamorphic neon noir",
    aspect_ratio: "16:9",
    keyframe_aspect_ratio: "21:9",
    poster_prompt: "A lone courier on a rain-slicked neon rooftop, 2:3 key art",
    default_model: "Omni 1.2 Flash",
    characters: [{ name: "Kai", look: "courier in reflective silver jacket", flow_asset: "asset:Kai" }],
    acts: [
      {
        id: "LA1",
        title: "Act I",
        scenes: [
          {
            id: "L-S01",
            title: "Rooftop Run",
            shots: [
              {
                id: "L-01",
                prompt: "Kai sprints across the wet rooftop",
                duration: 10,
                characters: ["Kai"],
                end_keyframe_prompt: "Kai leaps toward the opposite roof",
                extensions: [{ prompt: "Camera glides forward as Kai lands cleanly", seconds: 5 }],
              },
              {
                id: "L-02",
                prompt: "Long continuous tracking shot down the neon alley",
                duration: 15,
                characters: ["Kai"],
              },
              {
                id: "L-03",
                prompt: "Kai pauses under a flickering billboard",
                duration: 8,
                characters: ["Kai"],
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(latestPlan.estimate.total_extensions, 1);
  assert.equal(latestPlan.estimate.draft_360p_credits, 43); // (10+5) + 20 + 8
  assert.equal(latestPlan.estimate.final_720p_credits, 129); // (30+15) + 60 + 24
  // L-02 (15s) alone triggers the Extend savings warning, L-03 is 8s -> total 15 cr savings
  assert.equal(latestPlan.estimate.potential_extend_savings, 15);
  assert.ok(latestPlan.manifest.warnings.some((w) => /splitting into 10 s \+ 5 s Extend saves 15 credits/i.test(w)));

  // Cancel earlier jobs so queue.json reflects Test 8 cleanly, while staying paused
  const kAuto = await core.feature_shoot({ project: latestProj, phase: "keyframes", engine: "auto", max_shots: 10, max_credits_per_shot: 30, use_keyframes_as_first_frame: true, auto_1080p_free: true, force_paid_upscale: false });
  // Expect 1 Flow Agent batch job for the 3 start keyframes + 1 exact job for L-01's end_keyframe_prompt
  assert.equal(kAuto.queued, 2);
  const qSaved1 = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
  const agentJob = qSaved1.find((j) => j.id === kAuto.jobs[0].id);
  const endKeyJob = qSaved1.find((j) => j.id === kAuto.jobs[1].id);
  assert.equal(agentJob.params.aspect_ratio, "21:9");
  assert.equal(agentJob.params.agent_scenes.length, 3);
  assert.equal(agentJob.params.agent_refs.length, 1);
  assert.equal(endKeyJob.params.aspect_ratio, "21:9");
  assert.equal(endKeyJob.params.feature_meta.phase, "end_keyframe");

  // Attach start+end keyframes & flow_titles to test final video wiring + Extend + auto-1080p
  await core.feature_plan({
    project: latestProj,
    acts: [
      {
        id: "LA1",
        title: "Act I",
        scenes: [
          {
            id: "L-S01",
            title: "Rooftop Run",
            shots: [
              { id: "L-01", prompt: "Kai sprints across the wet rooftop", keyframe_path: lStart, end_keyframe_path: lEnd, flow_title: "Latest-L01" },
              { id: "L-03", prompt: "Kai pauses under a flickering billboard", keyframe_path: lStart, end_keyframe_path: lEnd, flow_title: "Latest-L03" },
            ],
          },
        ],
      },
    ],
  });

  const finalBatch = await core.feature_shoot({ project: latestProj, phase: "final", shot_ids: ["L-01", "L-03"], max_shots: 10, max_credits_per_shot: 35, engine: "auto", use_keyframes_as_first_frame: true, auto_1080p_free: true, force_paid_upscale: false });
  // L-01 queues base + 1 extend hop, L-03 queues base = 3 jobs
  assert.equal(finalBatch.queued, 3);
  assert.equal(finalBatch.estimated_batch_credits, 69); // (30+15) + 24
  const qSaved2 = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
  const l01Base = qSaved2.find((j) => j.id === finalBatch.jobs[0].id);
  const l01Ext = qSaved2.find((j) => j.id === finalBatch.jobs[1].id);
  const l03Base = qSaved2.find((j) => j.id === finalBatch.jobs[2].id);
  assert.equal(l01Base.params.first_frame, lStart);
  assert.equal(l01Base.params.last_frame, lEnd);
  assert.equal(l01Base.params.download_quality, undefined); // has extensions (>10s total) -> avoid paid 1080p fee
  assert.equal(l01Ext.params.extend_from, l01Base.id);
  assert.equal(l01Ext.params.duration, 5);
  assert.equal(l03Base.params.first_frame, lStart);
  assert.equal(l03Base.params.last_frame, lEnd);
  assert.equal(l03Base.params.download_quality, "upscaled"); // <=10s & no extensions -> auto free 1080p!

  // Poster (2:3), Restyle (requires acknowledge_cost), and Upscale (skips >10s L-01, queues <=10s L-03)
  const posterRes = await core.feature_shoot({ project: latestProj, phase: "poster", max_shots: 10, max_credits_per_shot: 25, engine: "auto", use_keyframes_as_first_frame: true, auto_1080p_free: true, force_paid_upscale: false });
  assert.equal(posterRes.queued, 1);
  const qSaved3 = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
  assert.equal(qSaved3.find((j) => j.id === posterRes.jobs[0].id).params.aspect_ratio, "2:3");

  await assert.rejects(
    () => core.feature_shoot({ project: latestProj, phase: "restyle", shot_ids: ["L-03"], restyle_prompt: "Add heavy cyberpunk rain", max_shots: 10, max_credits_per_shot: 25, engine: "auto", use_keyframes_as_first_frame: true, auto_1080p_free: true, force_paid_upscale: false }),
    /acknowledge_cost/i,
  );
  const restyleRes = await core.feature_shoot({ project: latestProj, phase: "restyle", shot_ids: ["L-03"], restyle_prompt: "Add heavy cyberpunk rain", acknowledge_cost: true, max_shots: 10, max_credits_per_shot: 25, engine: "auto", use_keyframes_as_first_frame: true, auto_1080p_free: true, force_paid_upscale: false });
  assert.equal(restyleRes.queued, 1);

  const upscaleRes = await core.feature_shoot({ project: latestProj, phase: "upscale", max_shots: 10, max_credits_per_shot: 25, engine: "auto", use_keyframes_as_first_frame: true, auto_1080p_free: true, force_paid_upscale: false });
  assert.equal(upscaleRes.skipped_over_10s, 1); // L-01 is 15s total
  assert.equal(upscaleRes.queued, 1); // L-03 is 8s

  for (const j of [...k1.jobs, ...fUp.jobs, ...kAuto.jobs, ...finalBatch.jobs, ...posterRes.jobs, ...restyleRes.jobs, ...upscaleRes.jobs]) {
    await core.cancel({ job_id: j.id });
  }
  await core.queue_control({ action: "clear_finished" });
  const qc2 = await core.queue_control({ action: "resume" });
  assert.equal(qc2.paused, false);

  // ---------------------------------------------------------------------------
  console.log("Test 9: Project creation (new_project local/feature/linking) & outputs() discovery...");
  const npFeat = await core.new_project({
    title: "Midnight Signal",
    local_only: true,
    init_feature: true,
    logline: "A radio operator hears tomorrow.",
    aspect_ratio: "16:9",
    keyframe_aspect_ratio: "21:9",
  });
  assert.equal(npFeat.local_only, true);
  assert.equal(npFeat.project, "Midnight Signal");
  assert.ok(existsSync(join(npFeat.dir, "project.json")));
  assert.ok(existsSync(npFeat.feature_path));
  assert.ok(existsSync(join(npFeat.dir, "scenes")));
  assert.ok(existsSync(join(npFeat.dir, "acts")));
  assert.ok(existsSync(join(npFeat.dir, "locations")));

  const npBare = await core.new_project({
    project: "BareFolder",
    title: "Bare Folder",
    local_only: true,
    init_feature: false,
    aspect_ratio: "16:9",
  });
  assert.ok(existsSync(join(npBare.dir, "project.json")));
  assert.equal(existsSync(join(npBare.dir, "feature.json")), false);

  const outList = await core.outputs();
  assert.ok(outList.projects.some((p) => p.name === "Midnight_Signal" && p.title === "Midnight Signal" && p.feature === true));
  assert.ok(outList.projects.some((p) => p.name === "BareFolder" && p.feature === false && p.title === "Bare Folder"));
  const featList = await core.feature_status({});
  assert.ok(featList.features.some((f) => f.project === "Midnight Signal"));

  // Preserve Flow project link across incremental feature_plan updates
  await core.feature_plan({
    project: "Midnight Signal",
    flow_project_id: "11111111-2222-3333-4444-555555555555",
    flow_project_url: "https://flow.google.com/project/11111111-2222-3333-4444-555555555555",
    flow_project_title: "Midnight Signal",
  });
  await core.feature_plan({ project: "Midnight Signal", logline: "Updated logline." });
  const msStatus = await core.feature_status({ project: "Midnight Signal" });
  assert.equal(msStatus.manifest.flow_project_id, "11111111-2222-3333-4444-555555555555");
  assert.equal(msStatus.manifest.flow_project_url, "https://flow.google.com/project/11111111-2222-3333-4444-555555555555");

  await assert.rejects(() => core.new_project({ local_only: true, init_feature: false, aspect_ratio: "16:9" }), /Pass `project` or `title`/i);

  // ---------------------------------------------------------------------------
  console.log("Test 10: Nano Banana 3 Shot Explorer (presets, agent & exact 2K, outputs discovery)...");
  await core.queue_control({ action: "pause", reason: "offline test 10" });
  const presets = await core.explorer_presets();
  assert.equal(presets.angles.length, 14);
  assert.equal(presets.packs.length, 5);

  const expProj = "ExplorerProto";
  const expSrc = join(root, "explorer-ref.png");
  await run("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=#1e293b:s=320x180", "-frames:v", "1", expSrc]);

  const expAgent = await core.shot_explorer({
    project: expProj,
    source: expSrc,
    pack: "coverage",
    pose: "lock",
    aspect_ratio: "21:9",
    engine: "auto",
  });
  assert.equal(expAgent.engine, "agent");
  assert.equal(expAgent.credits, 0);
  assert.equal(expAgent.angles.length, 6);
  assert.equal(expAgent.jobs.length, 1);
  const qSaved4 = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
  const expAgentJob = qSaved4.find((j) => j.id === expAgent.jobs[0].id);
  assert.equal(expAgentJob.params.agent_scenes.length, 6);
  assert.deepEqual(expAgentJob.params.reference_images, [expSrc]);
  assert.equal(expAgentJob.params.agent_refs?.[0]?.image, expSrc);
  assert.equal(expAgentJob.params.agent_scene_refs?.length, 6);
  assert.ok(expAgentJob.params.output_dir.endsWith(join(expProj, "explorer")));

  const expExact = await core.shot_explorer({
    project: expProj,
    source: expSrc,
    angles: ["close-up", "birds-eye"],
    pose: "natural",
    aspect_ratio: "21:9",
    engine: "exact",
    download_quality: "upscaled",
  });
  assert.equal(expExact.engine, "exact");
  assert.equal(expExact.jobs.length, 2);
  const qSaved5 = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
  const expExact0 = qSaved5.find((j) => j.id === expExact.jobs[0].id);
  assert.equal(expExact0.params.download_quality, "upscaled");
  assert.equal(expExact0.params.max_credits, 0);

  await assert.rejects(
    () => core.shot_explorer({ project: expProj, source: expSrc, angles: ["bogus-angle"], pose: "lock", aspect_ratio: "21:9", engine: "auto" }),
    /Unknown camera angle/i,
  );
  await assert.rejects(
    () => core.shot_explorer({ project: expProj, source: join(root, "missing.png"), pose: "lock", aspect_ratio: "21:9", engine: "auto" }),
    /not found/i,
  );

  // Verify explorer/ subfolder discovery in outputs()
  const expSample = join(expAgent.output_dir, "exp-01.png");
  writeFileSync(expSample, readFileSync(expSrc));
  const outWithExp = await core.outputs();
  const expEntry = outWithExp.projects.find((p) => p.name === expProj);
  assert.ok(expEntry?.files.some((f) => f.name === "explorer/exp-01.png" && f.kind === "image"));

  for (const j of [...expAgent.jobs, ...expExact.jobs]) {
    await core.cancel({ job_id: j.id });
  }
  await core.queue_control({ action: "clear_finished" });
  const qc3 = await core.queue_control({ action: "resume" });
  assert.equal(qc3.paused, false);

  // ---------------------------------------------------------------------------
  console.log("Test 11: Character & voice consistency (character_profile, voice/anchor locks, character_sheet, character_audit)...");
  const minjiPortrait = join(root, "minji.png");
  writeFileSync(minjiPortrait, readFileSync(expSrc));
  const savedMinji = await core.character_profile({
    action: "save",
    name: "Minji",
    look: "Korean woman in late 20s, black bob, wet charcoal trench coat",
    never_change: ["teal neural port behind left ear", "brass trench zipper"],
    voice: "Kore",
    voice_description: "calm mid-low Korean female alto, steady diction",
    voice_style: "quietly urgent",
    kokoro_voice: "af_heart",
    voice_speed: 0.95,
    portrait: minjiPortrait,
  });
  assert.equal(savedMinji.saved, true);
  assert.equal(savedMinji.profile.kokoro_voice, "af_heart");

  await core.character_profile({
    action: "save",
    name: "Sora",
    look: "East Asian woman in early 30s, silver-streaked tied hair, tortoiseshell glasses",
    never_change: ["tortoiseshell smartglasses"],
    voice: "Aoede",
    voice_description: "bright, analytical soprano",
    voice_style: "crisp and dry",
    kokoro_voice: "af_bella",
    voice_speed: 1.0,
    portrait: minjiPortrait,
  });

  const gotMinji = await core.character_profile({ action: "get", name: "Minji" });
  assert.equal(gotMinji.profile.voice, "Kore");
  assert.equal(resolveFlowVoice("Kore"), "Erinome");
  assert.equal(resolveFlowVoice("Aoede"), "Aoede");
  assert.equal(resolveFlowVoice("NonExistentVoice"), undefined);
  const listed = await core.character_profile({ action: "list" });
  assert.ok(listed.profiles.some((p) => p.name === "Minji") && listed.profiles.some((p) => p.name === "Sora"));
  const charsJson = JSON.parse(readFileSync(join(homeDir, "characters.json"), "utf8"));
  assert.ok(charsJson.minji.includes("charcoal trench coat"));

  await core.queue_control({ action: "pause", reason: "offline test 11" });
  const genWithVoice = await core.generate({
    project: "VoiceLockProj",
    scenes: [
      {
        prompt: 'Minji whispers into the comm: "The tower answered."',
        type: "video",
        aspect_ratio: "16:9",
        model: "Omni 1.2 Flash",
        duration: 8,
        resolution: "360p",
        variants: 1,
        max_credits: 15,
        reference_images: ["asset:Minji"],
      },
    ],
  });
  const qSaved6 = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
  const genJob = qSaved6.find((j) => j.id === genWithVoice.jobs[0].id);
  assert.ok(genJob.params.prompt.includes("NEVER-CHANGE ANCHORS"));
  assert.ok(genJob.params.prompt.includes("teal neural port behind left ear"));
  assert.ok(genJob.params.prompt.includes("VOICE & SPEECH LOCK"));
  assert.ok(genJob.params.prompt.includes("calm mid-low Korean female alto"));

  // composeShotPrompt with hasStartFrame: true and 2 characters locks BOTH speakers & voices
  const auditProj = "AuditProj";
  await core.feature_plan({
    project: auditProj,
    title: "Audit Film",
    characters: [
      { name: "Minji", look: "Black bob, trench coat", voice: "Kore" },
      { name: "Sora", look: "", voice: "Kore" }, // duplicate voice + missing look on frame shot
    ],
    acts: [
      {
        id: "a1",
        title: "Act 1",
        scenes: [
          {
            id: "s1",
            title: "Scene 1",
            shots: [
              { id: "SH-A1", prompt: 'Sora asks: "Are we inside?"', duration: 8, characters: ["Minji", "Sora"], chain_previous: true },
              { id: "SH-A2", prompt: "Sora checks the glass", duration: 6, characters: ["Sora"] },
            ],
          },
        ],
      },
    ],
  });
  const auditManifest = loadFeature(join(outDir, auditProj));
  const composedDialogue = composeShotPrompt(auditManifest, auditManifest.acts[0].scenes[0], auditManifest.acts[0].scenes[0].shots[0], {
    phase: "video",
    hasStartFrame: true,
  });
  assert.ok(composedDialogue.prompt.includes("NEVER-CHANGE ANCHORS"));
  assert.ok(composedDialogue.prompt.includes("VOICE & SPEECH LOCK"));
  assert.ok(composedDialogue.prompt.includes("never swap voices between characters"));

  const auditBad = await core.character_audit({ project: auditProj });
  assert.equal(auditBad.ok, false); // missing Sora look on chained shot SH-A1 triggers error
  assert.ok(auditBad.score < 100);
  assert.ok(auditBad.issues.some((i) => /shared by multiple characters/i.test(i.message)));

  const sheetRes = await core.character_sheet({ name: "Minji", project: "SheetTest", aspect_ratio: "3:4", engine: "auto" });
  assert.equal(sheetRes.credits, 0);
  assert.deepEqual(
    sheetRes.angles.map((a) => a.id),
    ["full-body", "three-quarter", "side-profile", "rear-follow"],
  );

  for (const j of [...genWithVoice.jobs, ...sheetRes.jobs]) {
    await core.cancel({ job_id: j.id });
  }
  await core.queue_control({ action: "clear_finished" });
  const qc4 = await core.queue_control({ action: "resume" });
  assert.equal(qc4.paused, false);

  // ---------------------------------------------------------------------------
  console.log("Test 12: Full Automatic Mode (auto_film offline end-to-end + auto_status + paid guard)...");
  await assert.rejects(
    () =>
      core.auto_film({
        title: "Paid Guard",
        idea: "Test",
        format: "trailer",
        mode: "draft_video",
        aspect_ratio: "16:9",
        offline: false,
        create_flow_project: true,
        add_captions: false,
        use_gemini_script: false,
      }),
    /acknowledge_cost/i,
  );

  const started = await core.auto_film({
    title: "Auto Storm",
    idea: "A courier crosses a neon storm to deliver a lost star map.",
    format: "trailer",
    mode: "free_animatic",
    aspect_ratio: "16:9",
    offline: true,
    create_flow_project: false,
    add_captions: false,
    use_gemini_script: false,
  });
  assert.equal(started.status, "running");

  let finalRun = null;
  const autoDeadline = Date.now() + 90_000;
  while (Date.now() < autoDeadline) {
    const st = await core.auto_status({ action: "status", run_id: started.id });
    finalRun = st.run;
    if (finalRun && finalRun.status !== "running") break;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(finalRun, "Expected auto_status to return run");
  assert.equal(finalRun.status, "done", `Expected done, got ${finalRun.status}: ${finalRun.error ?? ""}`);
  assert.ok(finalRun.master_path && existsSync(finalRun.master_path), "Expected master MP4 on disk");
  assert.ok(finalRun.feature_path && existsSync(finalRun.feature_path), "Expected feature.json on disk");

  const { stdout: autoProbeRaw } = await run(FFPROBE, [
    "-v",
    "error",
    "-show_streams",
    "-show_chapters",
    "-of",
    "json",
    finalRun.master_path,
  ]);
  const autoProbe = JSON.parse(autoProbeRaw);
  const autoV = autoProbe.streams.find((s) => s.codec_type === "video");
  const autoA = autoProbe.streams.find((s) => s.codec_type === "audio");
  assert.equal(autoV.codec_name, "h264");
  assert.equal(autoV.width, 1280);
  assert.equal(autoV.height, 720);
  assert.equal(autoA.codec_name, "aac");
  assert.equal(autoA.channels, 2);
  assert.ok(autoProbe.chapters.length >= 4);

  // ---------------------------------------------------------------------------
  console.log("Test 13: Feature-film agent audit fixes (agent continuation + extensions, stale master guard, failed extension sync, aspect warning)...");
  {
    const fAuditProj = "AgentAuditRegressions";
    const fAuditDir = join(outDir, fAuditProj);
    const fAuditScDir = join(fAuditDir, "scenes", "AUD-S1");
    mkdirSync(fAuditScDir, { recursive: true });
    const audClip1 = join(fAuditScDir, "c1.mp4");
    const audClip2 = join(fAuditScDir, "c2.mp4");
    await Promise.all([makeClip(audClip1, 0.5, 440), makeClip(audClip2, 0.5, 520)]);

    await core.queue_control({ action: "pause", reason: "Test 13 queue inspection" });
    const audPlan = await core.feature_plan({
      project: fAuditProj,
      title: "Agent Audit Feature",
      aspect_ratio: "16:9",
      keyframe_aspect_ratio: "21:9",
      characters: [{ name: "Kai", look: "Runner in navy windbreaker", flow_asset: "asset:Kai" }],
      acts: [
        {
          id: "act-a",
          title: "Act A",
          scenes: [
            {
              id: "AUD-S1",
              title: "Continuous Pursuit",
              shots: [
                { id: "A-01", prompt: "Kai sprints past neon lanterns", duration: 10, clip_path: audClip1, flow_title: "Audit-A01", status: "done" },
                {
                  id: "A-02",
                  prompt: "Kai vaults onto the footbridge",
                  duration: 10,
                  characters: ["Kai"],
                  continuation_mode: "agent_exact",
                  extensions: [{ prompt: "Kai keeps sprinting toward the overpass.", seconds: 5 }],
                },
              ],
            },
          ],
        },
      ],
    });
    assert.ok(
      audPlan.manifest.warnings.some((w) => /keyframe_aspect_ratio \(21:9\) differs from video aspect_ratio \(16:9\)/i.test(w)),
      "Expected keyframe_aspect_ratio vs aspect_ratio mismatch warning",
    );

    // Queue agent_exact continuation + Extend hop together
    const contBatch = await core.feature_shoot({
      project: fAuditProj,
      phase: "final",
      shot_ids: ["A-02"],
      acknowledge_cost: true,
      max_shots: 10,
      max_credits_per_shot: 35,
      engine: "auto",
      use_keyframes_as_first_frame: true,
      auto_1080p_free: true,
      force_paid_upscale: false,
    });
    assert.equal(contBatch.queued, 2, "Expected both continue job and chained extend job");
    const audQ = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
    const contJob = audQ.find((j) => j.id === contBatch.jobs[0].id);
    const contExtJob = audQ.find((j) => j.id === contBatch.jobs[1].id);
    assert.equal(contJob.params.continue_from, "Audit-A01");
    assert.equal(contJob.params.continue_mode, "exact");
    assert.equal(contExtJob.params.extend_from, contJob.id);
    assert.equal(contExtJob.params.duration, 5);

    for (const j of contBatch.jobs) await core.cancel({ job_id: j.id });

    // Failed extension job syncs shot status to 'failed'
    syncFeatureFromJobs(fAuditDir, [
      {
        id: "ext-fail-1",
        status: "failed",
        params: { prompt: "ext", type: "video", max_credits: 30, output_dir: fAuditScDir, file_stem: "x", feature_meta: { project: fAuditProj, phase: "extend", shot_id: "A-02", extension_index: 0 } },
        files: [],
        attempts: 1,
        error: "Simulated extension failure",
        createdAt: new Date().toISOString(),
      },
    ]);
    const failedSummary = summarizeFeature(loadFeature(fAuditDir));
    assert.ok(failedSummary.failed_shots.includes("A-02"), "Expected failed extension job to surface shot A-02 in failed_shots");

    // Assemble scene, then inject stale shot update and verify master refuses stale scenes until re-assembled
    await core.feature_plan({
      project: fAuditProj,
      acts: [
        {
          id: "act-a",
          title: "Act A",
          scenes: [
            {
              id: "AUD-S1",
              title: "Continuous Pursuit",
              shots: [
                { id: "A-01", prompt: "Kai sprints", clip_path: audClip1, status: "done" },
                { id: "A-02", prompt: "Kai vaults", clip_path: audClip2, status: "done" },
              ],
            },
          ],
        },
      ],
    });
    await core.feature_assemble({ project: fAuditProj, scope: "scene", scene_id: "AUD-S1" });
    const staleClip = join(fAuditScDir, "c2-v2.mp4");
    await makeClip(staleClip, 0.5, 620);
    syncFeatureFromJobs(fAuditDir, [
      {
        id: "vid-update-2",
        status: "done",
        params: { prompt: "v2", type: "video", max_credits: 24, output_dir: fAuditScDir, file_stem: "c2-v2", feature_meta: { project: fAuditProj, phase: "video", shot_id: "A-02", resolution: "720p" } },
        files: [staleClip],
        attempts: 1,
        createdAt: new Date().toISOString(),
      },
    ]);
    await assert.rejects(
      () => core.feature_assemble({ project: fAuditProj, scope: "master" }),
      /stale scene\(s\)/i,
    );
    await core.feature_assemble({ project: fAuditProj, scope: "scene", scene_id: "AUD-S1" });
    const freshMaster = await core.feature_assemble({ project: fAuditProj, scope: "master" });
    assert.ok(existsSync(freshMaster.output), "Expected master assembly to succeed after stale scene re-assembly");
    await core.queue_control({ action: "clear_finished" });
    await core.queue_control({ action: "resume" });
  }

  console.log("All 13 feature-film test suites passed!");
} finally {
  rmSync(root, { recursive: true, force: true });
}
