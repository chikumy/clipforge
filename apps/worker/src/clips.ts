import type { Candidate, Segment } from "@clipforge/shared";
import { validateCandidates } from "@clipforge/shared";
import type { Deps } from "./process.js";

/** Picks clip-worthy ranges from a transcript. A real provider (an LLM) is a new implementation of this. */
export interface ClipScorer {
  readonly name: string;
  readonly isMock: boolean;
  score(segments: Segment[], durationSeconds: number): Promise<Candidate[]>;
}

/**
 * DEVELOPMENT ONLY. Cuts the transcript into consecutive ~30 s windows with a made-up descending score.
 * It reads no meaning from the text, so scores say nothing about quality; everything is labelled.
 */
export const mockClipScorer: ClipScorer = {
  name: "mock",
  isMock: true,
  async score(segments) {
    const out: Candidate[] = [];
    let first = 0;
    for (let i = 0; i < segments.length && out.length < 5; ) {
      const start = segments[i]!.start;
      let j = i;
      while (j + 1 < segments.length && segments[j + 1]!.end - start <= 30) j++;
      const end = segments[j]!.end;
      if (end > start) {
        out.push({ start, end, score: Math.max(0.1, 0.9 - 0.1 * first), title: `[MOCK] Window ${first + 1}`, reason: "Placeholder range, not chosen for content. No scoring model is configured." });
        first++;
      }
      i = j + 1;
    }
    return out;
  },
};

export type ClipsOutcome = "done" | "skipped";

export async function processClipsJob(deps: Deps, jobId: string): Promise<ClipsOutcome> {
  const { db } = deps;
  const claimed = await db.query<{ workspace_id: string; asset_id: string }>(
    `update render_jobs set status = 'running', started_at = coalesce(started_at, now()), attempts = attempts + 1
     where id = $1 and kind = 'clips' and status in ('queued', 'running') returning workspace_id, asset_id`,
    [jobId],
  );
  const job = claimed.rows[0];
  if (!job) return "skipped";
  if (!deps.scorer) throw new Error("no clip scoring provider configured");

  // Ownership re-check: the transcript must belong to the job's workspace and asset.
  const found = await db.query<{ id: string; segments: Segment[]; duration: string | null }>(
    `select t.id, t.segments, a.probe ->> 'durationSeconds' as duration
     from transcripts t join assets a on a.id = t.asset_id
     where t.asset_id = $1 and t.workspace_id = $2 and a.workspace_id = $2`,
    [job.asset_id, job.workspace_id],
  );
  const tr = found.rows[0];
  const duration = Number(tr?.duration);
  if (!tr || !Number.isFinite(duration)) throw new Error("transcript not found for job workspace");

  const candidates = validateCandidates(await deps.scorer.score(tr.segments, duration), duration);

  const client = await (db as import("pg").Pool).connect();
  try {
    await client.query("begin");
    await client.query("delete from clip_candidates where asset_id = $1", [job.asset_id]); // a re-run replaces the old set
    for (const c of candidates) {
      await client.query(
        `insert into clip_candidates (workspace_id, asset_id, transcript_id, start_seconds, end_seconds, score, title, reason, provider, is_mock)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [job.workspace_id, job.asset_id, tr.id, c.start, c.end, c.score, c.title, c.reason, deps.scorer.name, deps.scorer.isMock],
      );
    }
    await client.query("update render_jobs set status = 'succeeded', progress = 100, error = null, finished_at = now() where id = $1", [jobId]);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
  return "done";
}
