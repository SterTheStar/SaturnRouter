import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { credentialService } from "../../services/credential.service";
import { logger } from "../../logger";

const ISSUER = "https://auth.openai.com";
const CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const CALLBACK = "http://localhost:1455/auth/callback";

type TokenFile = {
  OPENAI_API_KEY?: string | null;
  tokens?: {
    id_token?: string;
    access_token?: string;
    refresh_token?: string;
    account_id?: string;
  };
  last_refresh?: string;
};

type PendingLogin = {
  state: string;
  verifier: string;
  createdAt: number;
  credentialId?: string;
};

const pending = new Map<string, PendingLogin>();

function codexHome() {
  return process.env.CODEX_HOME || join(process.env.HOME || ".", ".codex");
}

function authPath() {
  return join(codexHome(), "auth.json");
}

function base64Url(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64url");
}

export const codexAuthService = {
  async read(): Promise<TokenFile | null> {
    try {
      return JSON.parse(await readFile(authPath(), "utf8")) as TokenFile;
    } catch {
      return null;
    }
  },

  async status() {
    const auth = await this.read();
    const tokens = auth?.tokens;
    return {
      authenticated: Boolean(tokens?.access_token),
      account_id: tokens?.account_id ?? null,
      auth_path: authPath(),
      last_refresh: auth?.last_refresh ?? null,
      warning:
        "Unofficial OAuth integration. It relies on private Codex/ChatGPT endpoints and may stop working without notice.",
    };
  },

  async importLegacy(credentialId: string) {
    const tokens = (await this.read())?.tokens;
    if (!tokens?.access_token) throw new Error("No legacy Codex session found");
    const label = await fetchAccountLabel(
      tokens.access_token,
      tokens.account_id ?? null,
      tokens.id_token,
    );
    credentialService.update(credentialId, {
      label,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token ?? null,
      id_token: tokens.id_token ?? null,
      account_id: tokens.account_id ?? null,
    });
    return credentialService.status(credentialId);
  },

  async logout() {
    try {
      await unlink(authPath());
    } catch (error: any) {
      if (error?.code !== "ENOENT") throw error;
    }
    return this.status();
  },

  async startLogin(credentialId?: string) {
    if (!credentialId) throw new Error("A Codex credential is required");
    const credential = credentialService.findById(credentialId);
    if (!credential || credential.kind !== "codex")
      throw new Error("Codex credential not found");
    const now = Date.now();
    for (const [key, login] of pending)
      if (
        login.credentialId === credentialId ||
        now - login.createdAt > 10 * 60_000
      )
        pending.delete(key);
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    const challenge = base64Url(new Uint8Array(digest));
    const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    for (const [key, login] of pending)
      if (login.credentialId === credentialId) pending.delete(key);
    pending.set(state, { state, verifier, createdAt: now, credentialId });
    const params = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: CALLBACK,
      scope: "openid profile email offline_access",
      code_challenge: challenge,
      code_challenge_method: "S256",
      id_token_add_organizations: "true",
      codex_cli_simplified_flow: "true",
      state,
    });
    return {
      auth_url: `${ISSUER}/oauth/authorize?${params}`,
      warning:
        "Unofficial OAuth integration. Do not share your Codex credentials or auth.json.",
    };
  },

  async completeLogin(
    code: string,
    state: string,
    expectedCredentialId?: string,
  ) {
    const login = pending.get(state);
    if (!login || Date.now() - login.createdAt > 10 * 60_000) {
      pending.delete(state);
      throw new Error("Invalid or expired OAuth state");
    }
    if (expectedCredentialId && login.credentialId !== expectedCredentialId)
      throw new Error("OAuth state does not belong to this credential");
    const credential = login.credentialId
      ? credentialService.findById(login.credentialId)
      : null;
    if (login.credentialId && (!credential || credential.kind !== "codex"))
      throw new Error("Codex credential not found");
    pending.delete(state);
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      client_id: CLIENT_ID,
      code_verifier: login.verifier,
    });
    const response = await fetch(`${ISSUER}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        data?.error_description ||
          data?.error ||
          `OAuth token exchange failed (${response.status})`,
      );
    const accountId = readAccountId(data.id_token);
    if (login.credentialId) {
      const label = await fetchAccountLabel(
        data.access_token,
        accountId,
        data.id_token,
      );
      credentialService.update(login.credentialId, {
        label,
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        id_token: data.id_token,
        account_id: accountId,
      });
      logger.success("Codex account authenticated", {
        credential_id: login.credentialId,
        account_id: accountId,
      });
      return {
        authenticated: Boolean(data.access_token),
        account_id: accountId,
      };
    }
    const payload: TokenFile = {
      OPENAI_API_KEY: data.access_token ?? null,
      tokens: {
        id_token: data.id_token,
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        account_id: accountId,
      },
      last_refresh: new Date().toISOString(),
    };
    await mkdir(dirname(authPath()), { recursive: true });
    await writeFile(authPath(), JSON.stringify(payload, null, 2), {
      mode: 0o600,
    });
    return this.status();
  },

  async refresh(credentialId?: string) {
    const credential = credentialId
      ? credentialService.findById(credentialId)
      : null;
    if (credentialId && (!credential || credential.kind !== "codex"))
      throw new Error("Codex credential not found");
    const refreshToken = credential
      ? credential.refresh_token
      : (await this.read())?.tokens?.refresh_token;
    if (!refreshToken) throw new Error("No Codex refresh token found");
    const body = new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      scope: "openid profile email",
    });
    const response = await fetch(`${ISSUER}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        data?.error_description ||
          data?.error ||
          `Token refresh failed (${response.status})`,
      );
    const accountId = readAccountId(data.id_token) ?? credential?.account_id ?? null;
    if (credential) {
      credentialService.update(credential.id, {
        access_token: data.access_token ?? credential.access_token,
        refresh_token: data.refresh_token ?? refreshToken,
        id_token: data.id_token ?? credential.id_token,
        account_id: accountId,
      });
      logger.success("Codex credential refreshed", {
        credential_id: credential.id,
        account_id: accountId,
      });
      return credentialService.status(credential.id);
    }
    const auth = await this.read();
    const next = {
      ...auth,
      OPENAI_API_KEY: data.access_token ?? auth?.OPENAI_API_KEY,
      tokens: {
        ...auth?.tokens,
        id_token: data.id_token ?? auth?.tokens?.id_token,
        access_token: data.access_token ?? auth?.tokens?.access_token,
        refresh_token: data.refresh_token ?? refreshToken,
        account_id: accountId ?? auth?.tokens?.account_id,
      },
      last_refresh: new Date().toISOString(),
    };
    await writeFile(authPath(), JSON.stringify(next, null, 2), { mode: 0o600 });
    return this.status();
  },

  /**
   * Resolve the access token + account id for one stored credential,
   * refreshing it in place using that credential's own refresh token.
   * Usage and proxy calls must go through here so each card reads its own
   * account instead of the shared ~/.codex/auth.json session.
   */
  async ensureCredential(credentialId: string): Promise<{ access_token: string; account_id: string | null }> {
    const credential = credentialService.findById(credentialId);
    if (!credential || credential.kind !== "codex")
      throw new Error("Codex credential not found");
    if (credential.access_token) {
      return { access_token: credential.access_token, account_id: credential.account_id ?? null };
    }
    await this.refresh(credentialId);
    const refreshed = credentialService.findById(credentialId);
    if (!refreshed?.access_token)
      throw new Error("Codex account is not authenticated");
    return { access_token: refreshed.access_token, account_id: refreshed.account_id ?? null };
  },

  async accessToken() {
    const auth = await this.read();
    if (!auth?.tokens?.access_token)
      throw new Error("Codex is not authenticated");
    return auth.tokens.access_token;
  },

  async tokenFile() {
    const auth = await this.read();
    if (!auth?.tokens?.access_token)
      throw new Error("Codex is not authenticated");
    return auth.tokens;
  },

  accountId: async () =>
    (await codexAuthService.read())?.tokens?.account_id ?? null,
};

