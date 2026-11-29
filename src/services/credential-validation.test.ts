import { describe, expect, test } from "bun:test";
import { CredentialValidationError, validateCredential } from "./credential-validation";

describe("credential validation", () => {
  test("accepts API key credentials for the OpenAI Responses protocol", () => {
    expect(validateCredential("openai-responses", "api_key", "secret").valid).toBe(true);
    expect(() => validateCredential("openai-responses", "api_key", "")).toThrow("non-empty secret");
    expect(validateCredential("openai-responses", "api_key", "", { allowEmptySecret: true }).valid).toBe(true);
  });

  test("requires matching kind and secret for token providers", () => {
    expect(() => validateCredential("chatgpt", "api_key", "token")).toThrow(CredentialValidationError);
    expect(() => validateCredential("chatgpt", "chatgpt", " ")).toThrow("requires a non-empty secret");
    expect(validateCredential("chatgpt", "chatgpt", "token").valid).toBe(true);
  });

  test("allows OAuth credentials without tokens", () => {
    expect(validateCredential("codex", "codex", undefined, { allowIncompleteOAuth: true }).valid).toBe(true);
    expect(validateCredential("antigravity", "antigravity", undefined, { allowIncompleteOAuth: true }).valid).toBe(true);
    expect(() => validateCredential("codex", "codex")).toThrow("access_token");
    expect(() => validateCredential("antigravity", "antigravity", undefined, { accessToken: "a" })).toThrow("refresh_token");
  });

  test("accepts anonymous or cookie credentials for gemini-web", () => {
    expect(() => validateCredential("gemini-web", "api_key", "cookie")).toThrow(CredentialValidationError);
    expect(validateCredential("gemini-web", "gemini-web", "", { allowEmptySecret: true }).valid).toBe(true);
    expect(validateCredential("gemini-web", "gemini-web", "SID=1; SAPISID=s").valid).toBe(true);
  });
});
