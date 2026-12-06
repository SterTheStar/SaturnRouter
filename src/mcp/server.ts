import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { AnyElysia } from "elysia";
import { CURRENT_VERSION } from "../version";
import { mcpAccess } from "../services/mcp-access.service";
import { operations } from "./tools";

const internalRequests = new WeakSet<Request>();
export const isMcpInternalRequest = (request: Request) => internalRequests.has(request);

type FieldSchema = NonNullable<Tool["inputSchema"]["properties"]>[string];
const stringParam = { type: "string", minLength: 1, maxLength: 200 };
const toolResult = (data: unknown, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  isError,
});

function sanitize(value: unknown, omit: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitize(item, omit));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !omit.includes(key))
    .map(([key, item]) => [key, sanitize(item, omit)]));
}

export function createMcpHandler(app: AnyElysia) {
  const catalog = operations.map(([name, method, path, description, options]) => {
    const route = app.routes.find((candidate) => candidate.method === method && candidate.path === path);
    if (!route) throw new Error(
      "Missing MCP route: " + method + " " + path,
    );
    const params = path.split("/").filter((segment) => segment.startsWith(":")).map((segment) => segment.slice(1));
    const body = route.hooks.body ? JSON.parse(JSON.stringify(route.hooks.body)) : undefined;
    for (const field of options?.reject ?? []) delete body.properties[field];
    const properties: Record<string, FieldSchema> = Object.fromEntries(params.map((param) => [param, stringParam]));
    if (body) properties.body = body;
    if (options?.query && route.hooks.query) properties.query = JSON.parse(JSON.stringify(route.hooks.query));
    if (options?.paginate) {
      properties.offset = { type: "integer", minimum: 0, default: 0 };
      properties.limit = { type: "integer", minimum: 1, maximum: 100, default: 30 };
    }
    const required = [...params];
    if (body && !options?.optionalBody) required.push("body");
    if ((properties.query as { required?: string[] } | undefined)?.required?.length) required.push("query");
    if (method === "DELETE") {
      properties.confirm = { const: true, description: "Explicitly confirm permanent deletion." };
      required.push("confirm");
    }
    const tool: Tool = {
      name, description,
      inputSchema: { type: "object", properties, required, additionalProperties: false },
      annotations: { readOnlyHint: method === "GET", destructiveHint: method !== "GET", openWorldHint: method !== "GET" },
    };
    return { tool, method, path, params, options };
  });
  const byName = new Map(catalog.map((entry) => [entry.tool.name, entry]));

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 });
    const auth = request.headers.get("authorization");
    if (!mcpAccess.verify(auth)) {
      return new Response(null, { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="SaturnRouter MCP"' } });
    }
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

    const server = new Server({ name: "saturn-router", version: CURRENT_VERSION }, { capabilities: { tools: {} } });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: catalog.map(({ tool }) => tool) }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params: { name, arguments: args = {} } }, { signal }) => {
      const entry = byName.get(name);
      if (!entry) return toolResult({ error: "Unknown tool" }, true);
      if (!mcpAccess.verify(auth)) return toolResult({ error: "MCP key revoked" }, true);
      const { method, options, params } = entry;
      if (method === "DELETE" && args.confirm !== true) return toolResult({ error: "Set confirm to true to delete" }, true);
      let path = entry.path;
      for (const param of params) {
        const value = args[param];
        if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(value)) {
          return toolResult({ error: "Invalid path parameter: " + param }, true);
        }
        path = path.replace(":" + param, value);
      }
      const url = new URL(path, request.url);
      if (options?.query && args.query && typeof args.query === "object") {
        for (const [key, value] of Object.entries(args.query)) {
          if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") url.searchParams.set(key, String(value));
        }
      }
      const body = entry.tool.inputSchema.properties?.body ? args.body : undefined;
      if (body && typeof body === "object" && options?.reject?.some((key) => Object.hasOwn(body, key))) {
        return toolResult({ error: "This field can only be changed from the dashboard" }, true);
      }
      const internal = new Request(url, {
        method, signal,
        ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      internalRequests.add(internal);
      try {
        const response = await app.handle(internal);
        if (!response.ok) {
          if (name === "codex_quota" || name === "codex_reset_credits") {
            const failure = await response.json().catch(() => null);
            if (failure?.code) return toolResult({ ...failure, status: response.status }, true);
          }
          return toolResult({ error: "Operation failed", status: response.status }, true);
        }
        let result = await response.json();
        if (options?.paginate && Array.isArray(result)) {
          const offset = Number.isSafeInteger(args.offset) && Number(args.offset) >= 0 ? Number(args.offset) : 0;
          const limit = Number.isSafeInteger(args.limit) ? Math.min(100, Math.max(1, Number(args.limit))) : 30;
          const total = result.length;
          result = { items: result.slice(offset, offset + limit), total, next_offset: offset + limit < total ? offset + limit : null };
        }
        return toolResult(options?.omit ? sanitize(result, options.omit) : result);
      } catch {
        return toolResult({ error: "Unable to complete operation" }, true);
      } finally {
        internalRequests.delete(internal);
      }
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  };
}