function readAccountId(idToken?: string) {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(idToken.split(".")[1], "base64url").toString(),
    );
    return payload["https://api.openai.com/auth"]?.chatgpt_account_id ?? null;
  } catch {
    return null;
  }
}

function readAccountLabel(idToken?: string, accountId?: string | null) {
  if (!idToken) return accountId || "Codex account";
  try {
    const payload = JSON.parse(
      Buffer.from(idToken.split(".")[1], "base64url").toString(),
    );
    return (
      payload.email ||
      payload.preferred_username ||
      payload.name ||
      accountId ||
      "Codex account"
    );
  } catch {
    return accountId || "Codex account";
  }
}

async function fetchAccountLabel(
  accessToken: string,
  accountId: string | null,
  idToken?: string,
) {
  const fallback = readAccountLabel(idToken, accountId);
  try {
    const response = await fetch(
      "https://chatgpt.com/backend-api/wham/profiles/me",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(accountId ? { "ChatGPT-Account-Id": accountId } : {}),
          "User-Agent": "codex-cli",
          Accept: "application/json",
        },
      },
    );
    if (!response.ok) return fallback;
    const profile = await response.json().catch(() => null);
    return (
      profile?.name ||
      profile?.display_name ||
      profile?.email ||
      profile?.user?.name ||
      profile?.user?.email ||
      fallback
    );
  } catch {
    return fallback;
  }
}

export const CODEX_CALLBACK_HTML =
  "<!doctype html><html><body><h1>Codex connected</h1><p>You can close this window and return to Saturn.</p></body></html>";
