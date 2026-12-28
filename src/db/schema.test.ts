import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { initSchema } from "./schema";

describe("model timestamps", () => {
  test("adds encrypted custom headers to an existing providers table", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE providers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, base_url TEXT NOT NULL,
      api_key TEXT NOT NULL, avatar TEXT, protocol TEXT NOT NULL DEFAULT 'openai',
      credential_mode TEXT NOT NULL DEFAULT 'fixed', fixed_credential_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );`);
    initSchema(db);
    const columns = db.query("PRAGMA table_info(providers)").all() as Array<{ name: string }>;
    expect(columns.some((column) => column.name === "custom_headers")).toBe(true);
    expect(db.query("SELECT custom_headers FROM providers").all()).toEqual([]);
    db.close();
  });

  test("adds input/output audio and video capabilities to an existing model capabilities table", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE model_capabilities (model_id TEXT PRIMARY KEY, reasoning INTEGER, tools INTEGER, vision INTEGER, attachments INTEGER, streaming INTEGER, non_streaming INTEGER);");
    initSchema(db);
    const columns = db.query("PRAGMA table_info(model_capabilities)").all() as Array<{ name: string }>;
    expect(columns.map((column) => column.name)).toContain("audio_input");
    expect(columns.map((column) => column.name)).toContain("audio_output");
    expect(columns.map((column) => column.name)).toContain("video");
    db.close();
  });

  test("adds updated_at to an existing models table without changing created_at", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE models (
        id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, model_id TEXT NOT NULL,
        display_name TEXT, is_manual INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO models (id, provider_id, model_id, created_at)
      VALUES ('model', 'provider', 'test', '2020-01-02 03:04:05');
    `);
    initSchema(db);
    expect(
      db.query("SELECT created_at, updated_at FROM models WHERE id = 'model'").get(),
    ).toEqual({
      created_at: "2020-01-02 03:04:05",
      updated_at: "2020-01-02 03:04:05",
    });
    db.close();
  });

  test("fresh schema gives models independent creation and update timestamps", () => {
    const db = new Database(":memory:");
    initSchema(db);
    const columns = db.query("PRAGMA table_info(models)").all() as Array<{
      name: string;
      dflt_value: string | null;
    }>;
    expect(columns.find((column) => column.name === "created_at")?.dflt_value).toContain("datetime");
    expect(columns.find((column) => column.name === "updated_at")?.dflt_value).toContain("datetime");
    db.exec(`
      INSERT INTO providers (id, name, base_url, api_key)
      VALUES ('provider', 'Provider', 'https://example.com', 'key');
      INSERT INTO models (id, provider_id, model_id, created_at, updated_at)
      VALUES ('model', 'provider', 'test', '2020-01-02 03:04:05', '2020-01-02 03:04:05');
      UPDATE models SET display_name = 'Updated' WHERE id = 'model';
    `);
    const timestamps = db
      .query("SELECT created_at, updated_at FROM models WHERE id = 'model'")
      .get() as { created_at: string; updated_at: string };
    expect(timestamps.created_at).toBe("2020-01-02 03:04:05");
    expect(timestamps.updated_at).not.toBe(timestamps.created_at);
    db.close();
  });

  test("fresh provider schema stores custom headers in a dedicated column", () => {
    const db = new Database(":memory:");
    initSchema(db);
    const columns = db.query("PRAGMA table_info(providers)").all() as Array<{ name: string; dflt_value: string | null }>;
    const headerColumn = columns.find((column) => column.name === "custom_headers");
    expect(headerColumn).toBeDefined();
    expect(headerColumn?.dflt_value).toBe("'enc:v1:'");
    db.close();
  });
});

