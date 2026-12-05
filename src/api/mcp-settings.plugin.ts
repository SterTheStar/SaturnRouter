import type { Elysia } from "elysia";
import { mcpAccess } from "../services/mcp-access.service";

export const mcpSettingsPlugin = (app: Elysia) => app
  .group("/api/settings/mcp", (routes) => routes
    .onBeforeHandle(({ set }) => { set.headers["cache-control"] = "no-store"; })
    .get("/", () => mcpAccess.status())
    .post("/", () => mcpAccess.rotate())
    .delete("/", () => mcpAccess.revoke()));
