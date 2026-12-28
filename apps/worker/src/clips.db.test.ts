import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "@clipforge/shared";
import { createTestDb } from "../../../supabase/tests/db-setup";
import { mockClipScorer, processClipsJob, type ClipScorer } from "./clips";
import type { Deps } from "./process";

let t: Awaited<ReturnType<typeof createTestDb>>;
let ws: string;
const store = { download: async () => 0 };
const deps = (over: Partial<Deps> = {}): Deps => ({ db: t.db, store, limits: { ...DEFAULT_LIMITS }, scorer: mockClipScorer, ...over });

// 100 s of 5 s segments.
const segments = Array.from({ length: 20 }, (_, i) => ({ start: i * 5, end: i * 5 + 5, text: "x" }));

async function seed(duration = 100) {
  const a = (await t.db.query("insert into assets (workspace_id, original_filename, content_type, size_bytes, storage_key, status, probe) values ($1,'f.mp4','video/mp4',1,$2,'ready',$3) returning id", [ws, `k${Math.random()}`, JSON.stringify({ durationSeconds: duration, audioCodec: "aac" })])).rows[0].id;
  await t.db.query("insert into transcripts (workspace_id, asset_id, provider, is_mock, segments) values ($1,$2,'mock',true,$3)", [ws, a, JSON.stringify(segments)]);
  const job = (await t.db.query("insert into render_jobs (workspace_id, asset_id, kind) values ($1,$2,'clips') returning id", [ws, a])).rows[0].id;
  return { asset: a as string, job: job as string };
}
const candidates = async (asset: string) => (await t.db.query("select * from clip_candidates where asset_id = $1 order by score desc", [asset])).rows;

beforeAll(async () => {
  t = await createTestDb("clips");
  ws = (await t.db.query("insert into workspaces (name, slug, kind) values ('W','w-1','creator') returning id")).rows[0].id;
});
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query("delete from clip_candidates");
  await t.db.query("delete from render_jobs");
  await t.db.query("delete from transcripts");
  await t.db.query("delete from assets");
});

describe("processClipsJob", () => {
  it("stores labelled mock candidates, best first, each within 30 s of the video", async () => {
    const { asset, job } = await seed();
    expect(await processClipsJob(deps(), job)).toBe("done");
    const rows = await candidates(asset);
    expect(rows.length).toBe(4); // 100 s in ~30 s windows
    expect(rows.every((r) => r.is_mock && r.title.includes("MOCK") && Number(r.end_seconds) - Number(r.start_seconds) <= 30)).toBe(true);
    expect(Number(rows[0].score)).toBeGreaterThan(Number(rows[3].score));
    expect((await t.db.query("select status from render_jobs where id = $1", [job])).rows[0].status).toBe("succeeded");
  });

  it("replaces the old set when run again", async () => {
    const { asset, job } = await seed();
    await processClipsJob(deps(), job);
    const j2 = (await t.db.query("insert into render_jobs (workspace_id, asset_id, kind) values ($1,$2,'clips') returning id", [ws, asset])).rows[0].id;
    await processClipsJob(deps(), j2);
    expect(await candidates(asset)).toHaveLength(4);
  });

  it("throws without a scorer, and stores nothing when the scorer returns bad output", async () => {
    const { asset, job } = await seed();
    await expect(processClipsJob(deps({ scorer: undefined }), job)).rejects.toThrow(/no clip scoring provider/);
    const bad: ClipScorer = { name: "bad", isMock: false, score: async () => [{ start: 0, end: 500, score: 1, title: "t", reason: "r" }] };
    await expect(processClipsJob(deps({ scorer: bad }), job)).rejects.toThrow();
    expect(await candidates(asset)).toHaveLength(0);
  });

  it("is a no-op for finished or unknown jobs", async () => {
    const { job } = await seed();
    await processClipsJob(deps(), job);
    expect(await processClipsJob(deps(), job)).toBe("skipped");
    expect(await processClipsJob(deps(), "00000000-0000-0000-0000-000000000000")).toBe("skipped");
  });
});
