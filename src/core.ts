import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { assemble, concatReels, voiceTrack } from "./assemble.js";
import { GEMINI_VOICES, geminiKey, speakWithGemini } from "./gemini.js";
import { KOKORO_DEFAULT_VOICE, KOKORO_MB, KOKORO_VOICES, kokoroReady, speakWithKokoro } from "./kokoro.js";
import { extractFirstFrame, extractFrameAt, extractLastFrame } from "./chain.js";
import { burnCaptions, captionedName, transcribe } from "./captions.js";
import {
  composeShotPrompt,
  estimateExtensionCredits,
  estimateFeature,
  estimateShotCredits,
  flowTitleOf,
  listFeatureProjects,
  loadFeature,
  mergeFeaturePlan,
  safeId,
  saveFeature,
  shotTotalDuration,
  summarizeFeature,
  syncFeatureFromJobs,
  type FeatureScene,
  type FeatureShot,
} from "./feature.js";
import {
  SHOT_ANGLES,
  SHOT_PACKS,
  buildExplorerPrompt,
  resolveAngles,
} from "./explorer.js";
import {
  auditCharacterConsistency,
  buildCharacterVoiceLock,
  buildIdentityAnchors,
  deleteCharacterProfile,
  getCharacterProfile,
  listCharacterProfiles,
  saveCharacterProfile,
} from "./characters.js";
import { AutoPilot } from "./autopilot.js";
import { presenter } from "./presenter.js";
import { CLASSIC_ASPECTS, IMAGE_ASPECTS, characterLook, createCharacter, createProject, downloadAsset, downloadCollection, trashAsset, editCharacter, getFlowState, listAssets, forgetCharacter, listCharacters, rememberCharacter, runAgentBatch, runContinue, runEdit, runExtend, runGeneration } from "./flow.js";
import { JobQueue, type Job } from "./queue.js";
import { BIN, COMPUTER } from "./platform.js";
import { TECHNIQUES, techniqueById } from "./techniques.js";

export const OUTPUT_ROOT = process.env.FLOW_MCP_OUTPUT ?? join(homedir(), "flow-mcp-out");
const words = (s: string) => s.split(/[^a-z0-9]+/i).filter((w) => w.length > 3).map((w) => w.toLowerCase());

export const projectDir = (project: string) => resolve(OUTPUT_ROOT, project.replace(/[^\w.-]+/g, "_"));

const sceneSchema = z.object({
  prompt: z.string().min(1).describe("Full English prompt for one clip: action, shot and camera move, location, style, light, sound."),
  type: z.enum(["video", "image"]).default("video"),
  model: z
    .string()
    .optional()
    .describe("Model label as shown in Flow, e.g. 'Omni 1.2 Flash' (Flow's default video model since 2026-11-21), 'Veo 3.1 - Lite', 'Nano Banana 3', 'Nano Banana 2.1' (Nano Banana Pro leaves Flow on 2026-12-22). Images default to the newest Nano Banana (Nano Banana 3 since 2026-12-08); video omitted keeps Flow's current model."),
  aspect_ratio: z.enum(IMAGE_ASPECTS).optional().describe("Images: 21:9, 16:9, 4:3, 3:2, 5:4, 4:1, 8:1, 9:16, 3:4, 2:3, 4:5, 1:4, 1:8 or 1:1 (all but 16:9, 9:16, 4:3, 3:4 and 1:1 need Nano Banana 3, the default, or 2.1). Video: 16:9 or 9:16 only."),
  duration: z.number().int().min(3).max(15).optional().describe("Video length in seconds. Omni 1.2 Flash: any whole second from 3 to 15. Leave it out for Veo 3.1 - Lite."),
  resolution: z.enum(["360p", "720p"]).optional().describe("Video resolution. Omni models only."),
  max_credits: z.number().int().min(0).default(25).describe("Safety cap: the scene is skipped (nothing spent) if Flow quotes more credits than this."),
  variants: z.number().int().min(1).max(4).optional().describe("Outputs per prompt (each one spends credits). Default 1."),
  first_frame: z
    .string()
    .optional()
    .describe("First frame: absolute image path, 'asset:<title>' for an image already in the Flow project, or the absolute path of a finished clip (.mp4) to start exactly on its last frame - chain_previous across separate calls."),
  first_frame_at: z
    .number()
    .min(0)
    .optional()
    .describe("When first_frame is a clip: start from the frame at this second instead of its last frame, e.g. right where the speech ends, so dead time at the end of a take is skipped. Cut that clip at the same second in flow_assemble's `trims` and the join stays invisible."),
  last_frame: z
    .string()
    .optional()
    .describe("Last frame: absolute image path, 'asset:<title>', or the absolute path of a finished clip (.mp4) to end exactly where that clip begins. With first_frame set to the clip before, this redoes a middle clip and keeps both cuts invisible."),
  reference_images: z
    .array(z.string())
    .max(3)
    .optional()
    .describe(
      "Reference media: absolute image paths, or 'asset:<title>' for media or characters already in the Flow project. Flow's COMPOSER takes references OR first/last frames on a video scene, never both, so with frames set these are skipped and the job says so. Flow itself can do both via agent mode (save the last frame, Animate it, then add the character).",
    ),
  download_quality: z.enum(["original", "upscaled"]).optional().describe("'upscaled' fetches 1080p video (paid plan; free up to 10 s, then 1 credit/s) or 2K image (free), slower. Default original."),
  retries: z.number().int().min(0).max(3).default(1).describe("Automatic retries when Flow itself reports the generation failed."),
  technique: z.string().optional().describe("Id from flow_techniques (e.g. 'orbit-360'); its exact phrase is appended to the prompt. One per scene."),
  on_screen_text: z
    .boolean()
    .optional()
    .describe("Video only: true when words SHOULD appear in the picture (a sign, a title card). By default every video prompt forbids subtitles and on-screen text, because Omni otherwise burns in its own garbled captions."),
  outfit: z
    .string()
    .max(300)
    .optional()
    .describe("What a referenced character wears in this scene when it differs from their saved look, e.g. 'a plain cream crewneck sweatshirt'. The character lock then keeps face, hair and build but takes the clothes from here."),
  reference_previous: z
    .boolean()
    .optional()
    .describe("Use the previous scene's finished image as an extra reference, so this scene inherits its exact drawing of the characters, style and palette. Best way to keep a set of stills on-model."),
  chain_previous: z
    .boolean()
    .optional()
    .describe("Continue the previous scene in this call: its last frame becomes this scene's first frame. Not valid on the first scene or together with first_frame."),
});

// Raw shapes double as MCP input schemas and, wrapped in z.object, as HTTP body validators.
const captionFields = {
  video: z.string().min(1).describe("Absolute path of the video to caption: any MP4 or MOV on this computer, such as a film made with flow_assemble."),
  style: z
    .enum(["bold", "highlight", "reveal", "clean", "boxed"])
    .default("bold")
    .describe(
      "bold: big capitals, 1-3 words at a time, the spoken word lights up (the short-form look). highlight: the spoken word sits on a coloured block. reveal: words appear as they are said. clean: classic subtitles. boxed: white words on a dark band.",
    ),
  position: z
    .union([z.enum(["bottom", "middle", "top"]), z.number().min(0).max(100)])
    .default("bottom")
    .describe("bottom, middle or top - or a number for an exact height: how far down the frame the middle of the caption sits, 0 = top edge, 100 = bottom edge."),
  size: z
    .union([z.enum(["small", "medium", "large"]), z.number().min(40).max(250)])
    .default("medium")
    .describe("small, medium, large, or a percentage of the style's normal size (100 = medium, 150 = half again as big)."),
  lead: z
    .number()
    .min(-0.5)
    .max(0.5)
    .optional()
    .describe("Seconds the highlight runs ahead of the voice. Default 0.12; raise it if words still light up late, lower it if early."),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Highlight colour as #RRGGBB, for bold, highlight and reveal."),
  letters: z
    .enum(["as_said", "capitals", "lowercase"])
    .optional()
    .describe("as_said keeps normal capitals (sentence starts, names); capitals is the high-energy short-form look; lowercase is the calm, casual look, and names still keep their capital in it. Default: capitals for bold, as_said for the rest."),
  names: z
    .array(z.string().min(1))
    .max(500)
    .optional()
    .describe("Lowercase only: names to keep capitalised even where they start a sentence (e.g. [\"Juno\"]). Names in the middle of a sentence are found by themselves."),
  text: z.string().max(500_000).optional().describe("Corrected words, to fix anything misheard. Timings are kept for every word that still matches; a line break starts a new caption."),
  words: z
    .array(z.object({ text: z.string().min(1), start: z.number().min(0), end: z.number().min(0) }))
    .max(100_000)
    .optional()
    .describe("Word timings to use instead of hearing the whole video, e.g. from flow_transcribe on each clip of a joined film, shifted by where each clip starts in it. Use it when the film's own sound (music, a train, crowd) throws the timing off. text still corrects the words on top."),
  language: z
    .string()
    .default("auto")
    .describe(
      "Spoken language as a code: en, es, fr, de, pt, tr, ja, zh, ar... Pass it whenever you know it. auto detects it (a 60 MB detector downloads once). English uses a 148 MB model; every other language a 574 MB one, each downloaded the first time.",
    ),
};