describe("model think tag fix", () => {
  test("defaults the option to disabled in a fresh schema", () => {
    const db = new Database(":memory:");
    initSchema(db);
    const mode = (db.query("PRAGMA table_info(models)").all() as Array<{
      name: string;
      dflt_value: string | null;
    }>).find((item) => item.name === "think_opening_tag_mode");
    expect(mode?.dflt_value).toBe("'off'");
    db.close();
  });

  test("migrates an existing models table and preserves its rows", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE models (
        id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, model_id TEXT NOT NULL,
        display_name TEXT, is_manual INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO models (id, provider_id, model_id, display_name)
      VALUES ('model', 'provider', 'test', 'Existing');
    `);
    initSchema(db);
    expect(
      db.query(
        "SELECT display_name, think_opening_tag_mode FROM models WHERE id = 'model'",
      ).get(),
    ).toEqual({
      display_name: "Existing",
      think_opening_tag_mode: "off",
    });
    db.close();
  });

  test("migrates the legacy boolean into the enum column", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE models (
        id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, model_id TEXT NOT NULL,
        display_name TEXT, is_manual INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        fix_missing_think_opening_tag INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO models (id, provider_id, model_id, display_name, fix_missing_think_opening_tag)
      VALUES ('off-model', 'provider', 'off-model', 'Off', 0),
             ('detect-model', 'provider', 'detect-model', 'Detect', 1);
    `);
    initSchema(db);
    expect(
      db.query("SELECT display_name, think_opening_tag_mode FROM models ORDER BY display_name ASC").all(),
    ).toEqual([
      { display_name: "Detect", think_opening_tag_mode: "detect" },
      { display_name: "Off", think_opening_tag_mode: "off" },
    ]);
    db.close();
  });

  test("does not overwrite a later force value on re-init", () => {
    const db = new Database(":memory:");
    initSchema(db);
    db.exec(`
      INSERT INTO providers (id, name, base_url, api_key)
      VALUES ('provider', 'Provider', 'https://example.com', 'key');
      INSERT INTO models (id, provider_id, model_id, think_opening_tag_mode)
      VALUES ('model', 'provider', 'test', 'force');
    `);
    initSchema(db);
    expect(
      db.query("SELECT think_opening_tag_mode FROM models WHERE id = 'model'").get(),
    ).toEqual({ think_opening_tag_mode: "force" });
    db.close();
  });
});

describe("chat settings", () => {
  test("seeds per-chat model persistence disabled", () => {
    const db = new Database(":memory:");
    initSchema(db);
    expect(
      db.query("SELECT value FROM settings WHERE key = ?")
        .get("persist_model_per_chat"),
    ).toEqual({ value: "false" });
    db.close();
  });

  test("preserves an existing per-chat model persistence setting", () => {
    const db = new Database(":memory:");
    initSchema(db);
    db.query("UPDATE settings SET value = ? WHERE key = ?").run(
      "true",
      "persist_model_per_chat",
    );
    initSchema(db);
    expect(
      db.query("SELECT value FROM settings WHERE key = ?")
        .get("persist_model_per_chat"),
    ).toEqual({ value: "true" });
    db.close();
  });
});

describe("compound model schema", () => {
  test("creates pools with cascading ordered member relations", () => {
    const db = new Database(":memory:");
    initSchema(db);
    const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('model_pools', 'model_pool_members') ORDER BY name").all();
    expect(tables).toEqual([{ name: "model_pool_members" }, { name: "model_pools" }]);
    const poolColumns = db.query("PRAGMA table_info(model_pools)").all() as Array<{ name: string }>;
    expect(poolColumns.map((column) => column.name)).toContain("max_input_tokens");
    expect(poolColumns.map((column) => column.name)).toContain("max_output_tokens");
    db.close();
  });
});

