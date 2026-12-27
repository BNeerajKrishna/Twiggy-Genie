/**
 * Plain English: the MCP endpoint, https://<our-site>/mcp
 * Any MCP client connects here using "Streamable HTTP" and sends
 * "Authorization: Bearer <token>". We check the token, find the user, build a
 * tool server locked to that user, answer the request, and finish. Nothing is
 * remembered between requests ("stateless"), which suits serverless hosting.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { readBearer, resolveBearerToken } from "@/lib/auth";
import { corsPreflight, withCors } from "@/lib/http";
import { createTwiggyMcpServer } from "@/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function unauthorized(message: string): Response {
  return withCors(
    Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message }, id: null },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="twiggy", error="invalid_token"' } },
    ),
  );
}

async function handle(req: Request): Promise<Response> {
  const token = readBearer(req);
  if (!token) {
    return unauthorized("Missing bearer token. Send 'Authorization: Bearer <token>'. Get a test token from POST /api/eval/token.");
  }
  let userId: string | null = null;
  try {
    userId = await resolveBearerToken(token);
  } catch (err) {
    console.error("[mcp] token check failed", err);
    return withCors(Response.json({ jsonrpc: "2.0", error: { code: -32603, message: "Server error while checking the token." }, id: null }, { status: 500 }));
  }
  if (!userId) return unauthorized("Invalid or expired bearer token.");

  const server = createTwiggyMcpServer(userId);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: every request stands alone
    enableJsonResponse: true, // reply with plain JSON instead of an event stream
  });
  try {
    await server.connect(transport);
    const res = await transport.handleRequest(req, {
      authInfo: { token, clientId: userId, scopes: [], extra: { userId } },
    });
    return withCors(res);
  } catch (err) {
    console.error("[mcp] request failed", err);
    return withCors(Response.json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error." }, id: null }, { status: 500 }));
  }
}

export { handle as GET, handle as POST, handle as DELETE };

export function OPTIONS() {
  return corsPreflight();
}
