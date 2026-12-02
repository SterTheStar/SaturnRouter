import { credentialService, type ProviderCredential } from "../../services/credential.service";
import { logger } from "../../logger";
import {
  JUNIE_CLIENT_ID,
  JUNIE_REFRESH_MARGIN_MS,
  JUNIE_TOKEN_ENDPOINT,
  isJunieJwt,
} from "./junie.constants";

export interface JunieTokenSet {
  id_token: string;
  access_token: string;
  refresh_token?: string | null;
  expires_in?: number;
  email?: string | null;
}

export interface JunieTokenSource {
  id: string;
  secret?: string | null;
  id_token?: string | null;
  refresh_token?: string | null;
  access_token?: string | null;
  expires_at?: number | null;
  email?: string | null;
}

/** Decode a JWT payload without verifying the signature (metadata only). */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function jwtExpiry(token: string): number | null {
  const exp = decodeJwtPayload(token)?.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
}

export function emailFromJwt(token: string): string | null {
  const payload = decodeJwtPayload(token);
  const email = payload?.email ?? payload?.preferred_username;
  return typeof email === "string" ? email : null;
}

/** Exchange a Junie/JBA refresh token for a fresh id_token. */
export async function redeemJunieRefreshToken(
  refreshToken: string,
  tokenEndpoint: string = JUNIE_TOKEN_ENDPOINT,
): Promise<JunieTokenSet> {
  if (!refreshToken.trim()) throw new Error("Junie refresh token is empty");
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken.trim(),
    client_id: JUNIE_CLIENT_ID,
  });
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Junie token refresh failed (${response.status}): ${text.slice(0, 500)}`);
  }
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const idToken = typeof data?.id_token === "string" ? data.id_token : null;
  if (!idToken) throw new Error("Junie token refresh did not return an id_token");
  return {
    id_token: idToken,
    access_token: typeof data?.access_token === "string" ? data.access_token : "",
    refresh_token: typeof data?.refresh_token === "string" ? data.refresh_token : null,
    expires_in: typeof data?.expires_in === "number" ? data.expires_in : undefined,
    email: emailFromJwt(idToken),
  };
}

function refreshTokenOf(credential: JunieTokenSource): string | null {
  if (credential.refresh_token?.trim()) return credential.refresh_token.trim();
  // The provider form stores the refresh token in `secret`. A pasted JWT is
  // accepted as a ready-to-use id_token instead.
  if (isJunieJwt(credential.secret)) return null;
  return credential.secret?.trim() || null;
}

/** A JWT pasted into `secret` instead of a refresh token, validated for expiry. */
function pastedIdToken(credential: JunieTokenSource): string | null {
  if (!isJunieJwt(credential.secret)) return null;
  const token = credential.secret!.trim();
  const expiresAt = jwtExpiry(token);
  if (expiresAt !== null && expiresAt - Date.now() <= JUNIE_REFRESH_MARGIN_MS)
    throw new Error("Junie id_token is expired; add a refresh token instead");
  return token;
}

/** Persist a JWT pasted into `secret` as the credential's id_token. */
function adoptPastedIdToken(credential: ProviderCredential, token: string): ProviderCredential {
  credentialService.update(credential.id, {
    id_token: token,
    expires_at: jwtExpiry(token),
    email: emailFromJwt(token) ?? credential.email ?? null,
  });
  return credentialService.findById(credential.id) ?? credential;
}

function usable(token: string | null | undefined, expiresAt: number | null | undefined): boolean {
  if (!token) return false;
  if (!expiresAt) return true;
  return expiresAt - Date.now() > JUNIE_REFRESH_MARGIN_MS;
}

const inFlight = new Map<string, Promise<ProviderCredential>>();

/**
 * Return a credential with a usable Junie id_token, refreshing it when needed.
 * Refreshed tokens (including rotated refresh tokens) are persisted encrypted.
 */
export async function ensureJunieToken(credentialId: string): Promise<ProviderCredential> {
  const current = credentialService.findById(credentialId);
  if (!current) throw new Error("Junie credential not found");
  if (current.kind !== "junie") throw new Error("Credential is not a Junie credential");

  if (usable(current.id_token, current.expires_at ?? jwtExpiry(current.id_token ?? ""))) return current;

  const existing = inFlight.get(credentialId);
  if (existing) return existing;

  const task = (async () => {
    const fresh = credentialService.findById(credentialId);
    if (!fresh) throw new Error("Junie credential not found");
    if (usable(fresh.id_token, fresh.expires_at ?? jwtExpiry(fresh.id_token ?? ""))) return fresh;

    const refreshToken = refreshTokenOf(fresh);
    if (!refreshToken) {
      const pasted = pastedIdToken(fresh);
      if (pasted) {
        logger.debug("Junie id_token adopted from credential secret", { credential_id: credentialId });
        return adoptPastedIdToken(fresh, pasted);
      }
      if (isJunieJwt(fresh.id_token)) return fresh;
      throw new Error("Junie credential needs a refresh token or a valid id_token");
    }

    const tokens = await redeemJunieRefreshToken(refreshToken);
    const expiresAt = tokens.expires_in
      ? Date.now() + tokens.expires_in * 1000
      : jwtExpiry(tokens.id_token) ?? undefined;
    credentialService.update(credentialId, {
      id_token: tokens.id_token,
      access_token: tokens.access_token || null,
      refresh_token: tokens.refresh_token || refreshToken,
      expires_at: expiresAt ?? null,
      email: tokens.email ?? fresh.email ?? null,
    });
    logger.debug("Junie access token refreshed", { credential_id: credentialId });
    return credentialService.findById(credentialId)!;
  })();

  inFlight.set(credentialId, task);
  try {
    return await task;
  } finally {
    inFlight.delete(credentialId);
  }
}

/** Resolve a bearer token for validation flows that use an unsaved credential. */
export async function resolveJunieToken(credential: JunieTokenSource): Promise<string> {
  if (usable(credential.id_token, credential.expires_at ?? jwtExpiry(credential.id_token ?? ""))) {
    return credential.id_token!;
  }
  const pasted = pastedIdToken(credential);
  if (pasted) return pasted;
  const refreshToken = refreshTokenOf(credential);
  if (refreshToken) return (await redeemJunieRefreshToken(refreshToken)).id_token;
  throw new Error("Junie credential needs a refresh token or a valid id_token");
}

export const junieAuthService = {
  ensure: ensureJunieToken,
  resolveToken: resolveJunieToken,
  redeem: redeemJunieRefreshToken,
  jwtExpiry,
  emailFromJwt,
};
