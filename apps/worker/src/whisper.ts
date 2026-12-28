import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { Segment } from "@clipforge/shared";
import type { Transcriber } from "./transcribe.js";

const run = promisify(execFile);

export type WhisperConfig = { bin: string; model: string; language: string; threads?: number };

/** whisper.cpp's `-oj` output: times in milliseconds. */
type WhisperJson = { result?: { language?: string }; transcription?: { offsets: { from: number; to: number }; text: string }[] };

export function parseWhisperJson(raw: string): { language: string | null; segments: Segment[] } {
  const j = JSON.parse(raw) as WhisperJson;
  const segments = (j.transcription ?? [])
    .map((t) => ({ start: t.offsets.from / 1000, end: t.offsets.to / 1000, text: t.text.trim() }))
    .filter((s) => s.text && s.end > s.start); // silence and music come back as empty or zero-length lines
  return { language: j.result?.language ?? null, segments };
}

/**
 * Real speech recognition with a local whisper.cpp binary: no API key, audio never leaves the machine.
 * `language` is a code like "hi" or "en", or "auto" to detect.
 * shortcut: runs one process per job with no GPU tuning; use whisper-server or a queue of one when load grows.
 */
export function whisperCpp(cfg: WhisperConfig): Transcriber {
  return {
    name: "whisper.cpp",
    isMock: false,
    async transcribe(wav) {
      const out = `${wav}.out`;
      const args = ["-m", cfg.model, "-f", wav, "-l", cfg.language, "-oj", "-of", out, "-np"];
      if (cfg.threads) args.push("-t", String(cfg.threads));
      try {
        await run(cfg.bin, args, { timeout: 4 * 60 * 60_000, maxBuffer: 10 * 1024 * 1024 });
      } catch (e) {
        // Keep the real cause in worker logs; the job's stored error stays generic.
        throw new Error(`whisper.cpp failed: ${(e as Error).message.slice(0, 300)}`);
      }
      return parseWhisperJson(await readFile(`${out}.json`, "utf8"));
    },
  };
}
