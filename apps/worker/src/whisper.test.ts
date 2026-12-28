import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseWhisperJson, whisperCpp } from "./whisper";

const sample = JSON.stringify({
  result: { language: "hi" },
  transcription: [
    { offsets: { from: 0, to: 2500 }, text: " नमस्ते दोस्तों" },
    { offsets: { from: 2500, to: 2500 }, text: " zero length" },
    { offsets: { from: 2500, to: 4000 }, text: "   " },
    { offsets: { from: 4000, to: 6100 }, text: " second line " },
  ],
});

describe("parseWhisperJson", () => {
  it("converts ms to seconds, trims, and drops empty or zero-length lines", () => {
    expect(parseWhisperJson(sample)).toEqual({
      language: "hi",
      segments: [{ start: 0, end: 2.5, text: "नमस्ते दोस्तों" }, { start: 4, end: 6.1, text: "second line" }],
    });
  });
  it("rejects output that is not JSON", () => {
    expect(() => parseWhisperJson("oops")).toThrow();
  });
});

// A stand-in executable that behaves like whisper-cli's flags. It proves our command line and file
// handling, NOT recognition quality: the real binary and model are not available in CI.
describe("whisperCpp (fake binary)", () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-whisper-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fake = (body: string) => {
    const p = join(dir, `fake-${Math.random().toString(36).slice(2)}.sh`);
    writeFileSync(p, `#!/bin/sh\n${body}\n`);
    chmodSync(p, 0o755);
    return p;
  };

  it("passes model, language and output prefix, and reads the JSON it writes", async () => {
    const bin = fake(`while [ $# -gt 0 ]; do case "$1" in -of) OUT="$2";; -l) L="$2";; -m) M="$2";; esac; shift; done\n[ "$L" = hi ] && [ "$M" = /m/x.bin ] || exit 3\ncat > "$OUT.json" <<'J'\n${sample}\nJ`);
    const r = await whisperCpp({ bin, model: "/m/x.bin", language: "hi" }).transcribe(join(dir, "a.wav"), 10);
    expect(r.segments).toHaveLength(2);
  });

  it("fails with a useful message when the binary exits non-zero", async () => {
    const bin = fake("echo bad model >&2; exit 1");
    await expect(whisperCpp({ bin, model: "x", language: "auto" }).transcribe(join(dir, "a.wav"), 10)).rejects.toThrow(/whisper.cpp failed/);
  });
});