export const shapes = {
  status: { detailed: z.boolean().default(true).describe("false skips the plan/credits readout, which briefly opens Flow's account panel.") },
  generate: {
    project: z.string().min(1).describe("Folder name for the downloaded clips, e.g. 'HotelPromo'."),
    scenes: z.array(sceneSchema).min(1).max(1000),
  },
  wait: {
    job_ids: z.array(z.string()).optional().describe("Job ids from a queued call, or the task_id of a call that answered still_working. Default: every queued job."),
    timeout_seconds: z.number().int().min(5).max(900).default(40).describe("An MCP call returns after at most 40 s whatever this says, so call again until finished is true."),
  },
  cancel: { job_id: z.string() },
  retry: { job_ids: z.array(z.string()).optional().describe("Jobs to re-queue. Default: every failed job.") },
  assets: { kind: z.enum(["image", "video", "scene"]).optional() },
  download: {
    project: z.string().min(1).describe("Local folder name under the output root."),
    assets: z.array(z.string().min(1)).max(500).default([]).describe("Titles (or title prefixes) from flow_assets, in the order they should be numbered."),
    quality: z.enum(["original", "upscaled"]).default("original"),
    collection: z
      .string()
      .min(1)
      .optional()
      .describe("Name of a Flow collection: every image in it comes down in ONE ZIP (originals), each under its own title. Use it to fetch a batch whose download stopped."),
  },
  assemble: {
    project: z.string().min(1).describe("Same project name used in flow_generate."),
    clips: z.array(z.string()).optional().describe("Absolute clip paths in play order. Default: every scene-NN.mp4 in the project folder (first variant of each)."),
    music: z.string().optional().describe("Absolute path to a music file; looped and trimmed to the film length."),
    music_volume: z.number().min(0).max(1).default(0.25),
    end_hold: z.object({ seconds: z.number().min(0).max(10), fade: z.number().min(0).max(10).optional() }).optional().describe("Hold the last frame this many seconds at the end, fading to black over its last `fade` seconds."),
    music_curve: z.array(z.object({ at: z.number().min(0), volume: z.number().min(0).max(2) })).optional().describe("Music level over the film on top of music_volume: {at: seconds, volume}, straight lines between points. Fade in, drop for a quiet moment, rise for the ending."),
    duck_music: z.boolean().optional().describe("Pull the music down automatically while the voiceover speaks, and let it back up in the gaps."),
    clip_volume: z
      .number()
      .min(0)
      .max(1)
      .default(1)
      .describe("Volume of the clips' own sound, 0-1. Lower it (around 0.2-0.3) so a narration sits clearly on top; 1 keeps it as recorded."),
    voiceover: z.string().optional().describe("Absolute path to a voiceover audio file, starts at 0:00."),
    voice_lines: z
      .array(
        z.object({
          file: z.string().min(1).describe("Take to cut the line from: audio or video (its sound is used)."),
          from: z.number().min(0).optional().describe("Start of the line within the take, seconds (from flow_transcribe word times)."),
          to: z.number().min(0).optional().describe("End of the line within the take, seconds."),
          at: z.number().min(0).describe("Where the line starts in the film, seconds."),
          max_seconds: z.number().min(0.2).optional().describe("Longest it may last; a longer line is sped up slightly (at most 1.25x)."),
        }),
      )
      .max(2000)
      .optional()
      .describe(
        "A timed voiceover built from separate lines, each placed at its own moment in the film - for example lines cut from several Flow takes in your avatar's voice, each landing on the title it describes. Replaces `voiceover`.",
      ),
    output_name: z.string().default("final"),
    hold_last_frame: z.boolean().default(true).describe("Freeze the final frame so a longer voiceover is not cut off."),
    trims: z
      .array(
        z
          .object({
            from: z.number().min(0).optional(),
            to: z.number().min(0).optional(),
            volume: z.number().min(0).max(2).optional().describe("This clip's own sound level, 1 = as made. Lower a take whose background noise is louder than the clip before it, so the room does not jump at the cut."),
            fade_in: z.number().min(0).max(2).optional().describe("Seconds to fade this clip's sound in (trimmed edges always get 0.015 s so a cut never clicks)."),
            fade_out: z.number().min(0).max(2).optional().describe("Seconds to fade this clip's sound out."),
            soften_in: z.number().min(0).max(3).optional().describe("For a clip that continues the one before from its last frame: if it starts noticeably sharper than that clip ends (a visible 'skip' at the join), it opens equally soft and sharpens over this many seconds (1 is good). Measured automatically; does nothing when the two already match."),
            saturation: z.number().min(0.5).max(2).optional().describe("Scales this clip's colour (1 = as is). For a clip animated from the last frame of the one before, which can come back paler, so the join shows: measure both sides and match."),
            crop: z
              .object({
                x: z.number().min(0).max(1).optional().describe("Left edge, as a fraction of the width. Default: centred."),
                y: z.number().min(0).max(1).optional().describe("Top edge, as a fraction of the height. Default: centred."),
                w: z.number().min(0.1).max(1).describe("Width kept, as a fraction (0.8 = a 1.25x punch-in)."),
                h: z.number().min(0.1).max(1).optional().describe("Height kept; defaults to w, which keeps the frame's shape."),
              })
              .optional()
              .describe("Punch in on part of this clip, e.g. {x: 0, y: 0, w: 0.78} drops the bottom and right edges to hide something the model put in a corner."),
          })
          .nullable(),
      )
      .optional()
      .describe("One entry per clip, in play order: the seconds of that clip to keep, e.g. [{from: 0.6}, null, {to: 8.4}] cuts a dead start off clip 1 and an awkward pause off the end of clip 3 (null keeps a clip whole). The same clip may be listed twice with two windows to cut a repeated or fluffed line out of its middle. Use flow_transcribe's word times to find the cut points, and never cut inside a stray sound at the start of a take."),
    end_card: z
      .object({
        text: z.string().min(1).max(120).describe("The words, e.g. 'Link in bio' or 'Desk lamp · link below'. A line break starts a new line."),
        seconds: z.number().min(1).max(10).optional().describe("How long it shows. Default 2.5."),
      })
      .optional()
      .describe("A closing card: big centred words over the film's own last frame, blurred and darkened. Free, made on this computer."),
    inserts: z
      .array(
        z.object({
          clip: z.string().min(1).describe("Absolute path of the cutaway clip, e.g. a product close-up."),
          over: z.number().int().min(1).describe("Which clip it covers, counting from 1 in play order."),
          at: z.number().min(0).describe("Where it starts, in seconds into that clip's kept part (after its trim)."),
          seconds: z.number().min(0.2).optional().describe("How long it shows. Default: as long as the cutaway lasts, or to the end of the covered clip."),
          from: z.number().min(0).optional().describe("Start inside the cutaway clip. Default 0."),
          volume: z.number().min(0).max(1).optional().describe("The cutaway's own sound under the covered clip's sound. Default 0.3."),
          crop: z
            .object({ x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), w: z.number().min(0.1).max(1), h: z.number().min(0.1).max(1).optional() })
            .optional()
            .describe("Crop the cutaway like a clip's `trims` crop (fractions), e.g. to take a vertical picture out of a 16:9 export."),
        }),
      )
      .optional()
      .describe("B-roll cutaways: show another clip's picture over part of a clip while that clip's own sound keeps playing - the person keeps talking over the product shot and the picture cuts back to them mid-take, in sync and at the same loudness. Better than voice_lines when the line comes from one of the film's own clips."),
    size: z
      .string()
      .regex(/^\d{2,4}x\d{2,4}$/)
      .optional()
      .describe("Film size as WIDTHxHEIGHT, e.g. '1080x1920' for a phone-ready vertical master. Default: the biggest clip, after any crop."),
    loudness: z
      .number()
      .min(-30)
      .max(-9)
      .optional()
      .describe("Level the finished film's sound to this loudness in LUFS. Flow's takes come out near -24, which is quiet on a phone; social video sits around -14."),
    remove_watermark: z
      .boolean()
      .optional()
      .describe("Paint out the sparkle mark Google's video models put in the bottom-right corner, found automatically and filled from the pixels around it (no crop). The invisible SynthID mark stays, and platforms still expect an AI-content label."),
    watermark_margin: z.number().min(0).max(40).optional().describe("With remove_watermark: grow the mask by this many pixels and make it a diamond. Use about 10 after a long Extend chain, where the mark has been redrawn thicker. Look at the corner afterwards."),
    chapters: z
      .array(
        z.object({
          title: z.string().min(1),
          start: z.number().min(0),
          end: z.number().min(0).optional(),
        }),
      )
      .max(500)
      .optional()
      .describe("Optional MP4 chapter markers embedded into the output video."),
  },
  transcribe: {
    video: z.string().min(1).describe("Absolute path of a video or audio file on this computer."),
    language: z.string().default("auto").describe("Spoken language code (en, es, tr, ja...) or auto. Pass it whenever you know it."),
    words: z.boolean().default(true).describe("Include every word with its start and end time in seconds."),
  },
  presenter: {
    project: z.string().min(1).describe("Films folder to save into."),
    presenter: z.string().min(1).describe("Absolute path of the talking recording (an avatar video, say). Its sound plays throughout."),
    segments: z
      .array(
        z.object({
          from: z.number().min(0).describe("Start in the recording, in seconds."),
          to: z.number().min(0).describe("End in the recording, in seconds."),
          layout: z.enum(["full", "corner"]).describe("full: the presenter fills the frame. corner: a circle in the corner over `background`."),
          zoom: z
            .object({ from: z.number().min(1).max(3).optional(), to: z.number().min(1).max(3).optional(), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional() })
            .optional()
            .describe("Full layout only. A slow move from `from` to `to`, where 1 is the whole frame; x and y are the point to zoom toward, as fractions of the frame (default 0.5, 0.45)."),
          background: z
            .object({
              clip: z.string().min(1),
              from: z.number().min(0).optional(),
              retime: z.array(z.object({ from: z.number().min(0), to: z.number().min(0), speed: z.number().min(0.1).max(8) })).optional().describe("Parts of the clip to play faster or slower, so its action lands on the presenter's words. Times are in the original clip; `from` above is measured after this."),
            })
            .optional()
            .describe("Corner layout only: the clip behind the presenter, and where in it to start."),
          shrink: z.number().min(0.1).max(3).optional().describe("Corner layout only: animate from full frame into the circle over this many seconds at the start of the stretch."),
        }),
      )
      .min(1)
      .describe("The film in order. Each stretch is cut in as listed."),
    corner: z
      .object({
        position: z.enum(["bottom-right", "bottom-left", "top-right", "top-left"]).optional(),
        size: z.number().min(0.15).max(0.7).optional().describe("Circle diameter as a fraction of the frame's height. Default 0.36: readable on a phone."),
        face: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.1).max(1) }).optional().describe("The square of the recording to show in the circle: centre x, centre y, width, as fractions of the recording."),
        margin: z.number().min(0).max(0.2).optional(),
        ring_color: z.string().optional(),
      })
      .optional(),
    size: z.string().regex(/^\d{2,4}x\d{2,4}$/).optional().describe("Film size. Default 1920x1080."),
    output_name: z.string().optional(),
  },
  captions: {
    ...captionFields,
    project: z.string().optional().describe("Films folder to save into. Default: the video's own folder when it is already in the films folder, otherwise 'Captions'."),
  },
  agent: {
    project: z.string().min(1).describe("Folder name for the downloaded images."),
    scenes: z.array(z.string().min(1)).min(1).max(50).describe("One image description per scene, in order."),
    aspect_ratio: z.enum(IMAGE_ASPECTS).default("16:9").describe("Any of Flow's 14 image shapes: 21:9, 16:9, 4:3, 3:2, 5:4, 4:1, 8:1, 9:16, 3:4, 2:3, 4:5, 1:4, 1:8, 1:1."),
    download_quality: z.enum(["original", "upscaled"]).optional(),
    references: z
      .array(
        z.object({
          image: z.string().min(1).describe("Absolute image path, or 'asset:<title>' for an image or character already in the Flow project."),
          name: z.string().min(1).max(40).describe("Short name the scenes use for it, e.g. 'Ines' or 'the station'."),
        }),
      )
      .max(10)
      .optional()
      .describe(
        "Reference images for the whole batch (characters, places, objects), attached once in the agent's composer like the + button does, so every scene stays on-model. Pair with scene_references to say which scenes use which.",
      ),
    scene_references: z
      .array(z.array(z.string()))
      .optional()
      .describe("One list per scene, in scene order: the reference names that scene uses (empty list for none). Without it the agent decides which references fit each scene."),
  },
  voices: {},
  narrate: {
    project: z.string().min(1).describe("Folder for the narration audio."),
    engine: z
      .enum(["kokoro", "gemini"])
      .default("kokoro")
      .describe(
        "'kokoro' (the default) is Kokoro, a free voice that runs on this computer: no key, no quota, any length; the first take downloads its model once (326 MB). 'gemini' uses Google AI Studio's text-to-speech - the same voices Flow has, free on the AI Studio tier but with a daily limit, needs a key in ~/.flow-mcp/gemini-key; when that limit is used up the take is recorded with Kokoro instead and the result says so.",
      ),
    text: z.string().min(1).max(100_000).describe("The script or line to speak. About 2.5 words per second. Long scripts are automatically split into chunks and joined seamlessly."),
    voice: z
      .string()
      .min(1)
      .optional()
      .describe("Voice name from flow_voices for the chosen engine. Defaults: am_michael for Kokoro (try af_heart, af_bella, bf_emma), Charon for Google (Aoede, Gacrux...)."),
    speed: z.number().min(0.5).max(2).optional().describe("Kokoro only: speaking speed, 1 = normal. 0.9 is a calmer narrator pace."),
    style: z.string().max(200).optional().describe("Delivery note for the 'gemini' engine, e.g. 'slowly and warmly'. Keep it to a few words: long notes make the model ramble."),
    character: z.string().min(1).max(60).optional().describe("Optional saved character name: automatically locks their saved voice, speed, and delivery style."),
  },
  edit: {
    project: z.string().min(1).describe("Local folder for the edited clip."),
    asset: z.string().min(1).describe("Title (or title prefix) of a video already in the Flow project; see flow_assets."),
    prompt: z.string().min(1).describe("What to change, e.g. 'change the time of day to golden hour', 'remove the cup', 'make it snow'."),
    acknowledge_cost: z
      .literal(true)
      .describe("Must be true. Flow shows no quote for edits, so max_credits cannot protect you: a 4 s clip cost 20 credits when measured. The real cost is reported on the finished job."),
    download_quality: z.enum(["original", "upscaled"]).optional(),
  },
  extend: {
    project: z.string().min(1).describe("Local folder for the extended clip."),
    asset: z.string().min(1).describe("Title (or title prefix) of a video already in the Flow project; see flow_assets. Flow adds the new seconds to this same clip, so extend it again for a longer shot."),
    prompt: z
      .string()
      .min(1)
      .describe("What happens next, as one continuous moment: who does what, any spoken line in quotes at the moment it is said. 'Continue the scene seamlessly for N seconds' and 'keep the same characters, style and lighting' are added unless the prompt already says so."),
    seconds: z.number().int().min(3).max(10).default(8).describe("How many seconds to add, 3 to 10 per extension."),
    max_credits: z.number().int().min(0).default(25).describe("Safety cap: nothing is generated if Flow quotes more than this. 1 credit a second on a 360p clip, 3 on a 720p one: 10 s at 720p is 30, above the default."),
    download_quality: z.enum(["original", "upscaled"]).optional(),
  },
  continue_shot: {
    project: z.string().min(1).describe("Local folder for the new clip."),
    from_asset: z.string().min(1).describe("Title (or title prefix) of the video to continue from; see flow_assets."),
    prompt: z.string().min(1).describe("What happens in the new clip, written as one continuous shot with one camera move."),
    attach: z
      .array(z.string().min(1))
      .max(3)
      .optional()
      .describe("Characters or avatars to keep attached, by name, e.g. ['Me'] for your own Flow avatar or ['Pip']. This is the whole point of this tool: the normal composer cannot hold a character and a start frame at the same time."),
    aspect_ratio: z.enum(["16:9", "9:16"]).default("16:9"),
    mode: z
      .enum(["exact", "likeness"])
      .default("exact")
      .describe(
        "'exact' uses Flow's first-frame animation (I2V): the clip begins on the source clip's real last frame, invisible cut, but attached characters are IGNORED - the likeness has to come from the frame itself. 'likeness' uses reference-to-video (R2V): the character stays locked but the opening frame is only approximate. Flow cannot do both; this is a model limit, not a UI one.",
      ),
    acknowledge_cost: z
      .literal(true)
      .describe("Must be true. Agent mode shows no credit quote before it runs, so max_credits cannot protect you; the real cost is reported on the finished job."),
    download_quality: z.enum(["original", "upscaled"]).optional(),
    force: z
      .boolean()
      .optional()
      .describe("Skip the guard that refuses to run when Flow already holds a fresh-looking continuation of this clip. Only pass it when you have checked the grid and genuinely want another paid take."),
  },
  trash: { name: z.string().min(1).describe("Exact title of the item to move to Flow's Trash, as listed by flow_assets.") },
  outputs: {},
  characters: {},
  character_edit: {
    name: z.string().min(1).describe("Character to change, as listed by flow_characters."),
    change: z
      .string()
      .min(1)
      .max(600)
      .optional()
      .describe(
        "What to change about the look, e.g. 'make his coat red, keep everything else the same'. Leave it out to only save the character's current portrait (after a change made by hand in Flow, or one whose portrait never arrived).",
      ),
    look: z
      .string()
      .min(1)
      .max(1500)
      .optional()
      .describe(
        "The character's whole description AFTER the change, e.g. the old one with 'navy coat' swapped for 'red coat'. Scenes quote it word for word to hold the design, so a stale colour in it fights the new portrait. Without it, the change is added to the end of the old description.",
      ),
  },
  new_project: {
    title: z.string().max(120).optional().describe("Project display name (used for the Google Flow project and optional feature title)."),
    project: z.string().min(1).max(80).optional().describe("Local folder name under ~/flow-mcp-out/ to create and link (defaults to `title` when `local_only` or `init_feature` is true)."),
    local_only: z.boolean().default(false).describe("Create only the local project folder (and optional feature.json) without touching Chrome/Google Flow."),
    init_feature: z.boolean().default(false).describe("Also initialize a starter feature.json production bible (0 credits) linked to the project."),
    logline: z.string().max(1000).optional().describe("Optional one-sentence premise when init_feature is true."),
    visual_style: z.string().max(1000).optional().describe("Optional global visual style when init_feature is true."),
    aspect_ratio: z.enum(["16:9", "9:16"]).default("16:9").describe("Video aspect ratio when init_feature is true."),
    keyframe_aspect_ratio: z.enum(IMAGE_ASPECTS).optional().describe("Optional Nano Banana 3 still aspect ratio (e.g. '21:9', '16:9', '9:16') when init_feature is true."),
    default_model: z.string().optional().describe("Default video model when init_feature is true (default: 'Omni 1.2 Flash')."),
  },
  character: {
    name: z.string().min(1).max(60).describe("Character name; scenes then reference it as 'asset:<name>' in reference_images."),
    describe: z
      .string()
      .max(1200)
      .optional()
      .describe("What the character looks like. Flow draws the portrait first (free image), then builds the character from it. Use this or `image`."),
    image: z
      .string()
      .min(1)
      .optional()
      .describe("Existing picture instead of `describe`: absolute path, or 'asset:<title>' of an image already in the Flow project."),
    aspect_ratio: z.enum(["3:4", "1:1", "9:16", "16:9", "4:3"]).optional().describe("Frame for the drawn portrait when using `describe`. Default 3:4."),
    look: z
      .string()
      .max(1200)
      .optional()
      .describe("With `image`: the person in the picture in words (face, hair, clothes). Every scene's character lock quotes it word for word, so describe only what the picture shows. Without it, an older description saved under the same name is dropped."),
    personality: z.string().max(500).optional().describe("How the character acts; Flow uses it when crafting scenes."),
    voice: z.string().optional().describe("Flow voice name, e.g. 'Charon' (male, informative) or 'Aoede' (female, breezy)."),
    voice_description: z.string().max(400).optional().describe("Acoustic timbre/pitch lock injected into every video shot (e.g. 'warm alto, measured Seoul cadence, clean crisp diction')."),
    voice_style: z.string().max(200).optional().describe("Default speech delivery note for Gemini TTS and video shots."),
    kokoro_voice: z.string().optional().describe("Locked local Kokoro voice id (e.g. 'af_heart', 'am_michael')."),
    voice_speed: z.number().min(0.5).max(2).optional().describe("Locked Kokoro speaking speed (0.5-2.0)."),
    never_change: z.array(z.string().min(1).max(120)).max(12).optional().describe("Inviolable identity anchors preserved in every shot (e.g. ['teal neural port behind left ear', 'black bob haircut'])."),
    wardrobes: z.record(z.string(), z.string()).optional().describe("Named outfits stored in the consistency bible."),
  },
  techniques: { category: z.enum(["camera", "product", "transition", "image"]).optional() },
  feature_plan: {
    project: z.string().min(1).describe("Folder name for the feature film under the output root."),
    title: z.string().min(1).max(160).optional().describe("Movie title."),
    logline: z.string().max(1000).optional().describe("One-sentence premise or logline."),
    visual_style: z.string().max(1000).optional().describe("Global look, lens, palette, lighting, and rendering style locked across every scene."),
    aspect_ratio: z.enum(["16:9", "9:16"]).optional().describe("Film frame ratio: 16:9 (cinema) or 9:16 (vertical)."),
    keyframe_aspect_ratio: z.enum(IMAGE_ASPECTS).optional().describe("Optional aspect ratio for stills/keyframes across any of Flow's 14 Nano Banana 3 shapes (e.g. '21:9', '16:9', '3:2', '9:16'). Defaults to aspect_ratio."),
    default_model: z.string().optional().describe("Default video model (e.g. 'Omni 1.2 Flash' or 'Veo 3.1 - Lite')."),
    default_resolution: z.enum(["360p", "720p"]).optional().describe("Default shooting resolution ('360p' for fast cheap drafts, '720p' for final)."),
    poster_prompt: z.string().max(1000).optional().describe("Optional prompt for a 2:3 movie poster (0 credits via Nano Banana 3)."),
    flow_project_id: z.string().optional().describe("Linked Google Flow project UUID."),
    flow_project_url: z.string().optional().describe("Linked Google Flow project URL."),
    flow_project_title: z.string().optional().describe("Linked Google Flow project title."),
    characters: z
      .array(
        z.object({
          name: z.string().min(1).max(60),
          look: z.string().max(1200).optional(),
          flow_asset: z.string().optional().describe("Flow character/asset title (with or without 'asset:')."),
          portrait: z.string().optional().describe("Absolute path to local portrait image."),
          personality: z.string().max(500).optional(),
          voice: z.string().optional(),
          voice_description: z.string().max(400).optional(),
          voice_style: z.string().max(200).optional(),
          kokoro_voice: z.string().optional(),
          voice_speed: z.number().min(0.5).max(2).optional(),
          never_change: z.array(z.string().min(1).max(120)).max(12).optional(),
          aspect_ratio: z.enum(["3:4", "1:1", "9:16", "16:9", "4:3"]).optional(),
          wardrobes: z.record(z.string(), z.string()).optional().describe("Named outfits, e.g. { casual: '...', tuxedo: '...' }."),
          sheet_paths: z.array(z.string().min(1)).optional().describe("Paths to turnaround / reference sheet stills."),
        }),
      )
      .optional(),
    locations: z
      .array(
        z.object({
          name: z.string().min(1).max(80),
          description: z.string().min(1).max(1000),
          lighting: z.string().max(300).optional(),
          reference_image: z.string().optional().describe("Absolute path to an established location still."),
        }),
      )
      .optional(),
    acts: z
      .array(
        z.object({
          id: z.string().min(1).max(40),
          title: z.string().min(1).max(120),
          summary: z.string().max(1000).optional(),
          intertitle: z.string().max(160).optional().describe("Optional title card shown before this act in the master cut."),
          music_path: z.string().optional(),
          scenes: z.array(
            z.object({
              id: z.string().min(1).max(40),
              title: z.string().min(1).max(120),
              location: z.string().optional(),
              time_of_day: z.string().optional(),
              summary: z.string().max(1000).optional(),
              wardrobe: z.record(z.string(), z.string()).optional().describe("Per-character wardrobe key or description for this scene."),
              narration_path: z.string().optional(),
              music_path: z.string().optional(),
              music_volume: z.number().min(0).max(1).optional(),
              shots: z.array(
                z.object({
                  id: z.string().min(1).max(40),
                  prompt: z.string().min(1),
                  dialogue: z.string().max(500).optional(),
                  duration: z.number().int().min(3).max(15).optional(),
                  model: z.string().optional(),
                  resolution: z.enum(["360p", "720p"]).optional(),
                  characters: z.array(z.string()).optional(),
                  outfit: z.string().max(300).optional(),
                  wardrobe_key: z.string().optional(),
                  technique: z.string().optional(),
                  on_screen_text: z.boolean().optional(),
                  chain_previous: z.boolean().optional(),
                  reference_images: z.array(z.string()).max(3).optional(),
                  keyframe_path: z.string().optional(),
                  end_keyframe_prompt: z.string().optional().describe("Optional closing-frame still prompt (0 credits) so Flow animates cleanly from keyframe -> end_keyframe."),
                  end_keyframe_path: z.string().optional(),
                  extensions: z
                    .array(
                      z.object({
                        prompt: z.string().min(1),
                        seconds: z.number().int().min(3).max(10),
                      }),
                    )
                    .max(12)
                    .optional()
                    .describe("Native Omni 1.2 Flash Extend hops (3-10 s each, seamless inside the same clip, avoiding >10 s 2x rate)."),
                  continuation_mode: z.enum(["frame", "agent_exact", "agent_likeness"]).optional().describe("How a chained shot continues: 'frame' (default start-frame), 'agent_exact' or 'agent_likeness' (Flow Agent continuation keeping character lock)."),
                  flow_title: z.string().optional(),
                  clip_path: z.string().optional(),
                  status: z.enum(["planned", "keyframe_queued", "keyframe_done", "video_queued", "done", "approved", "failed"]).optional(),
                  notes: z.string().max(500).optional(),
                }),
              ),
            }),
          ),
        }),
      )
      .optional(),
    reset_shot_ids: z.array(z.string().min(1)).optional().describe("Shot ids whose status and recorded files should be reset for reshooting."),
  },
  feature_status: {
    project: z.string().min(1).optional().describe("Feature project folder name. Omit to list all feature film projects."),
  },
  feature_shoot: {
    project: z.string().min(1),
    phase: z
      .enum(["cast", "locations", "poster", "keyframes", "draft", "final", "restyle", "upscale"])
      .describe("'cast', 'locations', 'poster', and 'keyframes' cost 0 credits; 'draft' shoots 360p; 'final' shoots 720p (auto free 1080p <=10s); 'restyle' edits existing video; 'upscale' upgrades existing <=10s clips to 1080p."),
    act_id: z.string().min(1).optional().describe("Limit shooting to one act."),
    scene_id: z.string().min(1).optional().describe("Limit shooting to one scene."),
    shot_ids: z.array(z.string().min(1)).optional().describe("Specific shot ids to shoot, reshoot, restyle, or upscale."),
    location_names: z.array(z.string().min(1)).optional().describe("Specific locations when phase='locations'."),
    max_shots: z.number().int().min(1).max(200).default(10).describe("Maximum number of shots/locations/characters to queue in this batch."),
    budget_credits: z.number().int().min(0).optional().describe("Total credit budget for this batch; stops adding video shots before exceeding it."),
    max_credits_per_shot: z.number().int().min(0).default(25).describe("Per-shot/per-extension safety cap verified against Flow's quote."),
    engine: z.enum(["auto", "agent", "exact"]).default("auto").describe("For phase='keyframes': 'auto' uses Flow Agent parallel batches + Collection ZIP for multi-shot scenes and exact mode for end-keyframes/techniques."),
    use_keyframes_as_first_frame: z.boolean().default(true).describe("For video phases: use a shot's generated keyframe as its opening frame (and end_keyframe_path as last_frame if present)."),
    download_quality: z.enum(["original", "upscaled"]).optional(),
    auto_1080p_free: z.boolean().default(true).describe("For phase='final': automatically fetch 1080p upscaled (free on paid plans) on <=10 s non-extended clips when download_quality is omitted."),
    force_paid_upscale: z.boolean().default(false).describe("For phase='upscale': allow upscaling >10 s clips (which Flow charges 1 credit/s for)."),
    restyle_prompt: z.string().min(1).optional().describe("Required for phase='restyle': edit instruction for Flow's video-to-video editor."),
    acknowledge_cost: z.boolean().optional().describe("Required when phase='restyle' or using agent continuation_mode (Flow shows no quote beforehand)."),
  },
  feature_assemble: {
    project: z.string().min(1),
    scope: z.enum(["scene", "act", "master"]).describe("'scene' builds one scene MP4; 'act' stitches an act's assembled scenes; 'master' stitches the entire feature film with chapters."),
    scene_id: z.string().min(1).optional().describe("Required for scope='scene' unless picking the next ready scene automatically."),
    act_id: z.string().min(1).optional().describe("Required for scope='act' unless picking the next ready act automatically."),
    output_name: z.string().min(1).optional().describe("Output filename (default: scene/act id, or 'feature-master')."),
    title_card: z.object({ text: z.string().min(1).max(160), seconds: z.number().min(1).max(15).optional() }).optional(),
    end_card: z.object({ text: z.string().min(1).max(160), seconds: z.number().min(1).max(15).optional() }).optional(),
    include_intertitles: z.boolean().default(true).describe("For scope='master': include per-act intertitle cards when defined on acts."),
    dip_seconds: z.number().min(0).max(2.5).default(0.5).describe("Dip-to-black duration between scenes/acts when stitching reels."),
    music: z.string().min(1).optional(),
    music_volume: z.number().min(0).max(1).optional(),
    clip_volume: z.number().min(0).max(1).default(1),
    voiceover: z.string().min(1).optional(),
    duck_music: z.boolean().optional(),
    loudness: z.number().min(-30).max(-9).optional(),
    remove_watermark: z.boolean().optional(),
    watermark_margin: z.number().min(0).max(40).optional(),
    stream_copy: z.boolean().optional().describe("For act/master when no cards, dip, music, voiceover, or loudness are used: fast lossless stream copy."),
    size: z.string().regex(/^\d{2,4}x\d{2,4}$/).optional(),
  },
  queue_control: {
    action: z.enum(["status", "pause", "resume", "clear_finished", "set_budget"]),
    credit_limit: z.number().int().min(1).nullable().optional().describe("For action='set_budget': pause the queue automatically once session credits reach this limit (null clears the limit)."),
    reason: z.string().max(200).optional(),
  },
  explorer_presets: {},
  shot_explorer: {
    project: z.string().min(1).describe("Project folder name under ~/flow-mcp-out/ (saves stills into <project>/explorer/)."),
    source: z.string().min(1).describe("Reference still (absolute path) or Flow character/asset ('asset:<name>') to explore from multiple angles."),
    extra_references: z.array(z.string().min(1)).max(2).optional().describe("Optional up to 2 extra reference images or 'asset:<name>' (e.g., location or co-star; max 3 total)."),
    angles: z.array(z.string().min(1)).max(14).optional().describe("Camera angle ids (e.g. ['establishing','medium','close-up','over-shoulder','birds-eye','dutch-angle'])."),
    pack: z.enum(["coverage", "dialogue", "dramatic", "turnaround", "director12"]).optional().describe("Curated angle pack (default 'coverage' when angles and custom_angles are omitted)."),
    custom_angles: z.array(z.string().min(1).max(300)).max(6).optional().describe("Optional custom camera angle descriptions in addition to preset angles."),
    pose: z.enum(["lock", "natural"]).default("lock").describe("'lock' holds exact pose across every angle; 'natural' allows subtle cinematic pose variations per angle."),
    aspect_ratio: z.enum(IMAGE_ASPECTS).default("21:9").describe("Any of Nano Banana 3's 14 aspect ratios (default '21:9' CinemaScope)."),
    engine: z.enum(["auto", "agent", "exact"]).default("auto").describe("'auto' uses Flow Agent parallel batch + Collection ZIP for >=2 angles (1K originals) and 'exact' for 2K upscaled or single-angle precision."),
    download_quality: z.enum(["original", "upscaled"]).optional().describe("'upscaled' downloads free 2K stills (forces exact mode); omit/'original' for fast 1K."),
    subject: z.string().max(400).optional().describe("Optional subject/wardrobe reminder."),
    scene: z.string().max(500).optional().describe("Optional scene/environment/lighting note."),
    style: z.string().max(400).optional().describe("Optional film stock / visual look note."),
  },
  character_profile: {
    action: z.enum(["list", "get", "save", "delete"]).optional().describe("Profile bible action (default: 'save' when fields are given with name, 'get' with name alone, or 'list' with no name)."),
    name: z.string().min(1).max(60).optional().describe("Character name (required for get/save/delete)."),
    look: z.string().max(1200).optional().describe("Locked visual description (face, hair, build, signature clothing)."),
    never_change: z.array(z.string().min(1).max(120)).max(12).optional().describe("Must-preserve identity anchors (scars, glasses, cybernetics, silhouettes)."),
    personality: z.string().max(500).optional(),
    voice: z.string().optional().describe("Flow / Gemini stock voice name (e.g. 'Kore', 'Aoede', 'Charon')."),
    voice_description: z.string().max(400).optional().describe("Acoustic timbre lock injected into every video shot."),
    voice_style: z.string().max(200).optional().describe("Delivery instruction for Gemini TTS and video shots."),
    kokoro_voice: z.string().optional().describe("Locked local Kokoro voice id (e.g. 'af_heart', 'am_michael')."),
    voice_speed: z.number().min(0.5).max(2).optional().describe("Locked speaking rate (0.5-2.0)."),
    wardrobe_default: z.string().max(400).optional(),
    wardrobes: z.record(z.string(), z.string()).optional(),
    portrait: z.string().optional().describe("Absolute path to portrait image."),
    sheet_paths: z.array(z.string().min(1)).optional().describe("Paths to turnaround sheet stills."),
  },
  character_sheet: {
    name: z.string().min(1).max(60).describe("Character name to build a consistent multi-angle turnaround sheet for (0 credits)."),
    project: z.string().min(1).default("_cast").describe("Project folder under ~/flow-mcp-out/ (saves into <project>/explorer/)."),
    source: z.string().min(1).optional().describe("Optional portrait still or 'asset:<name>' override (defaults to saved portrait on disk, or 'asset:<name>')."),
    aspect_ratio: z.enum(IMAGE_ASPECTS).default("3:4").describe("Turnaround sheet aspect ratio (default '3:4')."),
    engine: z.enum(["auto", "agent", "exact"]).default("exact"),
    download_quality: z.enum(["original", "upscaled"]).optional(),
    angles: z.array(z.string().min(1)).max(14).optional().describe("Custom subset of angle ids (default: turnaround 4-pack: full-body, three-quarter, side-profile, rear-follow)."),
  },
  character_audit: {
    project: z.string().min(1).optional().describe("Optional feature project folder name to audit against its feature.json shots and cast."),
  },
  auto_film: {
    title: z.string().min(1).max(120).describe("Movie title."),
    idea: z.string().min(1).max(2000).describe("One-line premise, story idea, or treatment (Korean or English)."),
    project: z.string().min(1).max(80).optional().describe("Optional local project folder name under ~/flow-mcp-out/."),
    format: z.enum(["trailer", "short", "medium"]).default("trailer").describe("'trailer' (4 shots), 'short' (12 shots), or 'medium' (18 shots)."),
    mode: z.enum(["free_animatic", "draft_video", "final_video"]).default("free_animatic").describe("'free_animatic' (0 cr keyframes/previs + AI voice + master), 'draft_video' (360p), or 'final_video' (720p/1080p)."),
    aspect_ratio: z.enum(["16:9", "9:16"]).default("16:9"),
    visual_style: z.string().max(600).optional(),
    offline: z.boolean().default(false).describe("Run 100% locally (0 cr, no Chrome/Flow needed) for instant preview."),
    create_flow_project: z.boolean().default(true).describe("Automatically create a fresh Google Flow project when online."),
    add_captions: z.boolean().default(true).describe("Automatically transcribe & burn stylized captions + .srt when whisper-cli is installed."),
    use_gemini_script: z.boolean().default(true).describe("Use Gemini (if ~/.flow-mcp/gemini-key is saved) to write a custom screenplay automatically; falls back to built-in 3-act template."),
    budget_credits: z.number().int().min(1).optional().describe("Optional session credit cap for paid video modes."),
    acknowledge_cost: z.boolean().optional().describe("Required true for paid video modes ('draft_video' / 'final_video')."),
  },
  auto_status: {
    action: z.enum(["status", "stop"]).default("status"),
    run_id: z.string().optional(),
  },
};

