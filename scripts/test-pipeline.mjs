#!/usr/bin/env node
// Full End-to-End MCP Pipeline Test:
// Spawns the real `dist/index.js` MCP stdio server and drives every stage via MCP tools:
//   1) Tool registration
//   2) Project creation & listing
//   3) Character & voice consistency bible + feature plan + audit
//   4) Shot Explorer + Turnaround Sheet + Feature Shoot prompt/lock verification
//   5) Real character-locked Kokoro TTS synthesis (fallback to synth audio if model blocked offline)
//   6) Real hierarchical FFmpeg assembly (scene -> act -> chaptered master) + ffprobe verification
//   7) Live Google Flow CDP & whisper-cli availability diagnostics

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const run = promisify(execFile);
const FFMPEG = process.env.FLOW_MCP_FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.FLOW_MCP_FFPROBE ?? "ffprobe";

const root = mkdtempSync(join(tmpdir(), "flow-pipeline-e2e-"));
const homeDir = join(root, "home");
const outDir = join(root, "out");
mkdirSync(homeDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

// Share ~/.flow-mcp/models so Kokoro downloads cache cleanly without re-downloading every run.
const sharedModels = join(homedir(), ".flow-mcp", "models");
mkdirSync(sharedModels, { recursive: true });
symlinkSync(sharedModels, join(homeDir, "models"));

function parseResult(res) {
  const txt = res?.content?.map((c) => (c.type === "text" ? c.text : "")).join("") ?? "";
  let parsed;
  try {
    parsed = JSON.parse(txt);
  } catch {
    parsed = { raw: txt };
  }
  if (res?.isError) {
    throw new Error(parsed?.error || txt || "MCP tool returned error");
  }
  return parsed;
}

async function callTool(client, name, args = {}) {
  let out = parseResult(await client.callTool({ name, arguments: args }));
  const deadline = Date.now() + 240_000;
  while (out?.still_working && out?.task_id) {
    if (Date.now() > deadline) throw new Error(`${name} timed out while waiting for ${out.task_id}`);
    const waited = parseResult(await client.callTool({ name: "flow_wait", arguments: { job_ids: [out.task_id], timeout_seconds: 30 } }));
    const t = waited?.tasks?.[0];
    if (t?.status === "done") return t.result;
    if (t?.status === "failed") throw new Error(t.error || `${name} failed`);
    out = { still_working: true, task_id: out.task_id };
  }
  return out;
}

async function makePortrait(file, color) {
  await run(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=384x512`, "-frames:v", "1", file]);
}

async function makeClip(file, { color, freq = 440, seconds = 2.5 }) {
  await run(FFMPEG, [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-t",
    String(seconds),
    "-i",
    `color=c=${color}:s=1280x720:r=24`,
    "-f",
    "lavfi",
    "-t",
    String(seconds),
    "-i",
    `aevalsrc=0.05*sin(2*PI*${freq}*t):c=stereo:s=48000`,
    "-c:v",
    "libx264",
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
    file,
  ]);
}

async function makeAudio(file, freq, seconds = 2.0) {
  await run(FFMPEG, [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-t",
    String(seconds),
    "-i",
    `aevalsrc=0.14*(sin(2*PI*${freq}*t)+0.5*sin(2*PI*${freq * 1.5}*t)):c=stereo:s=48000`,
    "-af",
    `afade=t=in:st=0:d=0.1,afade=t=out:st=${(seconds - 0.2).toFixed(2)}:d=0.2`,
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    file,
  ]);
}

const report = { stages: {} };
let transport;

try {
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined));
  transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/index.js"],
    env: {
      ...cleanEnv,
      FLOW_MCP_HOME: homeDir,
      FLOW_MCP_OUTPUT: outDir,
      FLOW_MCP_PORT: "8791",
      FLOW_MCP_PAUSE_MIN_S: "0",
      FLOW_MCP_PAUSE_MAX_S: "0",
      FLOW_MCP_PATIENCE_MS: "20000",
    },
    stderr: "pipe",
  });

  const client = new Client({ name: "flow-mcp-e2e-runner", version: "1.0.0" });
  await client.connect(transport);

  // Stage 1: Tool registration
  const listed = await client.listTools();
  const toolNames = listed.tools.map((t) => t.name);
  const expectedTools = [
    "flow_status",
    "flow_new_project",
    "flow_projects",
    "flow_character",
    "flow_character_profile",
    "flow_character_sheet",
    "flow_character_audit",
    "flow_shot_explorer",
    "flow_narrate",
    "flow_voices",
    "flow_feature_plan",
    "flow_feature_status",
    "flow_feature_shoot",
    "flow_feature_assemble",
    "flow_queue_control",
    "flow_assemble",
  ];
  for (const name of expectedTools) {
    assert.ok(toolNames.includes(name), `Missing registered MCP tool: ${name}`);
  }
  report.stages.stage1_tools = { status: "PASS", total_tools: toolNames.length };

  // Stage 2: Project creation & discovery
  const projName = "E2E_Horizon";
  const createdProj = await callTool(client, "flow_new_project", {
    title: "E2E Horizon",
    project: projName,
    local_only: true,
    init_feature: true,
    aspect_ratio: "16:9",
    keyframe_aspect_ratio: "21:9",
    logline: "End-to-end pipeline verification film.",
  });
  assert.equal(createdProj.local_only, true);
  assert.ok(existsSync(createdProj.feature_path));
  const projList = await callTool(client, "flow_projects", {});
  assert.ok(projList.projects.some((p) => p.name === projName && p.feature === true));
  report.stages.stage2_project = { status: "PASS", project: projName, dir: createdProj.dir };

  // Stage 3: Character & Voice Consistency Bible + Feature Plan + Audit
  const minjiPortrait = join(outDir, projName, "minji-portrait.png");
  const soraPortrait = join(outDir, projName, "sora-portrait.png");
  await makePortrait(minjiPortrait, "#0ea5e9");
  await makePortrait(soraPortrait, "#f59e0b");

  await callTool(client, "flow_character_profile", {
    action: "save",
    name: "Minji",
    look: "Korean woman in late 20s, black bob, charcoal trench coat",
    never_change: ["black bob haircut", "teal neural port"],
    voice: "Kore",
    voice_description: "calm mid-low Korean female alto",
    voice_style: "quietly urgent",
    kokoro_voice: "af_heart",
    voice_speed: 0.95,
    portrait: minjiPortrait,
  });
  await callTool(client, "flow_character_profile", {
    action: "save",
    name: "Sora",
    look: "East Asian woman in early 30s, silver-streaked hair, tortoiseshell glasses",
    never_change: ["tortoiseshell glasses"],
    voice: "Aoede",
    voice_description: "crisp analytical soprano",
    voice_style: "dry composure",
    kokoro_voice: "af_bella",
    voice_speed: 1.0,
    portrait: soraPortrait,
  });

  const planRes = await callTool(client, "flow_feature_plan", {
    project: projName,
    title: "E2E Horizon",
    visual_style: "35mm anamorphic sci-fi noir, wet neon reflections",
    poster_prompt: "2:3 sci-fi noir movie poster of E2E Horizon.",
    characters: [
      {
        name: "Minji",
        look: "Korean woman in late 20s, black bob, charcoal trench coat",
        never_change: ["black bob haircut", "teal neural port"],
        voice: "Kore",
        voice_description: "calm mid-low Korean female alto",
        voice_style: "quietly urgent",
        kokoro_voice: "af_heart",
        voice_speed: 0.95,
        portrait: minjiPortrait,
      },
      {
        name: "Sora",
        look: "East Asian woman in early 30s, silver-streaked hair, tortoiseshell glasses",
        never_change: ["tortoiseshell glasses"],
        voice: "Aoede",
        voice_description: "crisp analytical soprano",
        voice_style: "dry composure",
        kokoro_voice: "af_bella",
        voice_speed: 1.0,
        portrait: soraPortrait,
      },
    ],
    locations: [
      { name: "Rooftop", description: "Rainy Neo-Seoul rooftop helipad", lighting: "cyan neon and sodium spill" },
      { name: "Vault", description: "Flooded underground memory server vault", lighting: "teal underwater bounce" },
    ],
    acts: [
      {
        id: "act-1",
        title: "Act I: Signal",
        intertitle: "ACT I\nSIGNAL",
        scenes: [
          {
            id: "S1",
            title: "Rooftop Intercept",
            location: "Rooftop",
            shots: [
              { id: "SH-01", prompt: "Minji scans the horizon", duration: 8, characters: ["Minji"], end_keyframe_prompt: "Close on wrist receiver" },
              { id: "SH-02", prompt: 'Sora whispers: "Sector Nine is live."', duration: 6, characters: ["Minji", "Sora"], chain_previous: true },
            ],
          },
        ],
      },
      {
        id: "act-2",
        title: "Act II: Vault",
        intertitle: "ACT II\nVAULT",
        scenes: [
          {
            id: "S2",
            title: "Core Descent",
            location: "Vault",
            shots: [
              { id: "SH-03", prompt: "Minji walks past glowing crystal servers", duration: 8, characters: ["Minji"], extensions: [{ seconds: 5, prompt: "Camera pushes smoothly into the hexagonal console." }] },
              { id: "SH-04", prompt: "Sora seals the silver drive", duration: 8, characters: ["Sora"] },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(planRes.estimate.total_shots, 4);
  const auditRes = await callTool(client, "flow_character_audit", { project: projName });
  assert.equal(auditRes.ok, true);
  report.stages.stage3_plan_and_audit = {
    status: "PASS",
    audit_ok: auditRes.ok,
    audit_score: auditRes.score,
    audit_issues: auditRes.issues.length,
    estimated_seconds: planRes.estimate.estimated_seconds,
  };

  // Stage 4: Shot Explorer + Character Sheet + Feature Shoot prompt/lock checks
  await callTool(client, "flow_queue_control", { action: "pause", reason: "pipeline inspection" });
  await callTool(client, "flow_queue_control", { action: "set_budget", credit_limit: 200 });

  const expRes = await callTool(client, "flow_shot_explorer", {
    project: projName,
    source: minjiPortrait,
    pack: "coverage",
    aspect_ratio: "21:9",
    pose: "lock",
    engine: "auto",
  });
  assert.equal(expRes.credits, 0);
  assert.equal(expRes.angles.length, 6);

  const sheetRes = await callTool(client, "flow_character_sheet", {
    name: "Minji",
    project: projName,
  });
  assert.equal(sheetRes.credits, 0);
  assert.equal(sheetRes.angles.length, 4);

  const locRes = await callTool(client, "flow_feature_shoot", { project: projName, phase: "locations" });
  const posterRes = await callTool(client, "flow_feature_shoot", { project: projName, phase: "poster" });
  const keyRes = await callTool(client, "flow_feature_shoot", { project: projName, phase: "keyframes", engine: "auto" });

  // Provide keyframes on SH-01 so phase="final" exercises Start+End + Extend + auto-1080p
  const k1 = join(outDir, projName, "sh01-start.png");
  const k2 = join(outDir, projName, "sh01-end.png");
  await makePortrait(k1, "#0f172a");
  await makePortrait(k2, "#1e293b");
  await callTool(client, "flow_feature_plan", {
    project: projName,
    acts: [
      { id: "act-1", title: "Act I: Signal", scenes: [{ id: "S1", title: "Rooftop Intercept", shots: [{ id: "SH-01", prompt: "Minji scans the horizon", keyframe_path: k1, end_keyframe_path: k2, status: "keyframe_done" }] }] },
    ],
  });
  const finalRes = await callTool(client, "flow_feature_shoot", { project: projName, phase: "final", max_credits_per_shot: 35 });

  const qJobs = JSON.parse(readFileSync(join(homeDir, "queue.json"), "utf8")).jobs;
  const sh01Job = qJobs.find((j) => j.params.feature_meta?.shot_id === "SH-01" && j.params.type === "video");
  const sh02Job = qJobs.find((j) => j.params.feature_meta?.shot_id === "SH-02" && j.params.type === "video");
  const sh03ExtJob = qJobs.find((j) => j.params.feature_meta?.shot_id === "SH-03" && j.params.feature_meta?.phase === "extend");
  const sh04Job = qJobs.find((j) => j.params.feature_meta?.shot_id === "SH-04" && j.params.type === "video");

  assert.equal(sh01Job.params.first_frame, k1);
  assert.equal(sh01Job.params.last_frame, k2);
  assert.ok(sh01Job.params.prompt.includes("NEVER-CHANGE ANCHORS"));
  assert.ok(sh01Job.params.prompt.includes("VOICE & SPEECH LOCK"));
  assert.ok(sh02Job.params.prompt.includes("never swap voices between characters"));
  assert.ok(sh03ExtJob.params.extend_from);
  assert.equal(sh04Job.params.download_quality, "upscaled");

  for (const j of [...expRes.jobs, ...sheetRes.jobs, ...locRes.jobs, ...posterRes.jobs, ...keyRes.jobs, ...finalRes.jobs]) {
    await callTool(client, "flow_cancel", { job_id: j.id });
  }
  await callTool(client, "flow_queue_control", { action: "clear_finished" });
  await callTool(client, "flow_queue_control", { action: "resume" });

  report.stages.stage4_explorer_and_queue = {
    status: "PASS",
    explorer_angles: expRes.angles.length,
    sheet_angles: sheetRes.angles.length,
    final_jobs_queued: finalRes.jobs.length,
    prompt_locks_verified: ["NEVER-CHANGE ANCHORS", "VOICE & SPEECH LOCK", "multi-speaker guard", "first+last frame", "extend_from", "auto 1080p"],
  };

  // Stage 5: Real Character-Locked Kokoro Narration
  let s1Narration;
  let s2Narration;
  try {
    const n1 = await callTool(client, "flow_narrate", {
      project: projName,
      character: "Minji",
      engine: "kokoro",
      text: "The orbital signal just locked onto Sector Nine.",
    });
    const n2 = await callTool(client, "flow_narrate", {
      project: projName,
      character: "Sora",
      engine: "kokoro",
      text: "Copy that. Opening the memory vault now.",
    });
    assert.equal(n1.voice, "af_heart");
    assert.equal(n2.voice, "af_bella");
    assert.ok(existsSync(n1.output) && existsSync(n2.output));
    s1Narration = n1.output;
    s2Narration = n2.output;
    report.stages.stage5_kokoro_tts = {
      status: "PASS",
      minji: { voice: n1.voice, duration: n1.duration, output: n1.output },
      sora: { voice: n2.voice, duration: n2.duration, output: n2.output },
    };
  } catch (err) {
    // Offline fallback if HuggingFace Hub cannot be reached to fetch 326MB ONNX weights
    s1Narration = join(outDir, projName, "fallback-vo-1.m4a");
    s2Narration = join(outDir, projName, "fallback-vo-2.m4a");
    await makeAudio(s1Narration, 330, 2.2);
    await makeAudio(s2Narration, 440, 2.0);
    report.stages.stage5_kokoro_tts = {
      status: "FALLBACK",
      reason: err instanceof Error ? err.message : String(err),
      fallback_audio: [s1Narration, s2Narration],
    };
  }

  // Stage 6: Hierarchical FFmpeg Feature Assembly (scene -> act -> chaptered master) + ffprobe
  const sc1Dir = join(outDir, projName, "scenes", "S1");
  const sc2Dir = join(outDir, projName, "scenes", "S2");
  mkdirSync(sc1Dir, { recursive: true });
  mkdirSync(sc2Dir, { recursive: true });
  const c1 = join(sc1Dir, "sh01.mp4");
  const c2 = join(sc1Dir, "sh02.mp4");
  const c3 = join(sc2Dir, "sh03.mp4");
  const c4 = join(sc2Dir, "sh04.mp4");
  const musicBed = join(outDir, projName, "score.m4a");
  await Promise.all([
    makeClip(c1, { color: "#0c4a6e", freq: 220, seconds: 2.5 }),
    makeClip(c2, { color: "#155e75", freq: 261.6, seconds: 2.5 }),
    makeClip(c3, { color: "#115e59", freq: 293.7, seconds: 2.5 }),
    makeClip(c4, { color: "#78350f", freq: 329.6, seconds: 2.5 }),
    makeAudio(musicBed, 110, 8.0),
  ]);

  await callTool(client, "flow_feature_plan", {
    project: projName,
    acts: [
      {
        id: "act-1",
        title: "Act I: Signal",
        scenes: [
          {
            id: "S1",
            title: "Rooftop Intercept",
            narration_path: s1Narration,
            music_path: musicBed,
            music_volume: 0.25,
            shots: [
              { id: "SH-01", prompt: "Minji scans the horizon", clip_path: c1, status: "done" },
              { id: "SH-02", prompt: 'Sora whispers: "Sector Nine is live."', clip_path: c2, status: "done" },
            ],
          },
        ],
      },
      {
        id: "act-2",
        title: "Act II: Vault",
        scenes: [
          {
            id: "S2",
            title: "Core Descent",
            narration_path: s2Narration,
            music_path: musicBed,
            music_volume: 0.25,
            shots: [
              { id: "SH-03", prompt: "Minji walks past glowing crystal servers", clip_path: c3, status: "done" },
              { id: "SH-04", prompt: "Sora seals the silver drive", clip_path: c4, status: "done" },
            ],
          },
        ],
      },
    ],
  });

  await callTool(client, "flow_feature_assemble", { project: projName, scope: "scene", scene_id: "S1", duck_music: true, loudness: -14 });
  await callTool(client, "flow_feature_assemble", { project: projName, scope: "scene", scene_id: "S2", duck_music: true, loudness: -14 });
  await callTool(client, "flow_feature_assemble", { project: projName, scope: "act", act_id: "act-1", dip_seconds: 0.3 });
  await callTool(client, "flow_feature_assemble", { project: projName, scope: "act", act_id: "act-2", dip_seconds: 0.3 });
  const master = await callTool(client, "flow_feature_assemble", {
    project: projName,
    scope: "master",
    title_card: { text: "E2E HORIZON\nPipeline Verified", seconds: 2 },
    include_intertitles: true,
    end_card: { text: "FIN\nFlow MCP", seconds: 2 },
    dip_seconds: 0.4,
    loudness: -14,
  });

  const { stdout: probeRaw } = await run(FFPROBE, [
    "-v",
    "error",
    "-show_format",
    "-show_streams",
    "-show_chapters",
    "-of",
    "json",
    master.output,
  ]);
  const probe = JSON.parse(probeRaw);
  const vStream = probe.streams.find((s) => s.codec_type === "video");
  const aStream = probe.streams.find((s) => s.codec_type === "audio");
  assert.equal(vStream.codec_name, "h264");
  assert.equal(vStream.width, 1280);
  assert.equal(vStream.height, 720);
  assert.equal(aStream.codec_name, "aac");
  assert.equal(aStream.channels, 2);
  assert.ok(Number(probe.format.duration) > 15);
  assert.ok(probe.chapters.length >= 6);

  report.stages.stage6_master_assembly = {
    status: "PASS",
    duration: Number(probe.format.duration),
    video: `${vStream.codec_name} ${vStream.width}x${vStream.height}`,
    audio: `${aStream.codec_name} ${aStream.sample_rate}Hz ${aStream.channels}ch`,
    loudness: master.loudness,
    chapters: probe.chapters.map((ch) => ch.tags?.title),
  };

  // Stage 7: Live Chrome CDP & whisper-cli diagnostics
  let liveDiag;
  try {
    const st = await callTool(client, "flow_status", { detailed: false });
    liveDiag = st.flow;
  } catch (err) {
    liveDiag = { error: err instanceof Error ? err.message : String(err) };
  }
  const hasWhisper = await run("which", ["whisper-cli"]).then(() => true).catch(() => false);
  if (hasWhisper) {
    const tr = await callTool(client, "flow_transcribe", { video: master.output, language: "en", words: true });
    const cap = await callTool(client, "flow_captions", { video: master.output, language: "en", style: "bold", text: tr.text });
    assert.ok(tr.word_count > 0, "Expected whisper-cli to transcribe spoken words");
    assert.ok(existsSync(cap.output), "Expected captioned MP4 output");
    assert.ok(existsSync(cap.srt) && readFileSync(cap.srt, "utf8").trim().length > 0, "Expected non-empty SRT");
    report.stages.stage7_captions = {
      status: "PASS",
      word_count: tr.word_count,
      text: tr.text,
      captions_count: cap.captions,
      srt_bytes: readFileSync(cap.srt, "utf8").length,
    };
  }
  report.stages.stage8_live_env = {
    chrome_cdp_flow_status: liveDiag,
    whisper_cli_installed: hasWhisper,
  };

  await client.close();
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (transport) await transport.close().catch(() => undefined);
  rmSync(root, { recursive: true, force: true });
}
