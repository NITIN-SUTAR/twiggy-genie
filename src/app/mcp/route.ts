import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { getUserFromRequest } from "@/lib/auth";
import { COMMERCE_TOOLS, toPublicMessage, type CommerceTool } from "@/lib/commerce-tools";

export const maxDuration = 60;

/** Every tool is bound to the authenticated user; no tool accepts a user id. */
function createServer(userId: string): McpServer {
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });

  for (const [name, tool] of Object.entries<CommerceTool>(COMMERCE_TOOLS)) {
    const { description, inputSchema, annotations } = tool;
    server.registerTool(
      name,
      { description, inputSchema, annotations },
      async (args): Promise<CallToolResult> => {
        try {
          const result = await tool.run(userId, args);
          return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
        } catch (error) {
          return { isError: true, content: [{ type: "text", text: toPublicMessage(error) }] };
        }
      },
    );
  }
  return server;
}

const unauthorized = () =>
  new Response(JSON.stringify({ error: "Unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json", "WWW-Authenticate": "Bearer" },
  });

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();

  // Stateless: a fresh server per request, so it works across serverless instances.
  const server = createServer(user.id);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

/**
 * GET would open a server-to-client stream and DELETE would end a session. A stateless server has
 * neither, and the MCP spec asks for 405 in that case; clients carry on over POST.
 */
async function methodNotAllowed(req: Request) {
  if (!(await getUserFromRequest(req))) return unauthorized();
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}

export { methodNotAllowed as GET, methodNotAllowed as DELETE };