type Args<K extends keyof typeof shapes> = z.infer<z.ZodObject<(typeof shapes)[K]>>;

export const jobView = ({ id, status, params, files, attempts, credits, progress, note, error, failed_scenes }: Job) => ({
  id,
  status,
  project: params.output_dir,
  scene: params.file_stem,
  prompt: params.prompt,
  attempts,
  credits,
  progress,
  files,
  note,
  error,
  failed_scenes,
});

// One implementation runs in whichever process owns the Flow tab; the other process talks to it over HTTP (remote.ts).
export interface Core {
  status(a: Args<"status">): Promise<unknown>;
  generate(a: Args<"generate">): Promise<unknown>;
  wait(a: Args<"wait">): Promise<unknown>;
  cancel(a: Args<"cancel">): Promise<unknown>;
  retry(a: Args<"retry">): Promise<unknown>;
  assets(a: Args<"assets">): Promise<unknown>;
  download(a: Args<"download">): Promise<unknown>;
  assemble(a: Args<"assemble">): Promise<unknown>;
  techniques(a: Args<"techniques">): Promise<unknown>;
  voices(): Promise<unknown>;
  narrate(a: Args<"narrate">): Promise<unknown>;
  new_project(a: Args<"new_project">): Promise<unknown>;
  character(a: Args<"character">): Promise<unknown>;
  characters(): Promise<unknown>;
  character_edit(a: Args<"character_edit">): Promise<unknown>;
  edit(a: Args<"edit">): Promise<unknown>;
  extend(a: Args<"extend">): Promise<unknown>;
  trash(a: Args<"trash">): Promise<unknown>;
  continue_shot(a: Args<"continue_shot">): Promise<unknown>;
  agent(a: Args<"agent">): Promise<unknown>;
  outputs(): Promise<unknown>;
  transcribe(a: Args<"transcribe">): Promise<unknown>;
  captions(a: Args<"captions">): Promise<unknown>;
  presenter(a: Args<"presenter">): Promise<unknown>;
  feature_plan(a: Args<"feature_plan">): Promise<unknown>;
  feature_status(a: Args<"feature_status">): Promise<unknown>;
  feature_shoot(a: Args<"feature_shoot">): Promise<unknown>;
  feature_assemble(a: Args<"feature_assemble">): Promise<unknown>;
  queue_control(a: Args<"queue_control">): Promise<unknown>;
  explorer_presets(): Promise<unknown>;
  shot_explorer(a: Args<"shot_explorer">): Promise<unknown>;
  character_profile(a: Args<"character_profile">): Promise<unknown>;
  character_sheet(a: Args<"character_sheet">): Promise<unknown>;
  character_audit(a: Args<"character_audit">): Promise<unknown>;
  auto_film(a: Args<"auto_film">): Promise<unknown>;
  auto_status(a: Args<"auto_status">): Promise<unknown>;
}

