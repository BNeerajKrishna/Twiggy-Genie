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

/** Tested on 27 Dec 2026: all three call tools correctly; the 3.5+ "flash" models were overloaded. */
export const DEFAULT_MODELS = ["gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];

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
 */
const COOL_DOWN_MS = 2 * 60_000;
const recentFailures = new Map<string, number>();

function inTryOrder(ids: string[]): string[] {
  const now = Date.now();
  const healthy = ids.filter((id) => now - (recentFailures.get(id) ?? 0) > COOL_DOWN_MS);
  const cooling = ids.filter((id) => !healthy.includes(id));
  return [...healthy, ...cooling];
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
    async doStream(options: StreamOptions): Promise<StreamResult> {
      const order = inTryOrder(ids);
      let lastError: unknown;
      for (let i = 0; i < order.length; i++) {
        const id = order[i];
        const isLast = i === order.length - 1;
        try {
          const result = await startStream(byId.get(id)!, options, isLast ? LAST_MODEL_FIRST_OUTPUT_MS : FIRST_OUTPUT_MS);
          recentFailures.delete(id);
          used.push(id);
          return result;
        } catch (err) {
          if (options.abortSignal?.aborted) throw err; // the user pressed Stop
          lastError = err;
          recentFailures.set(id, Date.now());
          console.warn(`[genie] model ${id} failed (${describe(err)})${isLast ? "" : `; trying ${order[i + 1]}`}`);
        }
      }
      throw lastError;
    },
    async doGenerate(options: GenerateOptions) {
      const order = inTryOrder(ids);
      let lastError: unknown;
      for (const id of order) {
        try {
          const result = await byId.get(id)!.doGenerate(options);
          recentFailures.delete(id);
          used.push(id);
          return result;
        } catch (err) {
          if (options.abortSignal?.aborted) throw err;
          lastError = err;
          recentFailures.set(id, Date.now());
          console.warn(`[genie] model ${id} failed (${describe(err)})`);
        }
      }
      throw lastError;
    },
  };

  return { model: model as unknown as GoogleModel, primaryId: ids[0], used };
}