describe("one-time startup migrations", () => {
  test("migrates legacy inline attachments once, then never rescans chat_messages", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE chat_sessions (
        id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT 'New chat',
        model TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE chat_messages (
        id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '', attachments TEXT, reasoning TEXT,
        stats TEXT, error TEXT, sequence INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO chat_sessions (id) VALUES ('chat-1');
    `);
    const legacyAttachments = (id: string) => JSON.stringify([{
      id: `att-${id}`, kind: "image", name: "x.png", mimeType: "image/png",
      data: `data:image/png;base64,${"A".repeat(5000)}`,
    }]);
    const insertMessage = (id: string, sequence: number) =>
      db.query("INSERT INTO chat_messages (id, chat_id, role, content, attachments, sequence) VALUES (?, 'chat-1', 'user', 'hi', ?, ?)")
        .run(id, legacyAttachments(id), sequence);

    insertMessage("msg-1", 1);
    initSchema(db);

    const migrated = db.query("SELECT attachments FROM chat_messages WHERE id = 'msg-1'").get() as { attachments: string };
    expect(migrated.attachments).not.toContain("\"data\":\"data:");
    expect(db.query("SELECT COUNT(*) AS n FROM message_attachments WHERE message_id = 'msg-1'").get()).toEqual({ n: 1 });
    expect(
      db.query("SELECT value FROM settings WHERE key = ?").get("migration_legacy_inline_attachments_v1"),
    ).toEqual({ value: "true" });

    // The scan is a one-time migration: a legacy-shaped row inserted
    // afterwards is left alone instead of triggering another full scan.
    insertMessage("msg-2", 2);
    initSchema(db);
    const untouched = db.query("SELECT attachments FROM chat_messages WHERE id = 'msg-2'").get() as { attachments: string };
    expect(untouched.attachments).toContain("\"data\":\"data:");
    db.close();
  });

  test("backfills request log billing once, then never rescans request_logs", () => {
    const db = new Database(":memory:");
    initSchema(db);
    // Simulate a database from before the migration existed.
    db.query("DELETE FROM settings WHERE key = ?").run("migration_request_logs_cost_billing_v1");
    db.exec(`
      INSERT INTO providers (id, name, base_url, api_key, billing_type)
      VALUES ('provider', 'Provider', 'https://example.com', 'key', 'subscription');
      INSERT INTO request_logs (id, provider_id, provider_name, model_name, tokens_total, estimated_cost_usd, billing_type)
      VALUES ('log-1', 'provider', 'Provider', 'model', 10, 0, 'pay_as_you_go');
    `);

    initSchema(db);
    expect(
      db.query("SELECT billing_type, estimated_cost_usd FROM request_logs WHERE id = 'log-1'").get(),
    ).toEqual({ billing_type: "subscription", estimated_cost_usd: 0 });
    expect(
      db.query("SELECT value FROM settings WHERE key = ?").get("migration_request_logs_cost_billing_v1"),
    ).toEqual({ value: "true" });

    db.exec(`
      INSERT INTO request_logs (id, provider_id, provider_name, model_name, tokens_total, estimated_cost_usd, billing_type)
      VALUES ('log-2', 'provider', 'Provider', 'model', 10, 0, 'pay_as_you_go');
    `);
    initSchema(db);
    expect(
      db.query("SELECT billing_type FROM request_logs WHERE id = 'log-2'").get(),
    ).toEqual({ billing_type: "pay_as_you_go" });
    db.close();
  });

  test("rebuilds the chat FTS index when the counts diverge", () => {
    const db = new Database(":memory:");
    initSchema(db);
    db.exec(`
      INSERT INTO chat_sessions (id) VALUES ('chat-1');
      INSERT INTO chat_messages (id, chat_id, role, content, sequence)
      VALUES ('msg-1', 'chat-1', 'user', 'hello searchable world', 1);
    `);

    initSchema(db);
    expect(db.query("SELECT COUNT(*) AS n FROM chat_messages_fts").get()).toEqual({ n: 1 });
    expect(
      db.query("SELECT message_id FROM chat_messages_fts WHERE chat_messages_fts MATCH ?").get("searchable"),
    ).toEqual({ message_id: "msg-1" });
    db.close();
  });
});