// Flow's own voices: still offered when giving a character a voice, but narration no longer goes through Flow.
export const VOICES = [
  { name: "Achernar", description: "female, soft, high pitch" },
  { name: "Achird", description: "male, friendly, mid pitch" },
  { name: "Algenib", description: "male, gravelly, low pitch" },
  { name: "Algieba", description: "male, easy-going, mid-low pitch" },
  { name: "Alnilam", description: "male, firm, mid-low pitch" },
  { name: "Aoede", description: "female, breezy, mid pitch" },
  { name: "Autonoe", description: "female, bright, mid pitch" },
  { name: "Callirrhoe", description: "female, easy-going, mid pitch" },
  { name: "Charon", description: "male, informative, lower pitch" },
  { name: "Despina", description: "female, smooth, mid pitch" },
  { name: "Enceladus", description: "male, breathy, lower pitch" },
  { name: "Erinome", description: "female, clear, mid pitch" },
  { name: "Fenrir", description: "male, excitable, younger pitch" },
  { name: "Gacrux", description: "female, mature, mid pitch" },
  { name: "Iapetus", description: "male, clear, mid-low pitch" },
];

const GEMINI_TO_FLOW_VOICE: Record<string, string> = {
  kore: "Erinome",
  leda: "Autonoe",
  zephyr: "Aoede",
  vindemiatrix: "Achernar",
  sulafat: "Despina",
  laomedeia: "Aoede",
  pulcherrima: "Gacrux",
  puck: "Fenrir",
  orus: "Alnilam",
  rasalgethi: "Charon",
  sadachbia: "Achird",
  sadaltager: "Charon",
  schedar: "Iapetus",
  umbriel: "Algieba",
  zubenelgenubi: "Achird",
};

export function resolveFlowVoice(voice?: string): string | undefined {
  const clean = voice?.trim();
  if (!clean) return undefined;
  const key = clean.toLowerCase();
  const exact = VOICES.find((v) => v.name.toLowerCase() === key);
  if (exact) return exact.name;
  return GEMINI_TO_FLOW_VOICE[key];
}

const BUSY = "A generation is running in the Flow tab. Wait for it to finish (flow_wait), then retry.";

