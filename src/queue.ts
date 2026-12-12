import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { HOME_DIR } from "./chrome.js";

export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface FeatureJobMeta {
  project: string;
  phase: "location" | "keyframe" | "end_keyframe" | "poster" | "video" | "extend" | "restyle" | "upscale";
  shot_id?: string;
  shot_ids?: string[];
  agent_numbers?: number[];
  resolution?: "360p" | "720p";
  location_name?: string;
  extension_index?: number;
}

export interface SceneParams {
  prompt: string;
  type: "video" | "image";
  max_credits: number;
  duration?: number;
  resolution?: "360p" | "720p";
  model?: string;
  aspect_ratio?: string;
  variants?: number;
  first_frame?: string;
  first_frame_at?: number;
  last_frame?: string;
  reference_images?: string[];
  chain_from?: string;
  reference_from?: string;
  edit_asset?: string;
  // Title of a video in the Flow project to lengthen with Flow's Extend; `duration` is the seconds to add (3-10).
  extend_asset?: string;
  // Job id of the base clip in this queue; resolved to its Flow tile title right before runExtend(job).
  extend_from?: string;
  agent_scenes?: string[];
  // The scene number each agent scene is saved as. A retry of scenes 7 and 12 keeps scene-07 and scene-12; without it
  // the numbers run on from file_stem.
  agent_numbers?: number[];
  // Reference images for an agent batch: attached once as ingredients in the agent composer (absolute paths, uploaded
  // once, or "asset:<title>"), with a short name each, plus which of them every scene uses (names, per scene).
  agent_refs?: { image: string; name: string }[];
  agent_scene_refs?: string[][];
  // Flow asset names of agent_refs after upload, so a retry round re-attaches without uploading again.
  agent_ref_assets?: string[];
  continue_from?: string;
  // Job id of the preceding clip in this queue; resolved to its Flow tile title right before runContinue(job).
  continue_from_job?: string;
  attach?: string[];
  continue_mode?: "exact" | "likeness";
  upscale_asset?: string;
  retries?: number;
  download_quality?: "original" | "upscaled";
  output_dir: string;
  file_stem: string;
  feature_meta?: FeatureJobMeta;
}

export interface Job {
  id: string;
  status: JobStatus;
  params: SceneParams;
  files: string[];
  attempts: number;
  credits?: number;
  progress?: string;
  note?: string;
  error?: string;
  // Scene numbers a batch still could not make after all its own retries; flow_retry redoes just these.
  failed_scenes?: number[];
  createdAt: string;
  finishedAt?: string;
}

export type JobRunner = (job: Job) => Promise<string[]>;

export interface QueueOptions {
  stateFile?: string | null;
  onUpdate?: (job: Job) => void;
}

export interface QueueState {
  paused: boolean;
  paused_reason: string | null;
  credit_limit: number | null;
  session_credits_spent: number;
  remaining_budget: number | null;
  counts: Record<JobStatus, number>;
}

// Flow is driven like a careful person would: one generation at a time, with a
// randomised pause between them.
const PAUSE_MIN_MS = Number(process.env.FLOW_MCP_PAUSE_MIN_S ?? 25) * 1000;
const PAUSE_MAX_MS = Number(process.env.FLOW_MCP_PAUSE_MAX_S ?? 70) * 1000;
const MAX_PERSISTED_JOBS = 2000;

export class JobQueue {
  private jobs = new Map<string, Job>();
  private working = false;
  private lastFinished = 0;
  private stateFile: string | null;
  private onUpdate?: (job: Job) => void;
  paused = false;
  pausedReason: string | null = null;
  creditLimit: number | null = null;
  sessionCreditsSpent = 0;

  constructor(private runner: JobRunner, options: QueueOptions = {}) {
    this.stateFile = options.stateFile === undefined ? join(HOME_DIR, "queue.json") : options.stateFile;
    this.onUpdate = options.onUpdate;
    this.loadState();
  }

  private loadState(): void {
    if (!this.stateFile || !existsSync(this.stateFile)) return;
    try {
      const raw = JSON.parse(readFileSync(this.stateFile, "utf8")) as {
        creditLimit?: number | null;
        sessionCreditsSpent?: number;
        jobs?: Job[];
      };
      this.creditLimit = typeof raw.creditLimit === "number" ? raw.creditLimit : null;
      this.sessionCreditsSpent = typeof raw.sessionCreditsSpent === "number" ? raw.sessionCreditsSpent : 0;
      const now = new Date().toISOString();
      let queuedCount = 0;
      for (const job of (raw.jobs ?? []).slice(-MAX_PERSISTED_JOBS)) {
        if (!job?.id || !job.params) continue;
        if (job.status === "running") {
          job.status = "failed";
          job.error = "Server restarted while this job was running — check flow_assets / flow_download before retrying so credits are not spent twice.";
          job.finishedAt = now;
        } else if (job.status === "queued") {
          queuedCount++;
        }
        this.jobs.set(job.id, job);
      }
      if (queuedCount > 0) {
        this.paused = true;
        this.pausedReason = `Restored ${queuedCount} queued job(s) from previous session — resume the queue to continue.`;
      }
    } catch {
      // Ignore corrupt state file rather than blocking startup.
    }
  }

