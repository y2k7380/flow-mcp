import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { HOME_DIR } from "./chrome.js";
import { splitNarrationText } from "./kokoro.js";

const run = promisify(execFile);
const FFMPEG = process.env.FLOW_MCP_FFMPEG ?? "ffmpeg";
const KEY_FILE = join(HOME_DIR, "gemini-key");
const MODEL = process.env.FLOW_MCP_GEMINI_TTS ?? "gemini-2.5-flash-preview-tts";

// Gemini's prebuilt voices. Flow draws on the same set, so a narration made here matches one made in Flow.
export const GEMINI_VOICES = [
  { name: "Zephyr", description: "bright" }, { name: "Puck", description: "upbeat" },
  { name: "Charon", description: "informative" }, { name: "Kore", description: "firm" },
  { name: "Fenrir", description: "excitable" }, { name: "Leda", description: "youthful" },
  { name: "Orus", description: "firm" }, { name: "Aoede", description: "breezy" },
  { name: "Callirrhoe", description: "easy-going" }, { name: "Autonoe", description: "bright" },
  { name: "Enceladus", description: "breathy" }, { name: "Iapetus", description: "clear" },
  { name: "Umbriel", description: "easy-going" }, { name: "Algieba", description: "smooth" },
  { name: "Despina", description: "smooth" }, { name: "Erinome", description: "clear" },
  { name: "Algenib", description: "gravelly" }, { name: "Rasalgethi", description: "informative" },
  { name: "Laomedeia", description: "upbeat" }, { name: "Achernar", description: "soft" },
  { name: "Alnilam", description: "firm" }, { name: "Schedar", description: "even" },
  { name: "Gacrux", description: "mature" }, { name: "Pulcherrima", description: "forward" },
  { name: "Achird", description: "friendly" }, { name: "Zubenelgenubi", description: "casual" },
  { name: "Vindemiatrix", description: "gentle" }, { name: "Sadachbia", description: "lively" },
  { name: "Sadaltager", description: "knowledgeable" }, { name: "Sulafat", description: "warm" },
];

// A key is one unbroken run of characters - older AI Studio keys start "AIza", newer ones "AQ" (2026-10). Anything
// shorter or still holding template text is not a key.
export const geminiKey = (): string | undefined => {
  const key = (process.env.GEMINI_API_KEY ?? (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, "utf8") : "")).trim();
  if (!key || key.length < 20 || /^(YOUR|PASTE|<|\$)/i.test(key) || /_KEY|KEY_HERE|EXAMPLE/i.test(key)) return undefined;
  return key;
};

interface TtsPart {
  inlineData?: { mimeType?: string; data?: string };
}

// Speaks a line with Gemini's TTS. Free tier, no Flow credits, no length cap, and the same voices Flow uses.
export async function speakWithGemini(text: string, voice: string, target: string, style?: string): Promise<{ output: string; duration: number; chunks?: number }> {
  const key = geminiKey();
  if (!key) {
    const placeholder = existsSync(KEY_FILE) && readFileSync(KEY_FILE, "utf8").trim().length > 0;
    throw new Error(
      (placeholder
        ? `The key file still holds placeholder text, not a key.\n\n`
        : `No Gemini key yet.\n\n`) +
        `1. Open aistudio.google.com/apikey and click "Create API key".\n` +
        `2. Copy the whole key (older keys start with AIza, newer ones with AQ).\n` +
        `3. Save it to ${KEY_FILE} (chmod 600) or set the GEMINI_API_KEY environment variable — never paste it into a chat.`,
    );
  }
  const chunks = splitNarrationText(text, 1500);
  if (!chunks.length) throw new Error("Narration text is empty.");

  const fetchPcm = async (chunkText: string): Promise<{ pcm: Buffer; rate: number }> => {
    const prompt = style ? `Say ${style}: ${chunkText}` : chunkText;
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      }),
    });
    const body = (await res.json()) as { error?: { message?: string }; candidates?: { content?: { parts?: TtsPart[] } }[] };
    if (!res.ok) throw new Error(`Gemini TTS refused this take (${res.status}): ${body.error?.message ?? "no detail"}`);
    const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) throw new Error("Gemini returned no audio for this line.");
    const rate = Number(part.inlineData.mimeType?.match(/rate=(\d+)/)?.[1] ?? 24000);
    return { pcm: Buffer.from(part.inlineData.data, "base64"), rate };
  };

  const stem = target.replace(/\.\w+$/, "");
  const tempFiles: string[] = [];
  try {
    if (chunks.length === 1) {
      const { pcm, rate } = await fetchPcm(chunks[0]);
      const raw = `${stem}.pcm`;
      tempFiles.push(raw);
      writeFileSync(raw, pcm);
      await run(FFMPEG, [
        "-y", "-f", "s16le", "-ar", String(rate), "-ac", "1", "-i", raw,
        "-af", "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-ac", "2", target,
      ]);
    } else {
      const wavs: string[] = [];
      for (let i = 0; i < chunks.length; i++) {
        const { pcm, rate } = await fetchPcm(chunks[i]);
        const raw = `${stem}.chunk-${String(i).padStart(3, "0")}.pcm`;
        const wav = `${stem}.chunk-${String(i).padStart(3, "0")}.wav`;
        tempFiles.push(raw, wav);
        writeFileSync(raw, pcm);
        await run(FFMPEG, ["-y", "-v", "error", "-f", "s16le", "-ar", String(rate), "-ac", "1", "-i", raw, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", wav]);
        wavs.push(wav);
      }
      const concatFile = `${stem}.chunks.ffconcat`;
      tempFiles.push(concatFile);
      writeFileSync(concatFile, ["ffconcat version 1.0", ...wavs.map((w) => `file '${basename(w)}'`)].join("\n") + "\n", "utf8");
      await run(FFMPEG, [
        "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", concatFile,
        "-af", "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-ac", "2", target,
      ], { maxBuffer: 32 * 1024 * 1024 });
    }
  } finally {
    for (const f of tempFiles) rmSync(f, { force: true });
  }
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", target]);
  return { output: target, duration: Number(stdout.trim()), ...(chunks.length > 1 ? { chunks: chunks.length } : {}) };
}