function buildScenePrompt(opts: {
  prompt: string;
  type: "image" | "video";
  reference_images?: string[];
  technique?: string;
  outfit?: string;
  on_screen_text?: boolean;
  reference_previous?: boolean;
}): string {
  const phrase = opts.technique ? techniqueById(opts.technique)!.phrase : "";
  const cast = (opts.reference_images ?? [])
    .filter((r) => r.startsWith("asset:"))
    .map((r) => r.slice(6).trim())
    .filter((n) => characterLook(n) !== undefined || /^[\w .'-]{1,60}$/.test(n));
  const lock = cast.length
    ? ` CHARACTER LOCK — ${cast.join(" and ")} must match the reference image exactly, as if copying it: same head shape and size, same face, same eyes, same hair, same skin, same build and proportions,${opts.outfit ? "" : " same clothing items in the same colours,"} same hands, and the same rendering style and level of realism as the reference. Never redesign, ${opts.outfit ? "" : "restyle, "}re-proportion, re-age or re-colour them${opts.outfit ? "" : ", and never swap an item for a similar one"}.${cast
        .map((n) => (characterLook(n) ? ` ${n} is exactly: ${characterLook(n)}.` : ""))
        .join("")}${opts.outfit ? ` WARDROBE IN THIS SCENE: ${opts.outfit.trim().replace(/\.$/, "")}. This replaces any clothing in the reference image or the description above, and stays identical for the whole scene.` : ""}`
    : "";
  const noText = opts.type !== "image" && !opts.on_screen_text;
  const textFirst = noText ? "NO SUBTITLES, NO CAPTIONS, NO TEXT OF ANY KIND ON SCREEN. " : "";
  const textLast = noText
    ? " NO TEXT ON SCREEN: never add subtitles, captions, titles, speech transcripts, words or letters anywhere in the picture, at any moment; any speech is heard only, never written."
    : "";
  const inherit = opts.reference_previous
    ? " Match the previous image exactly for the subject's appearance, colour palette, lighting and rendering style; this is the same scene a moment later."
    : "";
  const anchors = buildIdentityAnchors(cast);
  const voiceLock = opts.type === "video" ? buildCharacterVoiceLock(cast, { voiceMeta: VOICES }) : "";
  return [
    `${textFirst}${opts.prompt.trim().replace(/\.?$/, ".")}${phrase ? ` ${phrase}` : ""}${lock}${inherit}`,
    anchors,
    voiceLock,
    textLast.trim(),
  ]
    .filter(Boolean)
    .join(" ");
}

export class LocalCore implements Core {
  private autopilot = new AutoPilot(projectDir);
  private queue: JobQueue = new JobQueue(
    async (job) => {
      const { chain_from, reference_from } = job.params;
      if (reference_from) {
        const still = this.queue.get(reference_from)?.files.find((f) => /\.(jpe?g|png|webp)$/i.test(f));
        if (!still) throw new Error(`reference_previous: the previous scene (${reference_from}) produced no image.`);
        job.params.reference_images = [still, ...(job.params.reference_images ?? [])].slice(0, 3);
      }
      // A clip given as the first frame means "carry on from where it ends", so a clip made in an earlier call can be
      // continued after the user has looked at it.
      const ff = job.params.first_frame;
      if (ff && !ff.startsWith("asset:") && /\.(mp4|webm|mov)$/i.test(ff))
        job.params.first_frame = job.params.first_frame_at !== undefined ? await extractFrameAt(ff, job.params.first_frame_at) : await extractLastFrame(ff);
      // And a clip given as the last frame means "end where it begins": with both, a middle clip can be redone without
      // touching the clips on either side.
      const lf = job.params.last_frame;
      if (lf && !lf.startsWith("asset:") && /\.(mp4|webm|mov)$/i.test(lf)) job.params.last_frame = await extractFirstFrame(lf);
      if (chain_from) {
        const clip = this.queue.get(chain_from)?.files.find((f) => /\.(mp4|webm|mov)$/i.test(f));
        if (!clip) throw new Error(`chain_previous: the previous scene (${chain_from}) produced no video, so this scene was skipped.`);
        job.params.first_frame = await extractLastFrame(clip);
      }
      if (job.params.extend_from) {
        const baseJob = this.queue.get(job.params.extend_from);
        if (!baseJob || baseJob.status !== "done") throw new Error(`extend_from: base clip job (${job.params.extend_from}) did not complete.`);
        job.params.extend_asset = flowTitleOf(baseJob);
      }
      if (job.params.continue_from_job) {
        const prevJob = this.queue.get(job.params.continue_from_job);
        if (!prevJob || prevJob.status !== "done") throw new Error(`continue_from_job: previous clip job (${job.params.continue_from_job}) did not complete.`);
        job.params.continue_from = flowTitleOf(prevJob);
      }
      if (job.params.feature_meta?.project) {
        const fm = loadFeature(projectDir(job.params.feature_meta.project));
        if (fm?.flow_project_id) {
          const st = await getFlowState(false);
          const activeId = st.url.match(/\/project\/([0-9a-f-]+)/i)?.[1];
          if (activeId && activeId.toLowerCase() !== fm.flow_project_id.toLowerCase()) {
            throw new Error(
              `Wrong Flow project open in Chrome (expected ${fm.flow_project_url ?? fm.flow_project_id}, currently at ${st.url}). Open the linked Flow project first so characters and assets match.`,
            );
          }
        }
      }
      if (job.params.upscale_asset) {
        mkdirSync(job.params.output_dir, { recursive: true });
        return downloadAsset(job.params.upscale_asset, join(job.params.output_dir, job.params.file_stem), "upscaled");
      }
      if (job.params.continue_from) return runContinue(job);
      if (job.params.agent_scenes) return runAgentBatch(job);
      if (job.params.edit_asset) return runEdit(job);
      if (job.params.extend_asset) return runExtend(job);
      return runGeneration(job);
    },
    {
      onUpdate: (job) => {
        if (job.params.feature_meta?.project) {
          syncFeatureFromJobs(projectDir(job.params.feature_meta.project), [job]);
        }
      },
    },
  );

  async status({ detailed }: Args<"status">) {
    let flow: Awaited<ReturnType<typeof getFlowState>>;
    try {
      flow = await getFlowState(detailed && !this.queue.busy);
    } catch (err) {
      flow = {
        url: "",
        signedIn: false,
        inProject: false,
        hint: `Chrome CDP unavailable: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    return { flow, pacing: this.queue.pausedReason, queue: this.queue.getState(), output_root: OUTPUT_ROOT, jobs: this.queue.list().map(jobView) };
  }

  async generate({ project, scenes }: Args<"generate">) {
    const invalid = scenes.findIndex((s, i) => s.chain_previous && (i === 0 || s.first_frame || s.type === "image"));
    if (invalid >= 0) {
      throw new Error(`Scene ${invalid + 1}: chain_previous needs a preceding video scene in the same call and cannot be combined with first_frame.`);
    }
    const noPrev = scenes.findIndex((s, i) => s.reference_previous && i === 0);
    if (noPrev >= 0) throw new Error("Scene 1 has no previous scene to reference.");
    const wideVideo = scenes.findIndex((s) => s.type !== "image" && s.aspect_ratio && s.aspect_ratio !== "16:9" && s.aspect_ratio !== "9:16");
    if (wideVideo >= 0) throw new Error(`Scene ${wideVideo + 1}: video comes only in 16:9 or 9:16; ${scenes[wideVideo].aspect_ratio} is for images.`);
    const onlyNew = scenes.findIndex(
      (s) => s.type === "image" && s.aspect_ratio && !CLASSIC_ASPECTS.includes(s.aspect_ratio) && s.model && /\bpro\b|\blite\b/i.test(s.model),
    );
    if (onlyNew >= 0) {
      throw new Error(`Scene ${onlyNew + 1}: ${scenes[onlyNew].aspect_ratio} images come only from Nano Banana 3 (the default: leave model out) or 2.1. ${scenes[onlyNew].model} makes 16:9, 9:16, 4:3, 3:4 and 1:1.`);
    }
    const unknown = scenes.find((s) => s.technique && !techniqueById(s.technique));
    if (unknown) throw new Error(`Unknown technique "${unknown.technique}". Call flow_techniques for valid ids.`);

    const output_dir = projectDir(project);
    // Continue numbering after whatever is already on disk or queued, so reruns never overwrite earlier scenes.
    const onDisk = existsSync(output_dir) ? readdirSync(output_dir).map((f) => Number(f.match(/^scene-(\d+)/)?.[1] ?? 0)) : [];
    const queued = this.queue.list().filter((j) => j.params.output_dir === output_dir).map((j) => Number(j.params.file_stem.match(/\d+/)?.[0] ?? 0));
    const offset = Math.max(0, ...onDisk, ...queued);
    const jobs: Job[] = [];
    for (const [i, { chain_previous, reference_previous, technique, outfit, on_screen_text, ...scene }] of scenes.entries()) {
      jobs.push(
        this.queue.add({
          ...scene,
          prompt: buildScenePrompt({
            prompt: scene.prompt,
            type: scene.type,
            reference_images: scene.reference_images,
            technique,
            outfit,
            on_screen_text,
            reference_previous,
          }),
          chain_from: chain_previous ? jobs[i - 1].id : undefined,
          reference_from: reference_previous ? jobs[i - 1].id : undefined,
          output_dir,
          file_stem: `scene-${String(offset + i + 1).padStart(2, "0")}`,
        }),
      );
    }
    return { output_dir, jobs: jobs.map(jobView) };
  }

  async wait({ job_ids, timeout_seconds }: Args<"wait">) {
    const pick = () => (job_ids ? job_ids.map((id) => this.queue.get(id)).filter((j): j is Job => Boolean(j)) : this.queue.list());
    const deadline = Date.now() + timeout_seconds * 1000;
    while (Date.now() < deadline && pick().some((j) => j.status === "queued" || j.status === "running")) {
      await new Promise((r) => setTimeout(r, 3000));
    }
    const jobs = pick();
    return {
      finished: jobs.every((j) => j.status !== "queued" && j.status !== "running"),
      pacing: this.queue.pausedReason,
      jobs: jobs.map(jobView),
    };
  }

  async cancel({ job_id }: Args<"cancel">) {
    const job = this.queue.cancel(job_id);
    if (!job) throw new Error(`No job with id ${job_id}. Use flow_status to list jobs.`);
    return jobView(job);
  }

  async retry({ job_ids }: Args<"retry">) {
    const ids = job_ids ?? this.queue.list().filter((j) => j.status === "failed" || j.failed_scenes?.length).map((j) => j.id);
    const jobs: Job[] = [];
    for (const id of ids) {
      const job = this.queue.get(id);
      const p = job?.params;
      if (job?.failed_scenes?.length && p?.agent_scenes && job.status === "done") {
        // A batch that finished with some images still failed: make just those again, under their own scene numbers,
        // instead of re-running the whole batch. The list moves to the new job, so it is never retried twice.
        const base = Number(p.file_stem.match(/\d+/)?.[0] ?? 1);
        const numbers = p.agent_numbers ?? p.agent_scenes.map((_, i) => base + i);
        const pick = job.failed_scenes.map((n) => numbers.indexOf(n)).filter((i) => i >= 0);
        job.failed_scenes = undefined;
        jobs.push(
          this.queue.add({
            ...p,
            prompt: `Agent batch: ${pick.length} failed image(s) again`,
            agent_scenes: pick.map((i) => p.agent_scenes![i]),
            agent_numbers: pick.map((i) => numbers[i]),
            agent_scene_refs: p.agent_scene_refs ? pick.map((i) => p.agent_scene_refs![i]) : undefined,
            file_stem: `scene-${String(numbers[pick[0]]).padStart(2, "0")}`,
          }),
        );
        continue;
      }
      const again = this.queue.retry(id);
      if (again) jobs.push(again);
    }
    if (!jobs.length) throw new Error("Nothing to retry: no failed jobs, and no batch with failed images.");
    return { jobs: jobs.map(jobView) };
  }

  async assets({ kind }: Args<"assets">) {
    if (this.queue.busy) throw new Error(BUSY);
    return (await listAssets()).filter((a) => !kind || a.kind === kind).map(({ name, kind }) => ({ name, kind }));
  }

  async download({ project, assets, quality, collection }: Args<"download">) {
    if (this.queue.busy) throw new Error(BUSY);
    if (!assets.length && !collection) throw new Error("Name the assets to download, or a collection.");
    const dir = projectDir(project);
    mkdirSync(dir, { recursive: true });
    const files: string[] = collection ? await downloadCollection(collection, dir) : [];
    // Numbering from 1 every call overwrote clips fetched earlier - it destroyed a finished shot once. Carry on from
    // the highest clip-NN already on disk instead.
    let next = Math.max(0, ...readdirSync(dir).map((f) => Number(f.match(/^clip-(\d+)/)?.[1] ?? 0))) + 1;
    for (const name of assets) {
      try {
        files.push(...(await downloadAsset(name, join(dir, `clip-${String(next++).padStart(2, "0")}`), quality)));
      } catch (err) {
        throw new Error(`${err instanceof Error ? err.message : err} (downloaded so far: ${files.length})`);
      }
    }
    return { dir, files };
  }

  async assemble({ project, voice_lines, ...rest }: Args<"assemble">) {
    const dir = projectDir(project);
    if (!voice_lines?.length) return assemble({ dir, ...rest });
    mkdirSync(dir, { recursive: true });
    const track = await voiceTrack(voice_lines, join(dir, `${rest.output_name.replace(/[^\w.-]+/g, "_")}-voice.wav`));
    const film = await assemble({ dir, ...rest, voiceover: track.file });
    return { ...film, voice: track };
  }

  transcribe = transcribeHere;
  captions = captionsHere;
  presenter = presenterHere;

  // Everything already downloaded, newest project first.
  async outputs() {
    if (!existsSync(OUTPUT_ROOT)) return { root: OUTPUT_ROOT, projects: [] };
    const media = /\.(mp4|webm|mov|gif|jpe?g|png|webp|m4a|mp3|wav|aiff?)$/i;
    const collectDir = (base: string, prefix = "") =>
      existsSync(base)
        ? readdirSync(base)
            .filter((f) => media.test(f) && !f.endsWith("-lastframe.jpg"))
            .map((f) => {
              const p = join(base, f);
              return {
                name: prefix ? `${prefix}/${f}` : f,
                path: p,
                kind: /\.(mp4|webm|mov)$/i.test(f) ? "video" : /\.(m4a|mp3|wav|aiff?)$/i.test(f) ? "audio" : "image",
                mtime: statSync(p).mtimeMs,
              };
            })
        : [];
    const projects = readdirSync(OUTPUT_ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const dir = join(OUTPUT_ROOT, d.name);
        const files = [
          ...collectDir(dir),
          ...collectDir(join(dir, "explorer"), "explorer"),
          ...collectDir(join(dir, "locations"), "locations"),
          ...collectDir(join(dir, "poster"), "poster"),
          ...collectDir(join(dir, "scenes"), "scenes"),
          ...collectDir(join(dir, "acts"), "acts"),
        ].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
        const feat = loadFeature(dir);
        const projFile = join(dir, "project.json");
        let meta: { title?: string; flow_project_url?: string } | null = null;
        if (existsSync(projFile)) {
          try { meta = JSON.parse(readFileSync(projFile, "utf8")) as { title?: string; flow_project_url?: string }; } catch {}
        }
        const metaMtimes = [join(dir, "feature.json"), projFile]
          .filter((p) => existsSync(p))
          .map((p) => statSync(p).mtimeMs);
        return {
          name: d.name,
          dir,
          feature: Boolean(feat),
          has_project_meta: Boolean(meta),
          title: feat?.title ?? meta?.title,
          flow_project_url: feat?.flow_project_url ?? meta?.flow_project_url,
          files,
          mtime: Math.max(0, ...files.map((f) => f.mtime), ...metaMtimes),
        };
      })
      .filter((p) => p.files.length || p.feature || p.has_project_meta)
      .sort((a, b) => b.mtime - a.mtime)
      .map(({ has_project_meta: _, ...p }) => p);
    return { root: OUTPUT_ROOT, projects };
  }

  private nextStem(output_dir: string, prefix: string): string {
    const onDisk = existsSync(output_dir) ? readdirSync(output_dir).map((f) => Number(f.match(new RegExp(`^${prefix}-(\\d+)`))?.[1] ?? 0)) : [];
    const queued = this.queue.list().filter((j) => j.params.output_dir === output_dir && j.params.file_stem.startsWith(prefix)).map((j) => Number(j.params.file_stem.match(/\d+/)?.[0] ?? 0));
    return `${prefix}-${String(Math.max(0, ...onDisk, ...queued) + 1).padStart(2, "0")}`;
  }

  async agent({ project, scenes, aspect_ratio, download_quality, references, scene_references }: Args<"agent">) {
    const output_dir = projectDir(project);
    if (scene_references && scene_references.length !== scenes.length) {
      throw new Error(`scene_references has ${scene_references.length} entries for ${scenes.length} scenes; give one list per scene (empty for none).`);
    }
    const known = new Set((references ?? []).map((r) => r.name.toLowerCase()));
    const unknown = [...new Set((scene_references ?? []).flat().filter((n) => !known.has(n.toLowerCase())))];
    if (unknown.length) throw new Error(`scene_references names ${unknown.map((n) => `"${n}"`).join(", ")}, which is not in references.`);
    for (const r of references ?? []) {
      if (!r.image.startsWith("asset:") && !existsSync(r.image)) throw new Error(`Reference image not found: ${r.image}`);
    }
    const job = this.queue.add({
      agent_refs: references?.length ? references : undefined,
      agent_scene_refs: references?.length ? scene_references : undefined,
      prompt: `Agent batch: ${scenes.length} images`,
      type: "image",
      max_credits: 0,
      aspect_ratio,
      download_quality,
      agent_scenes: scenes,
      output_dir,
      file_stem: this.nextStem(output_dir, "scene"),
    });
    return { output_dir, jobs: [jobView(job)] };
  }

  async edit({ project, asset, prompt, download_quality }: Args<"edit">) {
    const output_dir = projectDir(project);
    const job = this.queue.add({ prompt, type: "video", max_credits: 0, edit_asset: asset, download_quality, output_dir, file_stem: this.nextStem(output_dir, "edit") });
    return { output_dir, jobs: [jobView(job)] };
  }

  // Lengthens a clip with Flow's own Extend, which continues it seamlessly in the same tile. The prompt is framed the way
  // that worked in the user's own tests: "Continue the scene seamlessly for N seconds ... Keep the same ... style".
  async extend({ project, asset, prompt, seconds, max_credits, download_quality }: Args<"extend">) {
    const output_dir = projectDir(project);
    const body = prompt.trim().replace(/\.?$/, ".");
    const opening = /^\s*continue\b/i.test(body) ? "" : `Continue the scene seamlessly for ${seconds} seconds, picking up exactly where the clip ends. `;
    const keep = /\b(keep|maintain)\b[^.]*\b(same|style|look)\b/i.test(body) ? "" : " Keep the same characters, look, style, lighting and camera as the clip so far.";
    const text = `NO SUBTITLES, NO CAPTIONS, NO TEXT OF ANY KIND ON SCREEN. ${opening}${body}${keep} NO TEXT ON SCREEN: never add subtitles, captions, titles, speech transcripts, words or letters anywhere in the picture, at any moment; any speech is heard only, never written.`;
    const job = this.queue.add({ prompt: text, type: "video", max_credits, duration: seconds, extend_asset: asset, download_quality, output_dir, file_stem: this.nextStem(output_dir, "extend") });
    return { output_dir, jobs: [jobView(job)] };
  }

  // Flow's composer takes a start frame OR a character, never both; agent mode takes both, so this goes that way.
  async continue_shot({ project, from_asset, prompt, attach, aspect_ratio, mode, download_quality, force }: Args<"continue_shot">) {
    // A lost queue entry is not proof that nothing ran: when the owner process is replaced mid-job the job vanishes
    // while Flow carries on and charges for it. Re-running then spends twice, which is exactly what happened on
    // 2026-09-20. Flow's own grid is the only honest record, so ask it before starting another paid generation.
    if (!force) {
      const recent = (await listAssets()).slice(0, 6).filter((a) => a.kind === "video");
      const source = from_asset.toLowerCase();
      const echo = recent.find((a) => {
        const n = a.name.toLowerCase();
        return n !== source && !n.startsWith(source) && words(n).some((w) => words(source).includes(w));
      });
      if (echo) {
        throw new Error(
          `Flow already holds a recent clip called "${echo.name}", which looks like a continuation of "${from_asset}" that may have just been generated and charged for. ` +
            `Check it with flow_assets / flow_download before spending again. Pass force: true if you really do want another take.`,
        );
      }
    }
    const output_dir = projectDir(project);
    const job = this.queue.add({
      prompt,
      type: "video",
      max_credits: 0,
      continue_from: from_asset,
      attach,
      continue_mode: mode,
      aspect_ratio,
      download_quality,
      output_dir,
      file_stem: this.nextStem(output_dir, "shot"),
    });
    return { output_dir, jobs: [jobView(job)] };
  }

  async trash({ name }: Args<"trash">) {
    if (this.queue.busy) throw new Error(BUSY);
    return trashAsset(name);
  }

  async new_project(a: Args<"new_project">) {
    const rawFolder = a.project?.trim() || (a.local_only || a.init_feature ? a.title?.trim() : undefined);
    if ((a.local_only || a.init_feature) && !rawFolder) {
      throw new Error("Pass `project` or `title` when using `local_only` or `init_feature`.");
    }

    let made: { id: string; url: string; title: string } | undefined;
    if (!a.local_only) {
      if (this.queue.busy) throw new Error(BUSY);
      made = await createProject(a.title);
    }

    let dir: string | undefined;
    let feature_path: string | undefined;
    if (rawFolder) {
      dir = projectDir(rawFolder);
      mkdirSync(dir, { recursive: true });
      const metaPath = join(dir, "project.json");
      let prev: { created_at?: string; title?: string; flow_project_id?: string; flow_project_url?: string } = {};
      if (existsSync(metaPath)) {
        try { prev = JSON.parse(readFileSync(metaPath, "utf8")) as typeof prev; } catch {}
      }
      const now = new Date().toISOString();
      const projTitle = a.title?.trim() || made?.title || prev.title || rawFolder;
      const meta = {
        project: rawFolder,
        title: projTitle,
        flow_project_id: made?.id ?? prev.flow_project_id,
        flow_project_url: made?.url ?? prev.flow_project_url,
        created_at: prev.created_at ?? now,
        updated_at: now,
      };
      const tmpMeta = `${metaPath}.tmp`;
      writeFileSync(tmpMeta, JSON.stringify(meta, null, 2), "utf8");
      renameSync(tmpMeta, metaPath);

      const existingFeature = loadFeature(dir);
      if (a.init_feature || existingFeature) {
        if (a.init_feature) {
          mkdirSync(join(dir, "scenes"), { recursive: true });
          mkdirSync(join(dir, "acts"), { recursive: true });
          mkdirSync(join(dir, "locations"), { recursive: true });
        }
        const merged = mergeFeaturePlan(existingFeature, {
          project: rawFolder,
          title: a.title?.trim() || existingFeature?.title || made?.title || rawFolder,
          logline: a.logline,
          visual_style: a.visual_style,
          aspect_ratio: existingFeature ? undefined : a.aspect_ratio,
          keyframe_aspect_ratio: a.keyframe_aspect_ratio,
          default_model: a.default_model ?? (existingFeature ? undefined : "Omni 1.2 Flash"),
          flow_project_id: made?.id,
          flow_project_url: made?.url,
          flow_project_title: made?.title,
        });
        saveFeature(dir, merged);
        feature_path = join(dir, "feature.json");
      }
    }

    const note = a.local_only
      ? feature_path
        ? "Created the local project folder and starter feature bible (0 credits, offline). Link a Flow project anytime with flow_new_project({ project, title }) or add acts/scenes via flow_feature_plan."
        : "Created the local project folder (0 credits, offline)."
      : made
        ? "The Flow window now has this empty project open; every generation goes into it. Characters belong to a project, so make them again here."
        : "Project updated.";

    return {
      ...(made ? { id: made.id, url: made.url, title: made.title } : { title: a.title?.trim() || rawFolder }),
      ...(rawFolder ? { project: rawFolder, dir } : {}),
      ...(feature_path ? { feature_path } : {}),
      local_only: Boolean(a.local_only),
      note,
    };
  }

  async character(a: Args<"character">) {
    if (this.queue.busy) throw new Error(BUSY);
    if (!a.image && !a.describe) throw new Error("Pass either `describe` (Flow draws the portrait) or `image`.");
    const flowVoice = resolveFlowVoice(a.voice);
    const made = await createCharacter({ ...a, voice: flowVoice });
    // Every scene quotes the saved description in its character lock, so a character made from a picture must not
    // inherit an older description saved under the same name: it described someone else (a "Maya" with a ponytail and
    // a mustard sweater, when the new picture showed loose hair and a grey tee).
    const resolvedLook = a.describe ?? a.look;
    if (a.describe) rememberCharacter(a.name, a.describe);
    else if (a.look) rememberCharacter(a.name, a.look);
    else forgetCharacter(a.name);
    saveCharacterProfile({
      name: a.name,
      look: resolvedLook,
      personality: a.personality,
      voice: a.voice,
      voice_description: a.voice_description,
      voice_style: a.voice_style,
      kokoro_voice: a.kokoro_voice,
      voice_speed: a.voice_speed,
      never_change: a.never_change,
      wardrobes: a.wardrobes,
      portrait: made.portrait ?? (a.image && !a.image.startsWith("asset:") ? a.image : undefined),
    });
    return { ...made, use_as: `asset:${a.name}` };
  }

  async character_edit({ name, change, look }: Args<"character_edit">) {
    if (this.queue.busy) throw new Error(BUSY);
    const out = await editCharacter(name, change);
    // Every scene that references the character quotes this description in its character lock, so it has to describe
    // the NEW look - "deep navy coat" left in it would argue with a portrait whose coat is now red.
    const nextLook =
      look ??
      (change ? `${characterLook(name) ?? ""} Changed since, and this wins over anything above: ${change.replace(/[.\s]+$/, "")}`.trim() : undefined);
    if (nextLook) {
      rememberCharacter(name, nextLook);
      saveCharacterProfile({ name, look: nextLook, portrait: out.portrait });
    } else if (out.portrait) {
      saveCharacterProfile({ name, portrait: out.portrait });
    }
    return { ...out, use_as: `asset:${name}` };
  }

  async characters() {
    if (this.queue.busy) throw new Error(BUSY);
    return (await listCharacters()).map((name) => {
      const profile = getCharacterProfile(name);
      return { name, use_as: `asset:${name}`, ...(profile ? { profile } : {}) };
    });
  }

  voices = voicesHere;
  narrate = narrateHere;

  async techniques({ category }: Args<"techniques">) {
    return TECHNIQUES.filter((t) => !category || t.category === category);
  }

  async feature_plan(a: Args<"feature_plan">) {
    const dir = projectDir(a.project);
    const merged = mergeFeaturePlan(loadFeature(dir), a);
    for (const ch of merged.characters) {
      if (ch.look) rememberCharacter(ch.name, ch.look);
      saveCharacterProfile({
        name: ch.name,
        look: ch.look,
        never_change: ch.never_change,
        personality: ch.personality,
        voice: ch.voice,
        voice_description: ch.voice_description,
        voice_style: ch.voice_style,
        kokoro_voice: ch.kokoro_voice,
        voice_speed: ch.voice_speed,
        wardrobes: ch.wardrobes,
        portrait: ch.portrait,
        sheet_paths: ch.sheet_paths,
      });
    }
    saveFeature(dir, merged);
    return {
      path: join(dir, "feature.json"),
      manifest: summarizeFeature(merged),
      estimate: estimateFeature(merged),
    };
  }

  async feature_status({ project }: Args<"feature_status">) {
    if (!project) return { root: OUTPUT_ROOT, features: listFeatureProjects(OUTPUT_ROOT), queue: this.queue.getState() };
    const dir = projectDir(project);
    syncFeatureFromJobs(dir, this.queue.list());
    const m = loadFeature(dir);
    if (!m) throw new Error(`No feature plan found in "${project}". Create one with flow_feature_plan first.`);
    return {
      path: join(dir, "feature.json"),
      manifest: summarizeFeature(m),
      estimate: estimateFeature(m),
      queue: this.queue.getState(),
    };
  }

  async feature_shoot(a: Args<"feature_shoot">) {
    const dir = projectDir(a.project);
    syncFeatureFromJobs(dir, this.queue.list());
    const m = loadFeature(dir);
    if (!m) throw new Error(`No feature plan found in "${a.project}". Create one with flow_feature_plan first.`);

    const isJobActive = (id?: string) => {
      if (!id) return false;
      const st = this.queue.get(id)?.status;
      return st === "queued" || st === "running";
    };

    if (a.phase === "cast") {
      if (this.queue.busy) throw new Error(BUSY);
      const targets = m.characters.filter((c) => !c.flow_asset).slice(0, a.max_shots);
      if (!targets.length) {
        return { project: m.project, phase: a.phase, created: 0, note: "All planned characters already have flow_asset set." };
      }
      const existingFlow = await listCharacters().catch(() => []);
      const existingMap = new Map(existingFlow.map((n) => [n.toLowerCase(), n]));
      const syncCastProfile = (ch: (typeof m.characters)[number]) =>
        saveCharacterProfile({
          name: ch.name,
          look: ch.look,
          never_change: ch.never_change,
          personality: ch.personality,
          voice: resolveFlowVoice(ch.voice),
          voice_description: ch.voice_description,
          voice_style: ch.voice_style,
          kokoro_voice: ch.kokoro_voice,
          voice_speed: ch.voice_speed,
          wardrobes: ch.wardrobes,
          portrait: ch.portrait,
          sheet_paths: ch.sheet_paths,
        });
      const created: { name: string; use_as: string; portrait?: string }[] = [];
      for (const ch of targets) {
        const matched = existingMap.get(ch.name.toLowerCase());
        if (matched) {
          ch.flow_asset = `asset:${matched}`;
          if (ch.look) rememberCharacter(ch.name, ch.look);
          syncCastProfile(ch);
          created.push({ name: ch.name, use_as: ch.flow_asset, portrait: ch.portrait });
          continue;
        }
        if (!ch.portrait && !ch.look) {
          throw new Error(`Character "${ch.name}" needs either \`look\` or \`portrait\` in feature_plan before phase='cast'.`);
        }
        const out = await createCharacter({
          name: ch.name,
          describe: ch.portrait ? undefined : ch.look,
          image: ch.portrait,
          aspect_ratio: ch.aspect_ratio,
          personality: ch.personality,
          voice: resolveFlowVoice(ch.voice),
        });
        ch.flow_asset = `asset:${ch.name}`;
        if (out.portrait) ch.portrait = out.portrait;
        if (ch.look) rememberCharacter(ch.name, ch.look);
        syncCastProfile(ch);
        created.push({ name: ch.name, use_as: ch.flow_asset, portrait: ch.portrait });
      }
      saveFeature(dir, m);
      return { project: m.project, phase: a.phase, created: created.length, characters: created };
    }

    if (a.phase === "poster") {
      if (m.poster_path && existsSync(m.poster_path) && !a.shot_ids) {
        return { project: m.project, phase: a.phase, queued: 0, poster_path: m.poster_path, note: "Poster already generated." };
      }
      if (isJobActive(m.poster_job_id)) {
        return { project: m.project, phase: a.phase, queued: 0, skipped_in_progress: 1, note: "Poster generation is already queued/running." };
      }
      const posterDir = join(dir, "poster");
      mkdirSync(posterDir, { recursive: true });
      const body =
        m.poster_prompt?.trim() ||
        `Theatrical 2:3 movie poster for "${m.title}"${m.logline ? `: ${m.logline}` : ""}.${m.visual_style ? ` Visual style: ${m.visual_style}.` : ""} Iconic key art composition.`;
      const job = this.queue.add({
        prompt: body,
        type: "image",
        max_credits: 0,
        aspect_ratio: "2:3",
        download_quality: a.download_quality,
        output_dir: posterDir,
        file_stem: `poster-${safeId(m.title)}`,
        feature_meta: { project: m.project, phase: "poster" },
      });
      m.poster_job_id = job.id;
      saveFeature(dir, m);
      return { project: m.project, phase: a.phase, queued: 1, jobs: [jobView(job)] };
    }

    if (a.phase === "locations") {
      const wanted = a.location_names?.map((n) => n.toLowerCase());
      let skipped_in_progress = 0;
      const eligible = m.locations.filter((l) => {
        if (wanted && !wanted.includes(l.name.toLowerCase())) return false;
        if (l.reference_image && existsSync(l.reference_image)) return false;
        if (isJobActive(l.location_job_id)) {
          skipped_in_progress++;
          return false;
        }
        return true;
      });
      const targets = eligible.slice(0, a.max_shots);
      if (!targets.length) {
        return {
          project: m.project,
          phase: a.phase,
          queued: 0,
          skipped_in_progress,
          note: skipped_in_progress
            ? `${skipped_in_progress} location(s) already queued/running.`
            : "All matching locations already have reference images.",
        };
      }
      const locDir = join(dir, "locations");
      mkdirSync(locDir, { recursive: true });
      const jobs: Job[] = [];
      const keyAspect = m.keyframe_aspect_ratio ?? m.aspect_ratio;
      for (const loc of targets) {
        const prompt = `${loc.description.trim().replace(/\.?$/, ".")}${loc.lighting ? ` Lighting: ${loc.lighting}.` : ""}${m.visual_style ? ` Visual style: ${m.visual_style}.` : ""} Empty establishing location still, no text, no watermarks.`;
        const job = this.queue.add({
          prompt,
          type: "image",
          max_credits: 0,
          aspect_ratio: keyAspect,
          output_dir: locDir,
          file_stem: safeId(loc.name),
          feature_meta: { project: m.project, phase: "location", location_name: loc.name },
        });
        loc.location_job_id = job.id;
        jobs.push(job);
      }
      saveFeature(dir, m);
      return { project: m.project, phase: a.phase, queued: jobs.length, skipped_in_progress, jobs: jobs.map(jobView) };
    }

    if (a.phase === "restyle") {
      if (!a.shot_ids?.length) throw new Error("phase='restyle' requires `shot_ids` naming the shots to restyle.");
      if (!a.restyle_prompt?.trim()) throw new Error("phase='restyle' requires `restyle_prompt`.");
      if (!a.acknowledge_cost) throw new Error("phase='restyle' spends credits without a prior quote; pass acknowledge_cost: true after confirming with the user.");
      const wanted = new Set(a.shot_ids);
      const jobs: Job[] = [];
      for (const act of m.acts) {
        for (const sc of act.scenes) {
          for (const sh of sc.shots) {
            if (!wanted.has(sh.id)) continue;
            if (!sh.flow_title) throw new Error(`Shot "${sh.id}" has no recorded flow_title yet; film it or set flow_title in feature_plan first.`);
            const scDir = join(dir, "scenes", safeId(sc.id));
            mkdirSync(scDir, { recursive: true });
            const job = this.queue.add({
              prompt: a.restyle_prompt.trim(),
              type: "video",
              max_credits: 0,
              edit_asset: sh.flow_title,
              download_quality: a.download_quality,
              output_dir: scDir,
              file_stem: `shot-${safeId(sh.id)}-restyle`,
              feature_meta: { project: m.project, phase: "restyle", shot_id: sh.id },
            });
            sh.video_job_id = job.id;
            jobs.push(job);
          }
        }
      }
      if (!jobs.length) throw new Error("No matching shots found for restyle.");
      saveFeature(dir, m);
      return { project: m.project, phase: a.phase, queued: jobs.length, jobs: jobs.map(jobView) };
    }

    if (a.phase === "upscale") {
      const wanted = a.shot_ids ? new Set(a.shot_ids) : null;
      const jobs: Job[] = [];
      let skipped_over_10s = 0;
      for (const act of m.acts) {
        if (a.act_id && act.id !== a.act_id) continue;
        for (const sc of act.scenes) {
          if (a.scene_id && sc.id !== a.scene_id) continue;
          for (const sh of sc.shots) {
            if (jobs.length >= a.max_shots) break;
            if (wanted && !wanted.has(sh.id)) continue;
            if (!sh.flow_title || sh.upscaled_1080p) continue;
            const totalDur = shotTotalDuration(sh, m.default_model);
            if (totalDur > 10 && !a.force_paid_upscale) {
              skipped_over_10s++;
              continue;
            }
            const scDir = join(dir, "scenes", safeId(sc.id));
            mkdirSync(scDir, { recursive: true });
            const job = this.queue.add({
              prompt: `1080p upscale of ${sh.flow_title}`,
              type: "video",
              max_credits: 0,
              upscale_asset: sh.flow_title,
              download_quality: "upscaled",
              output_dir: scDir,
              file_stem: `shot-${safeId(sh.id)}-1080p`,
              feature_meta: { project: m.project, phase: "upscale", shot_id: sh.id },
            });
            jobs.push(job);
          }
        }
      }
      saveFeature(dir, m);
      return { project: m.project, phase: a.phase, queued: jobs.length, skipped_over_10s, jobs: jobs.map(jobView) };
    }

    // Collect candidate shots in screenplay order.
    const shotFilter = a.shot_ids ? new Set(a.shot_ids) : null;
    const candidates: { scene: FeatureScene; shot: FeatureShot; prevShot?: FeatureShot; needStartKey?: boolean; needEndKey?: boolean }[] = [];
    let skipped_in_progress = 0;
    for (const act of m.acts) {
      if (a.act_id && act.id !== a.act_id) continue;
      for (const sc of act.scenes) {
        if (a.scene_id && sc.id !== a.scene_id) continue;
        for (let idx = 0; idx < sc.shots.length; idx++) {
          const sh = sc.shots[idx];
          if (shotFilter && !shotFilter.has(sh.id)) continue;
          const hasKey = Boolean(sh.keyframe_path && existsSync(sh.keyframe_path));
          const hasEndKey = Boolean(sh.end_keyframe_path && existsSync(sh.end_keyframe_path));
          const hasClip = Boolean(sh.clip_path && existsSync(sh.clip_path));
          if (a.phase === "keyframes") {
            const needStartKey = (shotFilter ? true : !hasKey) && !isJobActive(sh.keyframe_job_id);
            const needEndKey = Boolean(sh.end_keyframe_prompt?.trim()) && (shotFilter ? true : !hasEndKey) && !isJobActive(sh.end_keyframe_job_id);
            if (!needStartKey && !needEndKey) {
              if (isJobActive(sh.keyframe_job_id) || isJobActive(sh.end_keyframe_job_id)) skipped_in_progress++;
              continue;
            }
            candidates.push({ scene: sc, shot: sh, needStartKey, needEndKey });
          } else if (a.phase === "draft") {
            if (isJobActive(sh.video_job_id)) { skipped_in_progress++; continue; }
            if (!shotFilter && (hasClip || sh.status === "approved")) continue;
            candidates.push({ scene: sc, shot: sh, prevShot: idx > 0 ? sc.shots[idx - 1] : undefined });
          } else {
            if (isJobActive(sh.video_job_id)) { skipped_in_progress++; continue; }
            const hasFinal = hasClip && (sh.clip_resolution ?? sh.resolution) === "720p";
            if (!shotFilter && (hasFinal || sh.status === "approved")) continue;
            candidates.push({ scene: sc, shot: sh, prevShot: idx > 0 ? sc.shots[idx - 1] : undefined });
          }
        }
      }
    }

    if (!candidates.length) {
      return {
        project: m.project,
        phase: a.phase,
        queued: 0,
        skipped_in_progress,
        note: skipped_in_progress
          ? `${skipped_in_progress} matching shot(s) already queued/running.`
          : "No matching unfinished shots found.",
      };
    }

    const selected = candidates.slice(0, a.max_shots);
    for (const { shot } of selected) {
      if (shot.technique && !techniqueById(shot.technique)) {
        throw new Error(`Shot ${shot.id}: unknown technique "${shot.technique}". Call flow_techniques for valid ids.`);
      }
    }

    if (a.phase === "keyframes") {
      const keyAspect = m.keyframe_aspect_ratio ?? m.aspect_ratio;
      const jobs: Job[] = [];
      const byScene = new Map<string, { scene: FeatureScene; items: typeof selected }>();
      for (const item of selected) {
        const entry = byScene.get(item.scene.id) ?? { scene: item.scene, items: [] };
        entry.items.push(item);
        byScene.set(item.scene.id, entry);
      }

      for (const { scene, items } of byScene.values()) {
        const scDir = join(dir, "scenes", safeId(scene.id));
        mkdirSync(scDir, { recursive: true });
        const startItems = items.filter((x) => x.needStartKey);
        const useAgentForScene =
          a.engine === "agent" ||
          (a.engine === "auto" && startItems.length >= 2 && startItems.every((x) => !x.shot.technique));

        if (useAgentForScene && startItems.length) {
          const onDiskNums = existsSync(scDir) ? readdirSync(scDir).map((f) => Number(f.match(/^scene-(\d+)/)?.[1] ?? 0)) : [];
          const queuedNums = this.queue
            .list()
            .filter((j) => j.params.output_dir === scDir)
            .flatMap((j) => j.params.agent_numbers ?? [Number(j.params.file_stem.match(/^scene-(\d+)/)?.[1] ?? 0)]);
          let nextNum = Math.max(0, ...onDiskNums, ...queuedNums) + 1;

          for (let start = 0; start < startItems.length; start += 50) {
            const batch = startItems.slice(start, start + 50).map((x) => x.shot);
            const refMap = new Map<string, { image: string; name: string }>();
            const sceneRefs: string[][] = [];
            const prompts = batch.map((sh) => {
              const composed = composeShotPrompt(m, scene, sh, { phase: "keyframe", hasStartFrame: false });
              const names: string[] = [];
              for (const r of composed.reference_images) {
                let entry = refMap.get(r);
                if (!entry && refMap.size < 10) {
                  const label = r.startsWith("asset:") ? r.slice(6).trim() : `ref-${refMap.size + 1}`;
                  entry = { image: r, name: label.slice(0, 40) || `ref-${refMap.size + 1}` };
                  refMap.set(r, entry);
                }
                if (entry) names.push(entry.name);
              }
              sceneRefs.push(names);
              return composed.outfit ? `${composed.prompt} Wardrobe: ${composed.outfit}.` : composed.prompt;
            });
            const agentNumbers = batch.map(() => nextNum++);
            const references = [...refMap.values()];
            const job = this.queue.add({
              prompt: `Keyframes (${scene.id}): ${batch.length} stills`,
              type: "image",
              max_credits: 0,
              aspect_ratio: keyAspect,
              download_quality: a.download_quality,
              agent_scenes: prompts,
              agent_numbers: agentNumbers,
              agent_refs: references.length ? references : undefined,
              agent_scene_refs: references.length ? sceneRefs : undefined,
              output_dir: scDir,
              file_stem: `scene-${String(agentNumbers[0]).padStart(2, "0")}`,
              feature_meta: {
                project: m.project,
                phase: "keyframe",
                shot_ids: batch.map((s) => s.id),
                agent_numbers: agentNumbers,
              },
            });
            batch.forEach((sh) => {
              sh.keyframe_job_id = job.id;
              sh.status = "keyframe_queued";
            });
            jobs.push(job);
          }
        } else if (startItems.length) {
          let prevJobId: string | undefined;
          for (const { shot } of startItems) {
            const composed = composeShotPrompt(m, scene, shot, { phase: "keyframe", hasStartFrame: false });
            const job = this.queue.add({
              prompt: buildScenePrompt({
                prompt: composed.prompt,
                type: "image",
                reference_images: composed.reference_images,
                technique: shot.technique,
                outfit: composed.outfit,
                reference_previous: Boolean(prevJobId && !composed.reference_images.length),
              }),
              type: "image",
              max_credits: 0,
              aspect_ratio: keyAspect,
              reference_images: composed.reference_images.length ? composed.reference_images : undefined,
              reference_from: prevJobId && !composed.reference_images.length ? prevJobId : undefined,
              download_quality: a.download_quality,
              output_dir: scDir,
              file_stem: `keyframe-${safeId(shot.id)}`,
              feature_meta: { project: m.project, phase: "keyframe", shot_id: shot.id },
            });
            shot.keyframe_job_id = job.id;
            shot.status = "keyframe_queued";
            prevJobId = job.id;
            jobs.push(job);
          }
        }

        // Queue any closing keyframes (exact mode, referencing start keyframe when available so transitions lock).
        for (const { shot } of items.filter((x) => x.needEndKey)) {
          const composed = composeShotPrompt(m, scene, { ...shot, prompt: shot.end_keyframe_prompt! }, { phase: "keyframe", hasStartFrame: false });
          const startKeyFile = shot.keyframe_path && existsSync(shot.keyframe_path) ? shot.keyframe_path : undefined;
          const startKeyJob = !startKeyFile && !useAgentForScene ? shot.keyframe_job_id : undefined;
          const refs = startKeyFile ? [startKeyFile, ...composed.reference_images].slice(0, 3) : composed.reference_images;
          const job = this.queue.add({
            prompt: buildScenePrompt({
              prompt: composed.prompt,
              type: "image",
              reference_images: refs,
              technique: shot.technique,
              outfit: composed.outfit,
              reference_previous: Boolean(startKeyFile || startKeyJob),
            }),
            type: "image",
            max_credits: 0,
            aspect_ratio: keyAspect,
            reference_images: refs.length ? refs : undefined,
            reference_from: startKeyJob,
            download_quality: a.download_quality,
            output_dir: scDir,
            file_stem: `keyframe-${safeId(shot.id)}-end`,
            feature_meta: { project: m.project, phase: "end_keyframe", shot_id: shot.id },
          });
          shot.end_keyframe_job_id = job.id;
          jobs.push(job);
        }
      }
      saveFeature(dir, m);
      return {
        project: m.project,
        phase: a.phase,
        queued: jobs.length,
        skipped_in_progress,
        remaining_candidates: Math.max(0, candidates.length - selected.length),
        jobs: jobs.map(jobView),
      };
    }

    // Video shooting phases: draft (360p) or final (720p).
    const resolution: "360p" | "720p" = a.phase === "draft" ? "360p" : "720p";
    let estimated_batch_credits = 0;
    let stopped_by_budget = false;

    // Pre-flight validation across the whole batch before queueing a single paid job.
    const planned: {
      scene: FeatureScene;
      shot: FeatureShot;
      prevShot?: FeatureShot;
      model: string;
      duration?: number;
      est: number;
    }[] = [];
    const plannedShotIds = new Set<string>();

    for (const { scene, shot, prevShot } of selected) {
      const model = shot.model ?? m.default_model;
      const duration = /veo/i.test(model) ? undefined : Math.max(3, Math.min(15, shot.duration ?? 8));
      const baseEst = estimateShotCredits(model, resolution, duration ?? 8);
      if (baseEst > a.max_credits_per_shot) {
        throw new Error(
          `Shot "${shot.id}" is estimated at ${baseEst} credits (${resolution}, ${duration ?? 8}s), which exceeds max_credits_per_shot (${a.max_credits_per_shot}). Raise max_credits_per_shot, shorten duration, or shoot phase: "draft".`,
        );
      }
      let extEstTotal = 0;
      for (const [k, ext] of (shot.extensions ?? []).entries()) {
        const extEst = estimateExtensionCredits(resolution, ext.seconds);
        if (extEst > a.max_credits_per_shot) {
          throw new Error(
            `Shot "${shot.id}" extension #${k + 1} (${ext.seconds}s at ${resolution}) is estimated at ${extEst} credits, exceeding max_credits_per_shot (${a.max_credits_per_shot}).`,
          );
        }
        extEstTotal += extEst;
      }
      const totalEst = baseEst + extEstTotal;
      if (a.budget_credits !== undefined && estimated_batch_credits + totalEst > a.budget_credits) {
        stopped_by_budget = true;
        break;
      }
      const useAgentContinue = shot.continuation_mode === "agent_exact" || shot.continuation_mode === "agent_likeness";
      if (useAgentContinue) {
        if (!a.acknowledge_cost) {
          throw new Error(`Shot "${shot.id}" uses continuation_mode="${shot.continuation_mode}" (Flow Agent mode shows no prior quote); pass acknowledge_cost: true after confirming with the user.`);
        }
        if (!prevShot) throw new Error(`Shot "${shot.id}" uses continuation_mode="${shot.continuation_mode}" without a preceding shot in the scene.`);
        const prevReady = plannedShotIds.has(prevShot.id) || Boolean(prevShot.flow_title);
        if (!prevReady) {
          throw new Error(`Shot "${shot.id}" needs preceding shot "${prevShot.id}" to have a recorded flow_title (or be in this batch) before agent continuation.`);
        }
      } else if (shot.chain_previous && prevShot) {
        const prevReady = plannedShotIds.has(prevShot.id) || Boolean(prevShot.clip_path && existsSync(prevShot.clip_path));
        if (!prevReady) {
          throw new Error(
            `Shot "${shot.id}" has chain_previous: true, but preceding shot "${prevShot.id}" has not been filmed yet. Film "${prevShot.id}" first or include it in this batch.`,
          );
        }
      }
      estimated_batch_credits += totalEst;
      plannedShotIds.add(shot.id);
      planned.push({ scene, shot, prevShot, model, duration, est: totalEst });
    }

    const jobs: Job[] = [];
    const jobByShotId = new Map<string, string>();
    for (const { scene, shot, prevShot, model, duration } of planned) {
      const scDir = join(dir, "scenes", safeId(scene.id));
      mkdirSync(scDir, { recursive: true });

      const hasExts = Boolean(shot.extensions?.length);
      const autoUpscale = a.phase === "final" && !a.download_quality && a.auto_1080p_free && !hasExts && (duration ?? 8) <= 10;
      const dlQuality = a.download_quality ?? (autoUpscale ? "upscaled" : undefined);

      let baseJob: Job;
      if ((shot.continuation_mode === "agent_exact" || shot.continuation_mode === "agent_likeness") && prevShot) {
        const prevJob = jobByShotId.get(prevShot.id);
        const composed = composeShotPrompt(m, scene, shot, { phase: "video", hasStartFrame: false });
        baseJob = this.queue.add({
          prompt: buildScenePrompt({
            prompt: composed.prompt,
            type: "video",
            technique: shot.technique,
            on_screen_text: shot.on_screen_text,
          }),
          type: "video",
          max_credits: 0,
          aspect_ratio: m.aspect_ratio,
          continue_from: prevJob ? undefined : prevShot.flow_title,
          continue_from_job: prevJob,
          continue_mode: shot.continuation_mode === "agent_likeness" ? "likeness" : "exact",
          attach: shot.characters?.slice(0, 3),
          download_quality: dlQuality,
          output_dir: scDir,
          file_stem: `shot-${safeId(shot.id)}-${resolution}`,
          feature_meta: { project: m.project, phase: "video", shot_id: shot.id, resolution },
        });
      } else {
        const keyframe = a.use_keyframes_as_first_frame && shot.keyframe_path && existsSync(shot.keyframe_path) ? shot.keyframe_path : undefined;
        const endKeyframe = a.use_keyframes_as_first_frame && shot.end_keyframe_path && existsSync(shot.end_keyframe_path) ? shot.end_keyframe_path : undefined;
        const prevQueuedJob = prevShot ? jobByShotId.get(prevShot.id) : undefined;
        const prevClipPath = prevShot?.clip_path && existsSync(prevShot.clip_path) ? prevShot.clip_path : undefined;

        let chain_from: string | undefined;
        let first_frame: string | undefined;
        if (shot.chain_previous && prevQueuedJob) {
          chain_from = prevQueuedJob;
        } else if (shot.chain_previous && prevClipPath) {
          first_frame = prevClipPath;
        } else if (keyframe) {
          first_frame = keyframe;
        }

        const hasStartFrame = Boolean(chain_from || first_frame || endKeyframe);
        const composed = composeShotPrompt(m, scene, shot, { phase: "video", hasStartFrame });

        baseJob = this.queue.add({
          prompt: buildScenePrompt({
            prompt: composed.prompt,
            type: "video",
            reference_images: composed.reference_images,
            technique: shot.technique,
            outfit: composed.outfit,
            on_screen_text: shot.on_screen_text,
          }),
          type: "video",
          model,
          aspect_ratio: m.aspect_ratio,
          duration,
          resolution: /veo/i.test(model) ? undefined : resolution,
          max_credits: a.max_credits_per_shot,
          first_frame,
          last_frame: endKeyframe,
          chain_from,
          reference_images: !hasStartFrame && composed.reference_images.length ? composed.reference_images : undefined,
          download_quality: dlQuality,
          output_dir: scDir,
          file_stem: `shot-${safeId(shot.id)}-${resolution}`,
          feature_meta: { project: m.project, phase: "video", shot_id: shot.id, resolution },
        });
      }
      shot.video_job_id = baseJob.id;
      shot.status = "video_queued";
      let latestJobForShot = baseJob;
      jobs.push(baseJob);

      // Queue native Omni 1.2 Flash Extend hops sequentially into the same Flow tile.
      for (const [k, ext] of (shot.extensions ?? []).entries()) {
        const body = ext.prompt.trim().replace(/\.?$/, ".");
        const opening = /^\s*continue\b/i.test(body) ? "" : `Continue the scene seamlessly for ${ext.seconds} seconds, picking up exactly where the clip ends. `;
        const keep = /\b(keep|maintain)\b[^.]*\b(same|style|look)\b/i.test(body) ? "" : " Keep the same characters, look, style, lighting and camera as the clip so far.";
        const extPrompt = `NO SUBTITLES, NO CAPTIONS, NO TEXT OF ANY KIND ON SCREEN. ${opening}${body}${keep} NO TEXT ON SCREEN: never add subtitles, captions, titles, speech transcripts, words or letters anywhere in the picture, at any moment; any speech is heard only, never written.`;
        const extJob = this.queue.add({
          prompt: extPrompt,
          type: "video",
          max_credits: a.max_credits_per_shot,
          duration: ext.seconds,
          extend_from: latestJobForShot.id,
          download_quality: a.download_quality,
          output_dir: scDir,
          file_stem: `shot-${safeId(shot.id)}-${resolution}-ext${k + 1}`,
          feature_meta: { project: m.project, phase: "extend", shot_id: shot.id, resolution, extension_index: k },
        });
        ext.job_id = extJob.id;
        latestJobForShot = extJob;
        jobs.push(extJob);
      }

      jobByShotId.set(shot.id, latestJobForShot.id);
    }

    saveFeature(dir, m);
    return {
      project: m.project,
      phase: a.phase,
      resolution,
      queued: jobs.length,
      skipped_in_progress,
      estimated_batch_credits,
      stopped_by_budget,
      remaining_candidates: Math.max(0, candidates.length - planned.length),
      jobs: jobs.map(jobView),
    };
  }

  async feature_assemble(a: Args<"feature_assemble">) {
    const dir = projectDir(a.project);
    syncFeatureFromJobs(dir, this.queue.list());
    const m = loadFeature(dir);
    if (!m) throw new Error(`No feature plan found in "${a.project}". Create one with flow_feature_plan first.`);

    if (a.scope === "scene") {
      let targetScene: FeatureScene | undefined;
      let parentAct: (typeof m.acts)[number] | undefined;
      for (const act of m.acts) {
        const found = a.scene_id
          ? act.scenes.find((s) => s.id === a.scene_id)
          : act.scenes.find(
              (s) =>
                (s.status !== "assembled" || s.stale) &&
                s.shots.length > 0 &&
                s.shots.every((sh) => sh.clip_path && existsSync(sh.clip_path)),
            );
        if (found) { targetScene = found; parentAct = act; break; }
      }
      if (!targetScene) {
        throw new Error(a.scene_id ? `Scene "${a.scene_id}" not found in feature plan.` : "No ready, unassembled scene found (finish shooting all shots in a scene first).");
      }
      const missing = targetScene.shots.filter((sh) => !sh.clip_path || !existsSync(sh.clip_path)).map((sh) => sh.id);
      if (missing.length) {
        throw new Error(`Scene "${targetScene.id}" is missing clips for shot(s): ${missing.join(", ")}.`);
      }
      const hasExtended = targetScene.shots.some((sh) => sh.extensions?.length);
      const res = await assemble({
        dir: join(dir, "scenes"),
        clips: targetScene.shots.map((sh) => sh.clip_path!),
        output_name: a.output_name ?? safeId(targetScene.id),
        music: a.music ?? targetScene.music_path,
        music_volume: a.music_volume ?? targetScene.music_volume ?? 0.25,
        clip_volume: a.clip_volume,
        voiceover: a.voiceover ?? targetScene.narration_path,
        duck_music: a.duck_music,
        loudness: a.loudness,
        remove_watermark: a.remove_watermark,
        watermark_margin: a.watermark_margin ?? (a.remove_watermark && hasExtended ? 10 : undefined),
        size: a.size,
      });
      targetScene.assembled_path = res.output;
      targetScene.status = "assembled";
      targetScene.stale = false;
      if (parentAct?.assembled_path) parentAct.stale = true;
      if (m.master_path) m.master_stale = true;
      saveFeature(dir, m);
      return { scope: "scene", scene_id: targetScene.id, ...res };
    }

    if (a.scope === "act") {
      const targetAct = a.act_id
        ? m.acts.find((act) => act.id === a.act_id)
        : m.acts.find(
            (act) =>
              (!act.assembled_path || act.stale) &&
              act.scenes.length > 0 &&
              act.scenes.every((s) => s.assembled_path && existsSync(s.assembled_path)),
          );
      if (!targetAct) {
        throw new Error(a.act_id ? `Act "${a.act_id}" not found in feature plan.` : "No ready, unassembled act found (assemble all scenes in an act first).");
      }
      const missing = targetAct.scenes.filter((s) => !s.assembled_path || !existsSync(s.assembled_path)).map((s) => s.id);
      if (missing.length) {
        throw new Error(`Act "${targetAct.id}" needs these scenes assembled first: ${missing.join(", ")}.`);
      }
      const res = await concatReels({
        dir: join(dir, "acts"),
        output_name: a.output_name ?? safeId(targetAct.id),
        reels: targetAct.scenes.map((sc) => ({ file: sc.assembled_path!, title: sc.title })),
        dip_seconds: a.dip_seconds,
        music: a.music ?? targetAct.music_path,
        music_volume: a.music_volume ?? 0.25,
        voiceover: a.voiceover,
        duck_music: a.duck_music,
        loudness: a.loudness,
        stream_copy: a.stream_copy,
        size: a.size,
      });
      targetAct.assembled_path = res.output;
      targetAct.scene_chapters = res.chapters.map((c) => ({
        title: c.title,
        offset: c.start,
        duration: Math.max(0.01, (c.end ?? res.duration) - c.start),
      }));
      targetAct.stale = false;
      if (m.master_path) m.master_stale = true;
      saveFeature(dir, m);
      return { scope: "act", act_id: targetAct.id, ...res };
    }

    // scope === "master"
    if (!m.acts.length) throw new Error("Feature plan has 0 acts; add acts and scenes with flow_feature_plan first.");
    const allActsFresh = m.acts.every((act) => !act.stale && act.assembled_path && existsSync(act.assembled_path));
    if (!allActsFresh) {
      const staleScenes = m.acts.flatMap((act) =>
        act.scenes.filter((sc) => sc.stale && sc.assembled_path && existsSync(sc.assembled_path)).map((sc) => sc.id),
      );
      if (staleScenes.length) {
        throw new Error(
          `Master assembly refused: stale scene(s) need re-assembly first (${staleScenes.join(", ")}). Re-run flow_feature_assemble scope='scene' for them.`,
        );
      }
    }
    const reels = allActsFresh
      ? m.acts.map((act) => ({
          file: act.assembled_path!,
          title: act.title,
          intertitle: a.include_intertitles ? act.intertitle : undefined,
          sub_chapters: act.scene_chapters,
        }))
      : m.acts.flatMap((act) =>
          act.scenes.map((sc, idx) => {
            if (!sc.assembled_path || !existsSync(sc.assembled_path)) {
              throw new Error(`Master assembly needs scene "${sc.id}" (${sc.title}) assembled first.`);
            }
            return {
              file: sc.assembled_path,
              title: `${act.title} — ${sc.title}`,
              intertitle: a.include_intertitles && idx === 0 ? act.intertitle : undefined,
            };
          }),
        );
    const res = await concatReels({
      dir,
      output_name: a.output_name ?? `${safeId(m.title)}-master`,
      reels,
      title_card: a.title_card,
      end_card: a.end_card,
      dip_seconds: a.dip_seconds,
      music: a.music,
      music_volume: a.music_volume ?? 0.25,
      voiceover: a.voiceover,
      duck_music: a.duck_music,
      loudness: a.loudness,
      stream_copy: a.stream_copy,
      size: a.size,
    });
    m.master_path = res.output;
    m.master_stale = false;
    saveFeature(dir, m);
    return { scope: "master", ...res };
  }

  async queue_control(a: Args<"queue_control">) {
    if (a.action === "pause") return this.queue.pause(a.reason);
    if (a.action === "resume") return this.queue.resume();
    if (a.action === "clear_finished") return this.queue.clearFinished();
    if (a.action === "set_budget") return this.queue.setCreditLimit(a.credit_limit ?? null);
    return this.queue.getState();
  }

  async explorer_presets() {
    return { angles: SHOT_ANGLES, packs: Object.values(SHOT_PACKS) };
  }

  async shot_explorer(a: Args<"shot_explorer">) {
    const checkRef = (r: string) => {
      if (!r.startsWith("asset:") && !existsSync(r)) {
        throw new Error(`Shot Explorer reference not found: ${r}`);
      }
    };
    checkRef(a.source);
    for (const r of a.extra_references ?? []) checkRef(r);

    const allRefs = [a.source, ...(a.extra_references ?? [])].slice(0, 3);
    const resolved = resolveAngles({ angles: a.angles, pack: a.pack, custom_angles: a.custom_angles });
    const look = a.source.startsWith("asset:") ? characterLook(a.source.slice(6)) : undefined;
    const prompts = resolved.map((ang) =>
      buildExplorerPrompt(ang, {
        subject: a.subject,
        scene: a.scene,
        style: a.style,
        pose: a.pose,
        characterLook: look,
      }),
    );

    const output_dir = join(projectDir(a.project), "explorer");
    mkdirSync(output_dir, { recursive: true });

    const useAgent = a.engine === "agent" || (a.engine === "auto" && resolved.length >= 5 && a.download_quality !== "upscaled");
    const jobs: Job[] = [];

    if (useAgent) {
      const agentRefs = allRefs.map((image, idx) => ({
        image,
        name: image.startsWith("asset:") ? image.slice(6).trim().slice(0, 40) || `cast-${idx + 1}` : idx === 0 ? "source" : `ref-${idx + 1}`,
      }));
      const refNames = agentRefs.map((r) => r.name);
      const job = this.queue.add({
        prompt: `Shot Explorer (${resolved.length} angles, ${a.pose} pose)`,
        type: "image",
        max_credits: 0,
        aspect_ratio: a.aspect_ratio,
        download_quality: a.download_quality,
        output_dir,
        file_stem: this.nextStem(output_dir, "explorer"),
        agent_scenes: prompts,
        agent_refs: agentRefs,
        agent_scene_refs: prompts.map(() => refNames),
        reference_images: allRefs,
      });
      jobs.push(job);
    } else {
      for (const [idx, angle] of resolved.entries()) {
        const job = this.queue.add({
          prompt: prompts[idx],
          type: "image",
          max_credits: 0,
          aspect_ratio: a.aspect_ratio,
          download_quality: a.download_quality,
          reference_images: allRefs,
          output_dir,
          file_stem: `exp-${String(idx + 1).padStart(2, "0")}-${safeId(angle.id)}`,
        });
        jobs.push(job);
      }
    }

    return {
      project: a.project,
      output_dir,
      engine: useAgent ? "agent" : "exact",
      credits: 0,
      aspect_ratio: a.aspect_ratio,
      pose: a.pose,
      angles: resolved.map((x) => ({ id: x.id, name: x.name, lens: x.lens })),
      jobs: jobs.map(jobView),
    };
  }

  async character_profile(a: Args<"character_profile">) {
    const hasFields = [
      a.look,
      a.never_change,
      a.personality,
      a.voice,
      a.voice_description,
      a.voice_style,
      a.kokoro_voice,
      a.voice_speed,
      a.wardrobe_default,
      a.wardrobes,
      a.portrait,
      a.sheet_paths,
    ].some((v) => v !== undefined);
    const action = a.action ?? (!a.name ? "list" : hasFields ? "save" : "get");

    if (action === "list") {
      const profiles = listCharacterProfiles();
      return { count: profiles.length, profiles };
    }
    if (!a.name?.trim()) throw new Error(`character_profile action='${action}' requires \`name\`.`);
    if (action === "get") {
      const profile = getCharacterProfile(a.name);
      if (!profile) throw new Error(`Character profile "${a.name}" not found.`);
      return { profile };
    }
    if (action === "delete") {
      return { deleted: deleteCharacterProfile(a.name), name: a.name };
    }
    const { action: _act, ...rest } = a;
    const profile = saveCharacterProfile({ ...rest, name: a.name });
    return { saved: true, profile };
  }

  async character_sheet(a: Args<"character_sheet">) {
    const prof = getCharacterProfile(a.name);
    const source =
      a.source?.trim() ||
      (prof?.portrait && existsSync(prof.portrait) ? prof.portrait : `asset:${a.name}`);
    const subject = [
      source.startsWith("asset:") ? "" : prof?.look?.trim(),
      prof?.never_change?.length ? `Never change: ${prof.never_change.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const res = await this.shot_explorer({
      project: a.project,
      source,
      pack: a.angles?.length ? undefined : "turnaround",
      angles: a.angles?.length ? a.angles : undefined,
      pose: "lock",
      aspect_ratio: a.aspect_ratio,
      engine: a.engine,
      download_quality: a.download_quality,
      subject: subject || undefined,
    });
    return { character: a.name, ...res };
  }

  async character_audit(a: Args<"character_audit">) {
    const feature = a.project ? loadFeature(projectDir(a.project)) ?? undefined : undefined;
    if (a.project && !feature) {
      throw new Error(`No feature plan found in "${a.project}".`);
    }
    return auditCharacterConsistency({ profiles: listCharacterProfiles(), feature });
  }

  async auto_film(a: Args<"auto_film">) {
    return this.autopilot.start(a, this);
  }

  async auto_status(a: Args<"auto_status">) {
    if (a.action === "stop") return { stopped: await this.autopilot.stop(this, a.run_id) };
    return this.autopilot.status(a.run_id);
  }
}

// Narration never touches Chrome, so it runs in whichever process gets the call. A client then never depends on the
// owner's code: Claude Desktop's own flow-mcp process can be a release behind until the user restarts the app.
export async function voicesHere() {
  const place = { computer: COMPUTER, bin: BIN, platform: process.platform };
  return { flow: VOICES, kokoro: KOKORO_VOICES, kokoro_ready: kokoroReady(), kokoro_mb: KOKORO_MB, gemini: GEMINI_VOICES, gemini_ready: Boolean(geminiKey()), place };
}

export async function narrateHere({ project, text, voice, engine, speed, style, character }: Args<"narrate">) {
  const output_dir = projectDir(project);
  mkdirSync(output_dir, { recursive: true });
  const taken = readdirSync(output_dir).map((f) => Number(f.match(/^narration-(\d+)/)?.[1] ?? 0));
  const target = join(output_dir, `narration-${String(Math.max(0, ...taken) + 1).padStart(2, "0")}.m4a`);
  const line = text.trim();
  const prof = character ? getCharacterProfile(character) : undefined;
  if (engine === "kokoro") {
    const v = voice ?? prof?.kokoro_voice ?? KOKORO_DEFAULT_VOICE;
    const spd = speed ?? prof?.voice_speed;
    return { output_dir, credits: 0, engine, voice: v, ...(character ? { character } : {}), ...(await speakWithKokoro(line, v, target, spd)) };
  }
  const v = voice ?? prof?.voice ?? "Charon";
  const st = style ?? prof?.voice_style;
  try {
    return { output_dir, credits: 0, engine, voice: v, ...(character ? { character } : {}), ...(await speakWithGemini(line, v, target, st)) };
  } catch (err) {
    // The free AI Studio tier has a daily limit. Running out of it should not stop the film: Kokoro records the line
    // now, and the note says how to get the Google voice back once the limit resets.
    if (!/\b429\b|quota|RESOURCE_EXHAUSTED|rate limit/i.test(String((err as Error).message))) throw err;
    const spoken = await speakWithKokoro(line, KOKORO_DEFAULT_VOICE, target);
    return {
      output_dir, credits: 0, engine: "kokoro", voice: KOKORO_DEFAULT_VOICE, fell_back_from: "gemini", ...spoken,
      note: `Google AI Studio's daily limit is used up, so this take was recorded with Kokoro (${KOKORO_DEFAULT_VOICE}) instead. Record it again with ${v} once the limit resets.`,
    };
  }
}

// Captions never touch Flow or its queue: whisper.cpp hears the words, a headless Chrome of its own draws them. So,
// like narration, they run in whichever process gets the call and never wait for the owner to be restarted.
export async function transcribeHere({ video, language, words }: Args<"transcribe">) {
  const t = await transcribe(video, language);
  return {
    text: t.text,
    word_count: t.words.length,
    language: t.language,
    model: t.model,
    ...(words ? { words: t.words.map((w) => ({ text: w.text, start: Number(w.start.toFixed(2)), end: Number(w.end.toFixed(2)) })) } : {}),
  };
}

export async function presenterHere({ project, ...a }: Args<"presenter">) {
  return presenter({ ...a, dir: projectDir(project) });
}

export async function captionsHere({ project, ...a }: Args<"captions">) {
  // Save next to the video when it is already one of the user's films, otherwise in a Captions folder.
  const rel = relative(OUTPUT_ROOT, dirname(a.video));
  const inFilms = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  const dir = project ? projectDir(project) : inFilms ? dirname(a.video) : projectDir("Captions");
  mkdirSync(dir, { recursive: true });
  return burnCaptions(a.video, a, captionedName(dir, a.video));
}
