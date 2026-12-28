# Milestone 2c: clip suggestions from a transcript (mock scorer)

Built on top of PR #3 (2b). Merge PR #3 first.

## What works
- On a transcribed video, an owner, admin or editor clicks **Suggest clips**. `request_clip_suggestions` requires a transcript, checks the role, and returns the same job while one is active (audited).
- The worker (`apps/worker/src/clips.ts`) claims the `clips` job, re-checks that the transcript belongs to the job's workspace and asset, calls a `ClipScorer`, validates the output (`validateCandidates`: at most 20, each 0-180 s, inside the video, score 0-1), and replaces the video's candidates in one transaction. The Videos page lists them best first. Running again replaces the set.
- Table `clip_candidates` is readable by members only; clients cannot write it. The reconcile loop covers `clips` jobs.

## The scorer is a mock
`TRANSCRIBE_PROVIDER=mock` also selects `mockClipScorer`: consecutive ~30 s windows with a made-up descending score. It reads no meaning from the text, so scores say nothing about quality. Titles say `[MOCK]`, rows have `is_mock = true`, and the UI shows a warning. Refused in production; with the variable unset, clip jobs fail after retries instead of inventing suggestions.

## Configuration still needed
- A real scorer (an LLM behind the `ClipScorer` interface) and its worker-only API key. This is a separate decision from the transcription provider.
- The 2b items: transcription provider, staging Supabase URL and anon key.

## Tests run
Typecheck, unit (38), db/worker (71: RLS, worker, reconcile, real Postgres, ffmpeg and Redis), and the CI browser journey extended with a "Suggest clips" step (result in the PR).

## Known limitations
- One switch (`TRANSCRIBE_PROVIDER`) selects both mocks; split it when real providers exist.
- No editing, approving, or rejecting candidates; no rendering of clips (next milestone).
- Candidates ignore speaker, topic and audio energy; a real scorer will need long transcripts split to fit model limits.

## Next smallest milestone
2d: render one chosen candidate to a vertical 9:16 MP4 with ffmpeg (no captions yet), stored privately with a signed download link.
