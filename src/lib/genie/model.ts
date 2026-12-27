/**
 * Plain English: which AI model Genie uses, with automatic backups.
 *
 * Google's newest models are sometimes overloaded ("high demand"), hit a free
 * quota, or accept a request and then send nothing. So Genie keeps a short
 * list of models. It tries the first one; if that model fails, or produces no
 * output within a few seconds, Genie quietly switches to the next model. The
 * user just sees a reply.
 *
 * GENIE_MODEL (optional, comma-separated) puts your preferred models first.
 */
import { createGoogleGenerativeAI } from "@ai-sdk/google";

type GoogleModel = ReturnType<ReturnType<typeof createGoogleGenerativeAI>>;
type StreamOptions = Parameters<GoogleModel["doStream"]>[0];
type StreamResult = Awaited<ReturnType<GoogleModel["doStream"]>>;
type GenerateOptions = Parameters<GoogleModel["doGenerate"]>[0];
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

/**
 * Tested on 27 Dec 2026: all three call our tools correctly. The two "lite" models
 * lead because gemini-3-flash-preview allows only 20 requests a DAY on Google's
 * free tier (one order takes about 4). With billing on, set GENIE_MODEL to lead with it.
 */
export const DEFAULT_MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview"];

/** How long a model may stay silent before we try the next one. The last model gets longer. */
const FIRST_OUTPUT_MS = 15_000;
const LAST_MODEL_FIRST_OUTPUT_MS = 25_000;

export function genieModelIds(): string[] {
  const preferred = (process.env.GENIE_MODEL ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...preferred, ...DEFAULT_MODELS])];
}

function describe(err: unknown): string {
  const e = err as { statusCode?: number; message?: string };
  return `${e?.statusCode ? `HTTP ${e.statusCode} ` : ""}${String(e?.message ?? err).slice(0, 160)}`;
}

/**
 * Starts a streamed answer and waits until real output arrives (not just the
 * "stream started" marker). If nothing arrives in time, or an error arrives
 * first, it throws, so the caller can try the next model.
 */
async function startStream(model: GoogleModel, options: StreamOptions, waitMs: number): Promise<StreamResult> {
  const ctrl = new AbortController();
  const signal = options.abortSignal ? AbortSignal.any([options.abortSignal, ctrl.signal]) : ctrl.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new Error(`no output within ${waitMs / 1000}s`));
    }, waitMs);
  });
  try {
    const result = await Promise.race([model.doStream({ ...options, abortSignal: signal }), timeout]);
    const reader = result.stream.getReader();
    const buffered: StreamPart[] = [];
    for (;;) {
      const next = await Promise.race([reader.read(), timeout]);
      if (next.done) break;
      const part = next.value as StreamPart & { type: string; error?: unknown };
      if (part.type === "error") {
        reader.cancel().catch(() => {});
        throw part.error ?? new Error("model stream error");
      }
      buffered.push(next.value);
      if (part.type !== "stream-start") break; // real output has begun
    }
    clearTimeout(timer);
    // Hand back a stream that replays what we already read, then continues.
    const stream = new ReadableStream<StreamPart>({
      start(c) {
        for (const p of buffered) c.enqueue(p);
      },
      async pull(c) {
        try {
          const { done, value } = await reader.read();
          if (done) c.close();
          else c.enqueue(value);
        } catch (err) {
          c.error(err);
        }
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return { ...result, stream };
  } catch (err) {
    clearTimeout(timer);
    ctrl.abort();
    throw err;
  }
}

/**
 * Models that failed recently are tried last for a while, so one outage
 * doesn't cost a 15-second wait on every step of every conversation.
 * When Google says how long to wait (a quota error does), we use that time.
 */
const COOL_DOWN_MS = 2 * 60_000;
/** If every model is briefly rate-limited, wait up to this long and try once more. */
const MAX_WAIT_FOR_QUOTA_MS = 12_000;
const coolingUntil = new Map<string, number>();

/** Reads Google's "retry in 23s" from a quota error. Returns null if it gave none. */
export function retryDelayMs(err: unknown): number | null {
  const body = (err as { responseBody?: unknown })?.responseBody;
  if (typeof body !== "string") return null;
  const m = body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

function markFailed(id: string, err: unknown) {
  coolingUntil.set(id, Date.now() + (retryDelayMs(err) ?? COOL_DOWN_MS));
}

/** Healthy models first (in our preferred order), then the ones that recover soonest. */
function inTryOrder(ids: string[]): string[] {
  const now = Date.now();
  const until = (id: string) => coolingUntil.get(id) ?? 0;
  const healthy = ids.filter((id) => until(id) <= now);
  const cooling = ids.filter((id) => until(id) > now).sort((x, y) => until(x) - until(y));
  return [...healthy, ...cooling];
}

/** Runs `attempt` on each model in turn; if all are briefly rate-limited, waits and tries once more. */
async function firstThatWorks<T>(ids: string[], signal: AbortSignal | undefined, attempt: (id: string, isLast: boolean) => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let round = 1; round <= 2; round++) {
    const order = inTryOrder(ids);
    let shortestWait = Infinity;
    for (let i = 0; i < order.length; i++) {
      const id = order[i];
      try {
        const result = await attempt(id, i === order.length - 1);
        coolingUntil.delete(id);
        return result;
      } catch (err) {
        if (signal?.aborted) throw err; // the user pressed Stop
        lastError = err;
        markFailed(id, err);
        shortestWait = Math.min(shortestWait, retryDelayMs(err) ?? Infinity);
        console.warn(`[genie] model ${id} failed (${describe(err)})`);
      }
    }
    if (round === 2 || shortestWait > MAX_WAIT_FOR_QUOTA_MS) break;
    await new Promise((r) => setTimeout(r, shortestWait + 250));
  }
  throw lastError;
}

/** A model that tries each Gemini model in turn. `used` records which one answered each step. */
export function createGenieModel(apiKey: string | undefined) {
  const google = createGoogleGenerativeAI({ apiKey });
  const ids = genieModelIds();
  const byId = new Map(ids.map((id) => [id, google(id)]));
  const used: string[] = [];
  const primary = byId.get(ids[0])!;

  const model = {
    specificationVersion: primary.specificationVersion,
    provider: primary.provider,
    modelId: primary.modelId,
    get supportedUrls() {
      return primary.supportedUrls;
    },
    doStream(options: StreamOptions): Promise<StreamResult> {
      return firstThatWorks(ids, options.abortSignal, async (id, isLast) => {
        const result = await startStream(byId.get(id)!, options, isLast ? LAST_MODEL_FIRST_OUTPUT_MS : FIRST_OUTPUT_MS);
        used.push(id);
        return result;
      });
    },
    doGenerate(options: GenerateOptions) {
      return firstThatWorks(ids, options.abortSignal, async (id) => {
        const result = await byId.get(id)!.doGenerate(options);
        used.push(id);
        return result;
      });
    },
  };

  return { model: model as unknown as GoogleModel, primaryId: ids[0], used };
}
