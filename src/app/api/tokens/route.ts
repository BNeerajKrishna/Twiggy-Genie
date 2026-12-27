/**
 * Plain English: create a personal MCP token, so a logged-in user can connect
 * Claude Desktop or Cursor to their own Twiggy account. The token is shown once.
 */
import { z } from "zod";
import { createApiToken } from "@/lib/auth";
import { errorResponse, json, parseBody, requireUser } from "@/lib/http";

export const runtime = "nodejs";

const schema = z.object({ label: z.string().trim().min(1).max(60).default("MCP client") });

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const { label } = await parseBody(req, schema);
    const token = await createApiToken(user.id, label);
    return json({ token, label });
  } catch (err) {
    return errorResponse(err);
  }
}
