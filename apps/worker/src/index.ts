import { Queue } from "bullmq";
import pg from "pg";
import { limitsFromEnv, MEDIA_QUEUE, parseStorageEnv } from "@clipforge/shared";
import { reconcile, redisConnection, startWorker } from "./queue.js";
import { s3Store } from "./store.js";
import { mockClipScorer } from "./clips.js";
import { mockTranscriber } from "./transcribe.js";
import { whisperCpp } from "./whisper.js";

const env = parseStorageEnv(process.env);
if (!process.env.DATABASE_URL) throw new Error("Invalid or missing environment variables: DATABASE_URL");

const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

// Must connect as a role that bypasses RLS (the worker writes results); never expose this URL to the browser.
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
const queue = new Queue(MEDIA_QUEUE, { connection: redisConnection(env.REDIS_URL) });
// TRANSCRIBE_PROVIDER: "whisper-cpp" (real, local) or "mock" (development placeholder text). Unset: transcription jobs fail.
// CLIP_SCORER: "mock" only for now (no real scorer exists). Unset: clip jobs fail.
const provider = process.env.TRANSCRIBE_PROVIDER || undefined;
const scorerName = process.env.CLIP_SCORER || undefined;
if (provider && provider !== "mock" && provider !== "whisper-cpp") throw new Error("Invalid environment variable: TRANSCRIBE_PROVIDER (supported: whisper-cpp, mock)");
if (scorerName && scorerName !== "mock") throw new Error("Invalid environment variable: CLIP_SCORER (supported: mock)");
if ((provider === "mock" || scorerName === "mock") && process.env.NODE_ENV === "production") throw new Error("mock providers are not allowed in production");
if (provider === "whisper-cpp" && !process.env.WHISPER_MODEL_PATH) throw new Error("Invalid or missing environment variables: WHISPER_MODEL_PATH");
const transcriber = provider === "mock" ? mockTranscriber
  : provider === "whisper-cpp"
    ? whisperCpp({ bin: process.env.WHISPER_CPP_BIN || "whisper-cli", model: process.env.WHISPER_MODEL_PATH!, language: process.env.WHISPER_LANGUAGE || "auto" })
    : undefined;
const worker = startWorker({ db, store: s3Store(env), limits: limitsFromEnv(env), transcriber, scorer: scorerName === "mock" ? mockClipScorer : undefined, log }, env.REDIS_URL);

const tick = () => reconcile(db, queue).then((n) => n && log("re-enqueued stranded jobs", { count: n })).catch((e) => log("reconcile failed", { error: String(e) }));
void tick();
const timer = setInterval(tick, 60_000);

const stop = async () => {
  clearInterval(timer);
  await worker.close();
  await queue.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
log("worker started");