  private saveState(): void {
    if (!this.stateFile) return;
    try {
      mkdirSync(dirname(this.stateFile), { recursive: true });
      const tmp = `${this.stateFile}.tmp`;
      writeFileSync(
        tmp,
        JSON.stringify(
          {
            version: 1,
            creditLimit: this.creditLimit,
            sessionCreditsSpent: this.sessionCreditsSpent,
            jobs: this.list().slice(-MAX_PERSISTED_JOBS),
          },
          null,
          2,
        ),
      );
      renameSync(tmp, this.stateFile);
    } catch {
      // Persistence is best-effort.
    }
  }

  add(params: SceneParams): Job {
    const job: Job = {
      id: randomUUID().slice(0, 8),
      status: "queued",
      params,
      files: [],
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    this.jobs.set(job.id, job);
    this.saveState();
    void this.work();
    return job;
  }

  get busy(): boolean {
    return this.list().some((j) => j.status === "running");
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  list(): Job[] {
    return [...this.jobs.values()];
  }

  pause(reason = "Paused by user"): QueueState {
    this.paused = true;
    this.pausedReason = reason;
    this.saveState();
    return this.getState();
  }

  resume(): QueueState {
    this.paused = false;
    this.pausedReason = null;
    this.saveState();
    void this.work();
    return this.getState();
  }

  clearFinished(): { removed: number; state: QueueState } {
    let removed = 0;
    for (const [id, job] of this.jobs.entries()) {
      if (job.status === "done" || job.status === "failed" || job.status === "cancelled") {
        this.jobs.delete(id);
        removed++;
      }
    }
    this.saveState();
    return { removed, state: this.getState() };
  }

  setCreditLimit(limit: number | null): QueueState {
    this.creditLimit = limit;
    if (limit !== null) this.sessionCreditsSpent = 0;
    if (this.paused && this.pausedReason?.startsWith("Credit budget reached")) {
      this.paused = false;
      this.pausedReason = null;
      void this.work();
    }
    this.saveState();
    return this.getState();
  }

  getState(): QueueState {
    const counts: Record<JobStatus, number> = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
    for (const j of this.jobs.values()) counts[j.status]++;
    return {
      paused: this.paused,
      paused_reason: this.pausedReason,
      credit_limit: this.creditLimit,
      session_credits_spent: this.sessionCreditsSpent,
      remaining_budget: this.creditLimit === null ? null : Math.max(0, this.creditLimit - this.sessionCreditsSpent),
      counts,
    };
  }

  // Puts a failed or cancelled job back in line with the same settings and file name.
  retry(id: string): Job | undefined {
    const job = this.jobs.get(id);
    if (job && (job.status === "failed" || job.status === "cancelled")) {
      job.status = "queued";
      job.error = undefined;
      job.finishedAt = undefined;
      this.saveState();
      void this.work();
    }
    return job;
  }

  cancel(id: string): Job | undefined {
    const job = this.jobs.get(id);
    if (job && job.status === "queued") {
      job.status = "cancelled";
      job.finishedAt = new Date().toISOString();
      this.saveState();
    }
    return job;
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      for (;;) {
        if (this.paused) return;
        const job = this.list().find((j) => j.status === "queued");
        if (!job) return;
        if (this.lastFinished) {
          const pause = PAUSE_MIN_MS + Math.random() * (PAUSE_MAX_MS - PAUSE_MIN_MS);
          const remaining = this.lastFinished + pause - Date.now();
          if (remaining > 0) {
            const prevReason = this.pausedReason;
            this.pausedReason = `pacing: next generation in ${Math.ceil(remaining / 1000)}s`;
            await new Promise((r) => setTimeout(r, remaining));
            if (this.paused) {
              if (!this.pausedReason || this.pausedReason.startsWith("pacing:")) this.pausedReason = prevReason ?? "Paused by user";
              return;
            }
            this.pausedReason = null;
          }
        }
        if (this.paused) return;
        if (job.status !== "queued") continue;
        job.status = "running";
        job.attempts++;
        this.saveState();
        this.onUpdate?.(job);
        try {
          job.files = await this.runner(job);
          job.status = "done";
          job.error = undefined;
          this.sessionCreditsSpent += job.credits ?? 0;
        } catch (err) {
          job.error = err instanceof Error ? err.message : String(err);
          // Failed tiles are already retried inside Flow (its own Retry button); only an agent that produced nothing
          // is re-queued here. Timeouts are never retried automatically: they may still have spent credits.
          const retryable = /agent finished without creating/i.test(job.error);
          job.status = retryable && job.attempts <= (job.params.retries ?? 1) ? "queued" : "failed";
        }
        job.finishedAt = new Date().toISOString();
        this.lastFinished = Date.now();
        if (job.status === "done" && this.creditLimit !== null && this.sessionCreditsSpent >= this.creditLimit) {
          this.paused = true;
          this.pausedReason = `Credit budget reached (${this.sessionCreditsSpent}/${this.creditLimit} credits) — call flow_queue_control resume or raise budget to continue.`;
        }
        this.saveState();
        this.onUpdate?.(job);
      }
    } finally {
      this.working = false;
    }
  }
}
