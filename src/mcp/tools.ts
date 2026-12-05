export type Operation = readonly [
  name: string, method: string, path: string, description: string, options?: {
    query?: boolean;
    paginate?: boolean;
    omit?: readonly string[];
    reject?: readonly string[];
    optionalBody?: boolean;
  },
];

export const operations: readonly Operation[] = [
  ["providers_list", "GET", "/api/providers", "List configured providers, including disabled ones.", { paginate: true }],
  ["provider_get", "GET", "/api/providers/:id", "Get a provider by its internal ID, without authentication headers or secrets.", { omit: ["api_key", "custom_headers"] }],
  ["provider_create", "POST", "/api/providers", "Create a provider with its upstream configuration."],
  ["provider_update", "PUT", "/api/providers/:id", "Update a provider. Set is_active to 1 to enable or 0 to disable. Change upstream URLs in the dashboard.", { omit: ["custom_headers"], reject: ["base_url", "protocol"] }],
  ["provider_delete", "DELETE", "/api/providers/:id", "Delete a provider and its associated models and credentials."],
  ["provider_sync", "POST", "/api/providers/:id/sync", "Sync models from a provider. Set query.preview=true to preview available models before applying changes.", { query: true, optionalBody: true, omit: ["models"] }],
  ["credentials_list", "GET", "/api/providers/:id/credentials", "List credential metadata without secrets.", { omit: ["masked_secret", "last_error"], paginate: true }],
  ["credential_create", "POST", "/api/providers/:id/credentials", "Add an upstream credential to a provider.", { omit: ["masked_secret", "last_error"] }],
  ["credential_update", "PUT", "/api/providers/:id/credentials/:credentialId", "Update credential metadata or replace its secret. Set is_active to 1 or 0.", { omit: ["masked_secret", "last_error"] }],
  ["credential_delete", "DELETE", "/api/providers/:id/credentials/:credentialId", "Remove a credential from a provider."],
  ["models_list", "GET", "/api/models", "List the active routing catalog, including compound models.", { paginate: true }],
  ["provider_models_list", "GET", "/api/providers/:id/models", "List all models belonging to a provider, including disabled models.", { paginate: true }],
  ["model_create", "POST", "/api/providers/:id/models", "Register a model manually on a provider."],
  ["model_update", "PUT", "/api/models/:id", "Edit a model by internal ID. Set is_active to true or false to enable or disable it."],
  ["model_delete", "DELETE", "/api/models/:id", "Delete a model by internal ID."],
  ["model_test", "POST", "/api/models/:id/test", "Test model availability; may incur upstream usage."],
  ["pools_list", "GET", "/api/model-pools", "List compound models and their routing configuration.", { paginate: true }],
  ["pool_create", "POST", "/api/model-pools", "Create a compound model with at least two members."],
  ["pool_update", "PUT", "/api/model-pools/:id", "Replace a compound model configuration, including its enabled state."],
  ["pool_delete", "DELETE", "/api/model-pools/:id", "Delete a compound model."],
  ["pool_test", "POST", "/api/model-pools/:id/test", "Test a compound model; may incur upstream usage."],
  ["local_models_status", "GET", "/api/local-models/", "Inspect installed local models and running jobs."],
  ["local_models_search", "GET", "/api/local-models/catalog", "Search for downloadable GGUF models.", { query: true, paginate: true }],
  ["local_models_variants", "GET", "/api/local-models/variants", "List quantization variants for a GGUF repository.", { query: true, paginate: true }],
  ["local_model_download", "POST", "/api/local-models/download", "Download a GGUF model from the catalog."],
  ["local_model_load", "POST", "/api/local-models/:id/load", "Load a downloaded model with an installed backend."],
  ["local_model_unload", "POST", "/api/local-models/unload", "Unload the current local model."],
  ["local_models_cancel", "POST", "/api/local-models/cancel", "Cancel the current local model job."],
  ["local_model_rename", "PATCH", "/api/local-models/:id", "Rename a downloaded model."],
  ["local_model_delete", "DELETE", "/api/local-models/:id", "Delete a downloaded local model."],
  ["chat_settings_get", "GET", "/api/settings/chat", "Read chat model preferences."],
  ["chat_settings_update", "PUT", "/api/settings/chat", "Update chat model preferences."],
  ["profile_get", "GET", "/api/settings/profile", "Read the dashboard profile."],
  ["profile_update", "PUT", "/api/settings/profile", "Update the dashboard profile."],
  ["skills_list", "GET", "/api/custom-skills", "List configured custom skills.", { paginate: true }],
  ["skill_get", "GET", "/api/custom-skills/:id", "Read a custom skill by internal ID."],
  ["skill_create", "POST", "/api/custom-skills", "Create a custom skill."],
  ["skill_update", "PUT", "/api/custom-skills/:id", "Edit a custom skill or set its enabled state."],
  ["skill_delete", "DELETE", "/api/custom-skills/:id", "Delete a custom skill."],
  ["guardrails_get", "GET", "/api/guardrails/settings", "Read guardrails configuration."],
  ["guardrails_update", "POST", "/api/guardrails/settings", "Update guardrails configuration."],
  ["guardrails_stats", "GET", "/api/guardrails/stats", "Read guardrails detection counters."],
  ["rtk_status", "GET", "/api/rtk/status", "Read RTK plugin status."],
  ["caveman_status", "GET", "/api/caveman/status", "Read Caveman plugin status and level."],
  ["caveman_set_level", "POST", "/api/caveman/level", "Configure the Caveman plugin level."],
  ["api_keys_list", "GET", "/api/keys", "List gateway API key metadata, without revealing keys.", { paginate: true }],
  ["api_key_revoke", "DELETE", "/api/keys/:id", "Revoke a gateway API key."],
  ...(["overview", "by-provider", "by-model", "daily", "tps", "uptime", "health"] as const).map((metric): Operation => [
    "stats_" + metric.replaceAll("-", "_"), "GET", "/api/stats/" + metric, "Read usage statistics: " + metric + ".", { query: true, paginate: true },
  ]),
];
