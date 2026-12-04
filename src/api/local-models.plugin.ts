import { Elysia, t } from "elysia";
import { localModels } from "../services/local-models";
import { listGgufFiles, listGgufVariants, searchGgufModels } from "../services/local-models/storage";

const backend = t.Union([t.Literal("cpu"), t.Literal("cuda"), t.Literal("rocm"), t.Literal("vulkan"), t.Literal("metal")]);

export const localModelsPlugin = (app: Elysia) => app.group("/api/local-models", routes => routes
  .onError({ as: "local" }, ({ error, code, set }) => {
    if (code !== "UNKNOWN" || !(error instanceof Error)) return;
    set.status = 400;
    return { error: { message: error.message, type: "local_model_error", code: "local_model_operation_failed" } };
  })
  .get("/", () => localModels.status())
  .get("/catalog", ({ query }) => searchGgufModels(query.search?.trim() ?? ""), {
    query: t.Object({ search: t.Optional(t.String({ maxLength: 200 })) }),
  })
  .get("/variants", ({ query }) => listGgufVariants(query.repository.trim()), {
    query: t.Object({ repository: t.String({ maxLength: 200 }) }),
  })
  .get("/files", ({ query }) => listGgufFiles(query.repository.trim()), {
    query: t.Object({ repository: t.String({ maxLength: 200 }) }),
  })
  .post("/install", ({ body }) => localModels.install(body.backend), { body: t.Object({ backend }) })
  .post("/download", ({ body }) => localModels.download(body.repository.trim(), body.filename.trim(), body.name), {
    body: t.Object({ repository: t.String({ maxLength: 200 }), filename: t.String({ maxLength: 500 }), name: t.String({ maxLength: 150 }) }),
  })
  .post("/cancel", () => localModels.cancel())
  .post("/unload", () => localModels.unload())
  .post("/:id/load", ({ params, body }) => localModels.load(params.id, body.backend, body.context), {
    body: t.Object({ backend, context: t.Integer({ minimum: 512, maximum: 262144 }) }),
  })
  .patch("/:id", ({ params, body }) => localModels.rename(params.id, body.name), { body: t.Object({ name: t.String({ minLength: 1, maxLength: 150 }) }) })
  .delete("/:id", ({ params }) => localModels.remove(params.id)));
