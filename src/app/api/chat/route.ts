/**
 * Plain English: Genie's brain, POST /api/chat.
 * 1. Works out who the user is (login cookie, or a bearer token for the eval script).
 * 2. Connects to OUR OWN MCP server (/mcp) as that user, exactly like Claude
 *    Desktop would, so Genie uses the very same tools and rules.
 * 3. Wraps place_order with the code-level "are you sure?" lock (guard.ts).
 * 4. Sends the conversation to the AI model (Gemini) and streams the reply,
 *    including every tool call, back to the browser as it happens.
 */
import { createMCPClient } from "@ai-sdk/mcp";
import { convertToModelMessages, stepCountIs, streamText, tool, type UIMessage } from "ai";
import { z } from "zod";
import { mintInternalMcpToken } from "@/lib/auth";
import { getUsuals } from "@/lib/commerce";
import { AppError } from "@/lib/errors";
import { dietChangeGuard, placeOrderGuard, vagueRequestGuard, type ChatMessage } from "@/lib/genie/guard";
import { createGenieModel } from "@/lib/genie/model";
import { buildSystemPrompt } from "@/lib/genie/prompt";
import { errorResponse, parseBody, requireUser } from "@/lib/http";
import { DIET_LABELS } from "@/lib/rules";
import { updateProfile } from "@/lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_HISTORY = 30; // messages sent to the model (keeps cost and latency bounded)

const bodySchema = z.object({
  messages: z
    .array(z.object({ id: z.string().optional(), role: z.enum(["user", "assistant", "system"]), parts: z.array(z.any()) }).passthrough())
    .min(1)
    .max(200),
});

/** Keep the most recent messages, starting at a user message so the model sees a clean conversation. */
function trimHistory<T extends { role: string }>(messages: T[]): T[] {
  if (messages.length <= MAX_HISTORY) return messages;
  let start = messages.length - MAX_HISTORY;
  while (start < messages.length - 1 && messages[start].role !== "user") start++;
  return messages.slice(start);
}

export async function POST(req: Request) {
  let mcp: Awaited<ReturnType<typeof createMCPClient>> | null = null;
  try {
    const user = await requireUser(req);
    const { messages: raw } = await parseBody(req, bodySchema);
    // Only user and assistant messages are accepted from the browser; the system prompt is ours.
    const messages = raw.filter((m) => m.role !== "system") as unknown as UIMessage[];
    if (!messages.length || messages[messages.length - 1].role !== "user") {
      throw new AppError("VALIDATION_ERROR", "The last message must be from the user.");
    }
    if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
      throw new AppError("INTERNAL_ERROR", "Genie is not configured: GOOGLE_GENERATIVE_AI_API_KEY is missing.");
    }

    const usuals = await getUsuals(user).catch(() => []);
    const mcpUrl = new URL("/mcp", req.url).toString();
    mcp = await createMCPClient({
      transport: { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${await mintInternalMcpToken(user.id)}` } },
      clientName: "genie-web",
      protocolVersionDiscovery: false,
    });
    const mcpTools = await mcp.tools();

    // Two extra tools that exist only in Genie's own chat (not on /mcp): ask about a
    // diet change, then save it after the user's yes. The lock is dietChangeGuard.
    const dietInput = z.object({ diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]) });
    const ok = (data: Record<string, unknown>) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
    const tools = {
      ...mcpTools,
      ask_diet_change: tool({
        description: "Propose switching the user's saved diet, when they ask for food their diet doesn't allow. Changes nothing. Ask the user afterwards and stop.",
        inputSchema: dietInput,
        execute: async ({ diet }) => ok({ current_diet: user.diet, proposed_diet: diet, note: `Ask: switch your saved diet to ${DIET_LABELS[diet]}? Then wait for yes.` }),
      }),
      change_diet: tool({
        description: "Save the diet the user just agreed to. Works only right after ask_diet_change and the user's yes.",
        inputSchema: dietInput,
        execute: async ({ diet }) => {
          const blocked = dietChangeGuard(messages as unknown as ChatMessage[], diet);
          if (blocked) return { isError: true, content: [{ type: "text", text: blocked }] };
          const updated = await updateProfile(user.id, { diet, allergens: undefined }); // undefined = keep the saved allergies
          return ok({ diet: updated.diet, allergens: updated.allergens, note: "Saved. This diet replaces the one in your instructions. Allergies still apply. Continue with the food the user asked for." });
        },
      }),
    };

    // Code-level lock on ordering (see guard.ts).
    const place = mcpTools.place_order;
    if (place?.execute) {
      const originalExecute = place.execute.bind(place);
      place.execute = (async (input: unknown, options: Parameters<typeof originalExecute>[1]) => {
        const blocked = placeOrderGuard(messages as unknown as ChatMessage[], (input ?? {}) as Record<string, unknown>);
        if (blocked) return { isError: true, content: [{ type: "text", text: blocked }] };
        return originalExecute(input as never, options);
      }) as typeof place.execute;
    }

    // Code-level "ask, don't guess" rule: a vague first message can't fill the cart.
    const add = mcpTools.add_to_cart;
    if (add?.execute) {
      const originalAdd = add.execute.bind(add);
      add.execute = (async (input: unknown, options: Parameters<typeof originalAdd>[1]) => {
        const blocked = vagueRequestGuard(messages as unknown as ChatMessage[]);
        if (blocked) return { isError: true, content: [{ type: "text", text: blocked }] };
        return originalAdd(input as never, options);
      }) as typeof add.execute;
    }

    const client = mcp;
    // Gemini with automatic backup models (see model.ts).
    const genie = createGenieModel(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
    // ignoreIncompleteToolCalls: if a reply was stopped half-way through a tool step,
    // that unfinished step is skipped instead of confusing the model.
    // Empty turns (e.g. a reply stopped before any text) are dropped too.
    const modelMessages = (await convertToModelMessages(trimHistory(messages), { tools, ignoreIncompleteToolCalls: true })).filter(
      (m) => (typeof m.content === "string" ? m.content.trim().length > 0 : m.content.length > 0),
    );
    const result = streamText({
      model: genie.model,
      system: buildSystemPrompt(user, usuals),
      messages: modelMessages,
      tools,
      stopWhen: stepCountIs(10),
      maxRetries: 0, // model.ts already retries across models and waits out short limits
      // No temperature override: Google advises keeping Gemini 3 at its default.
      onFinish: async () => {
        await client.close().catch(() => {});
      },
      onError: async ({ error }) => {
        console.error("[genie] model error", error);
        await client.close().catch(() => {});
      },
    });

    return result.toUIMessageStreamResponse({
      messageMetadata: ({ part }) => {
        // Which model(s) actually answered, and the token counts (used by the eval for cost).
        if (part.type === "finish") return { model: [...new Set(genie.used)].join(",") || genie.primaryId, usage: part.totalUsage };
        return undefined;
      },
      onError: (error) => {
        const msg = error instanceof Error ? error.message : String(error);
        if (/quota|rate|429|exhausted/i.test(msg)) return "Genie is getting a lot of requests right now. Please wait a minute and try again.";
        return "Sorry, something went wrong while I was thinking. Please try again.";
      },
    });
  } catch (err) {
    await mcp?.close().catch(() => {});
    return errorResponse(err);
  }
}
