import { assertSafeRemoteUrl } from "../../services/ssrf";
import type {
  GeminiWebAuth,
  GeminiWebCredentialInput,
  GeminiWebPageTokens,
  GeminiWebViewerStatus,
} from "./gemini-web.types";

export const DEFAULT_GEMINI_WEB_BASE_URL = "https://gemini.google.com";
export const DEFAULT_GEMINI_BL = "boq_gemini-web-uiserver_20261125.05_p0";
const BOOTSTRAP_QUERY_SIGNATURE = "2/A5wbrBgW+OnnVhPQW3xJvbxpFHokxrYBSOFzvEa2TMk=";
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ALLOWED_COOKIE_DOMAINS = new Set(["google.com"]);
const MAX_COOKIE_FILE_BYTES = 512 * 1024;
const MAX_COOKIE_FILE_LINES = 10_000;
const MAX_COOKIES = 1_000;
const MAX_HEADER_BYTES = 64 * 1024;
const PAGE_TOKENS_TTL_MS = 10 * 60_000;

const EXPORT_COOKIE_PRIORITY = [
  "SID",
  "HSID",
  "SSID",
  "APISID",
  "SAPISID",
  "LSID",
  "OSID",
  "SIDCC",
  "AEC",
  "NID",
  "COMPASS",
  "__Secure-1PAPISID",
  "__Secure-1PSID",
  "__Secure-1PSIDTS",
  "__Secure-1PSIDCC",
  "__Secure-1PSIDRTS",
  "__Secure-3PAPISID",
  "__Secure-3PSID",
  "__Secure-3PSIDTS",
  "__Secure-3PSIDCC",
  "__Secure-3PSIDRTS",
  "__Secure-OSID",
  "__Host-1PLSID",
  "__Host-3PLSID",
];

const pageTokensCache = new Map<string, { tokens: GeminiWebPageTokens; fetchedAt: number }>();

export class GeminiWebCookieError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiWebCookieError";
  }
}

export function normalizeGeminiWebBaseUrl(value?: unknown): string {
  const base =
    typeof value === "string" && value.trim()
      ? value.trim()
      : DEFAULT_GEMINI_WEB_BASE_URL;
  return base.replace(/\/+$/, "");
}

function isAllowedGoogleDomain(domain: string): boolean {
  const normalized = domain.replace(/^#HttpOnly_/i, "").replace(/^\./, "").toLowerCase();
  return [...ALLOWED_COOKIE_DOMAINS].some(
    (allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`),
  );
}

function scoreCookieDomain(domain: string, path: string, secure: boolean): number {
  const d = domain.toLowerCase();
  let score = 0;
  if (d === ".google.com" || d === "google.com") score += 120;
  else if (d === ".gemini.google.com" || d === "gemini.google.com") score += 100;
  else if (d === ".accounts.google.com" || d === "accounts.google.com") score += 80;
  else if (d.endsWith(".google.com")) score += 40;
  if (path === "/") score += 10;
  if (secure) score += 3;
  return score;
}

export function parseGeminiWebCookies(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  if (bytes.byteLength > MAX_COOKIE_FILE_BYTES) {
    throw new GeminiWebCookieError("cookies.txt exceeds the 512 KiB limit");
  }
  const text = typeof input === "string" ? input : new TextDecoder().decode(input);
  const lines = text.split(/\r?\n/);
  if (lines.length > MAX_COOKIE_FILE_LINES) {
    throw new GeminiWebCookieError("cookies.txt contains too many lines");
  }

  const bestByName = new Map<string, { name: string; value: string; score: number }>();
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (!trimmed || (trimmed.startsWith("#") && !trimmed.startsWith("#HttpOnly_"))) continue;
    const fields = line.split("\t");
    if (fields.length !== 7) {
      throw new GeminiWebCookieError(`Invalid Netscape cookie on line ${index + 1}`);
    }
    let [domain, , path, secure, , name, value] = fields;
    if (domain.startsWith("#HttpOnly_")) domain = domain.slice("#HttpOnly_".length);
    if (!domain || !isAllowedGoogleDomain(domain) || !path || !name) {
      throw new GeminiWebCookieError(
        `Cookie domain or fields are not allowed on line ${index + 1}`,
      );
    }
    if (secure !== "TRUE" && secure !== "FALSE") {
      throw new GeminiWebCookieError(`Invalid secure flag on line ${index + 1}`);
    }
    const score = scoreCookieDomain(domain, path, secure === "TRUE");
    const existing = bestByName.get(name);
    if (!existing || score > existing.score) {
      bestByName.set(name, { name, value, score });
    }
  }

  if (!bestByName.size) {
    throw new GeminiWebCookieError("cookies.txt contains no Google cookies");
  }
  if (bestByName.size > MAX_COOKIES) {
    throw new GeminiWebCookieError("cookies.txt contains too many cookies");
  }

  const priorityIndex = new Map(EXPORT_COOKIE_PRIORITY.map((n, i) => [n, i]));
  const ordered = [...bestByName.values()].sort((a, b) => {
    const ai = priorityIndex.get(a.name) ?? Number.MAX_SAFE_INTEGER;
    const bi = priorityIndex.get(b.name) ?? Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return a.name.localeCompare(b.name);
  });

  const header = ordered.map(({ name, value }) => `${name}=${value}`).join("; ");
  if (new TextEncoder().encode(header).byteLength > MAX_HEADER_BYTES) {
    throw new GeminiWebCookieError("Cookie header exceeds the 64 KiB limit");
  }
  return header;
}

export function extractSapisidFromCookie(cookie: string): string | null {
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === "SAPISID") {
      const value = part.slice(eqIndex + 1).trim();
      if (value) return value;
    }
  }
  return null;
}

function cleanCookieHeader(raw: string): string {
  const trimmed = raw.trim().replace(/^Cookie:\s*/i, "");
  if (/[\r\n]/.test(trimmed)) {
    throw new GeminiWebCookieError("Cookie header must be a single line");
  }
  return trimmed;
}

function looksLikeNetscapeCookieFile(raw: string): boolean {
  const trimmed = raw.trim();
  if (/^#(?: Netscape HTTP Cookie File|HttpOnly_)/i.test(trimmed)) return true;
  const nonCommentLine = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#"));
  return Boolean(nonCommentLine && nonCommentLine.split("\t").length === 7);
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function normalizeGeminiWebAuth(
  credential?: GeminiWebCredentialInput | null,
): GeminiWebAuth {
  const accountUserFallback = normalizeOptionalString(credential?.account_id);
  const rawSecret = credential?.secret?.trim() ?? "";

  if (!rawSecret) {
    return {
      anonymous: true,
      cookie: "",
      sapisid: null,
      authUser: accountUserFallback,
      xsrfToken: null,
      geminiBl: DEFAULT_GEMINI_BL,
      temporaryChats: false,
    };
  }

  if (rawSecret.startsWith("{")) {
    let parsed: Record<string, unknown>;
    try {
      const obj = JSON.parse(rawSecret);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        throw new Error("Expected a JSON object");
      }
      parsed = obj as Record<string, unknown>;
    } catch (error) {
      throw new GeminiWebCookieError(
        `Invalid Gemini Web JSON credential: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const rawCookie =
      normalizeOptionalString(parsed.cookie) ??
      normalizeOptionalString(parsed.cookieHeader) ??
      normalizeOptionalString(parsed.cookie_header) ??
      "";
    const cookie = rawCookie ? cleanCookieHeader(rawCookie) : "";
    const sapisid =
      normalizeOptionalString(parsed.sapisid) ??
      extractSapisidFromCookie(cookie);
    const authUser =
      normalizeOptionalString(
        parsed.auth_user !== undefined && parsed.auth_user !== null
          ? String(parsed.auth_user)
          : null,
      ) ??
      normalizeOptionalString(
        parsed.authUser !== undefined && parsed.authUser !== null
          ? String(parsed.authUser)
          : null,
      ) ??
      accountUserFallback;
    const xsrfToken =
      normalizeOptionalString(parsed.xsrf_token) ??
      normalizeOptionalString(parsed.xsrfToken);
    const geminiBl =
      normalizeOptionalString(parsed.gemini_bl) ??
      normalizeOptionalString(parsed.geminiBl) ??
      DEFAULT_GEMINI_BL;
    const temporaryChats =
      parsed.temporary_chats === true || parsed.temporaryChats === true;

    return {
      anonymous: !cookie,
      cookie,
      sapisid,
      authUser,
      xsrfToken,
      geminiBl,
      temporaryChats,
    };
  }

  const cookie = looksLikeNetscapeCookieFile(rawSecret)
    ? parseGeminiWebCookies(rawSecret)
    : cleanCookieHeader(rawSecret);

  return {
    anonymous: !cookie,
    cookie,
    sapisid: extractSapisidFromCookie(cookie),
    authUser: accountUserFallback,
    xsrfToken: null,
    geminiBl: DEFAULT_GEMINI_BL,
    temporaryChats: false,
  };
}

export function serializeGeminiWebSecret(input: {
  cookie: string;
  sapisid?: string | null;
  authUser?: string | null;
  xsrfToken?: string | null;
  geminiBl?: string | null;
  temporaryChats?: boolean;
}): string {
  const sapisid = input.sapisid ?? extractSapisidFromCookie(input.cookie);
  return JSON.stringify({
    cookie: input.cookie,
    ...(sapisid ? { sapisid } : {}),
    ...(input.authUser ? { auth_user: input.authUser } : {}),
    ...(input.xsrfToken ? { xsrf_token: input.xsrfToken } : {}),
    ...(input.geminiBl ? { gemini_bl: input.geminiBl } : {}),
    ...(input.temporaryChats ? { temporary_chats: true } : {}),
  });
}

export async function makeSapisidHash(
  sapisid: string,
  origin = DEFAULT_GEMINI_WEB_BASE_URL,
): Promise<string> {
  const ts = Math.floor(Date.now() / 1000);
  const input = `${ts} ${sapisid} ${origin}`;
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(input),
  );
  const hex = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `SAPISIDHASH ${ts}_${hex}`;
}

export function accountPrefix(authUser: string | null): string {
  if (!authUser) return "";
  return `/u/${encodeURIComponent(authUser)}`;
}

export async function buildGeminiWebHeaders(
  auth: GeminiWebAuth,
  baseUrl = DEFAULT_GEMINI_WEB_BASE_URL,
  opts: { contentType?: string } = {},
): Promise<Record<string, string>> {
  const normalizedBase = normalizeGeminiWebBaseUrl(baseUrl);
  const origin = new URL(normalizedBase).origin;
  const prefix = accountPrefix(auth.authUser);

  const headers: Record<string, string> = {
    Origin: origin,
    Referer: `${normalizedBase}${prefix}/app`,
    "X-Same-Domain": "1",
    "User-Agent": BROWSER_USER_AGENT,
  };
  if (opts.contentType) {
    headers["Content-Type"] = opts.contentType;
  }
  if (auth.authUser) {
    headers["X-Goog-AuthUser"] = auth.authUser;
  }
  if (auth.cookie) {
    headers.Cookie = auth.cookie;
  }
  if (auth.sapisid) {
    headers.Authorization = await makeSapisidHash(auth.sapisid, origin);
  }
  return headers;
}

function pageTokenCacheKey(auth: GeminiWebAuth, baseUrl: string): string {
  const cookieHash = auth.cookie
    ? new Bun.CryptoHasher("sha256").update(auth.cookie).digest("hex").slice(0, 16)
    : "anon";
  return `${normalizeGeminiWebBaseUrl(baseUrl)}|${auth.authUser ?? ""}|${cookieHash}`;
}

function decodeEscapedToken(raw: string): string {
  try {
    return JSON.parse(`"${raw.replace(/"/g, '\\"')}"`);
  } catch {
    return raw
      .replace(/\\u003d/gi, "=")
      .replace(/\\u0026/gi, "&")
      .replace(/\\u003c/gi, "<")
      .replace(/\\u003e/gi, ">");
  }
}

export function parseGeminiPageTokensFromHtml(html: string): GeminiWebPageTokens {
  const extract = (key: string): string | undefined => {
    const patterns = [
      new RegExp(`"${key}"\\s*:\\s*"([^"\\n]+)"`),
      new RegExp(`\\\\"${key}\\\\"\\s*:\\s*\\\\"([^"\\n]+)\\\\"`),
    ];
    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match?.[1]) return decodeEscapedToken(match[1]);
    }
    return undefined;
  };

  return {
    xsrfToken: extract("SNlM0e") ?? extract("thykhd"),
    geminiBl: extract("cfb2h"),
    pushId: extract("qKIAYe"),
    pctx: extract("Ylro7b"),
  };
}

export function invalidateGeminiWebPageTokens(
  auth: GeminiWebAuth,
  baseUrl = DEFAULT_GEMINI_WEB_BASE_URL,
): void {
  pageTokensCache.delete(pageTokenCacheKey(auth, baseUrl));
}

export async function getGeminiWebPageTokens(
  auth: GeminiWebAuth,
  baseUrl = DEFAULT_GEMINI_WEB_BASE_URL,
  opts: { forceRefresh?: boolean; signal?: AbortSignal; strict?: boolean } = {},
): Promise<GeminiWebPageTokens> {
  const normalizedBase = normalizeGeminiWebBaseUrl(baseUrl);
  const key = pageTokenCacheKey(auth, normalizedBase);
  const cached = pageTokensCache.get(key);
  if (!opts.forceRefresh && cached && Date.now() - cached.fetchedAt < PAGE_TOKENS_TTL_MS) {
    return cached.tokens;
  }

  const appUrl = `${normalizedBase}${accountPrefix(auth.authUser)}/app`;

  try {
    const headers: Record<string, string> = {
      "User-Agent": BROWSER_USER_AGENT,
      Accept: "text/html,application/xhtml+xml",
    };
    if (auth.cookie) headers.Cookie = auth.cookie;
    if (auth.sapisid) {
      headers.Authorization = await makeSapisidHash(
        auth.sapisid,
        new URL(normalizedBase).origin,
      );
    }

    const response = await fetch(appUrl, {
      method: "GET",
      headers,
      signal: opts.signal ?? AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new Error(`Gemini Web page returned HTTP ${response.status}`);
    }
    if (response.url && /accounts\.google\.com/i.test(response.url)) {
      throw new Error("Google cookies expired or redirected to sign-in");
    }
    const html = await response.text();
    const tokens = parseGeminiPageTokensFromHtml(html);
    pageTokensCache.set(key, { tokens, fetchedAt: Date.now() });
    return tokens;
  } catch (error) {
    if (opts.strict) throw error;
    return {};
  }
}

export async function geminiWebValidate(
  credential?: GeminiWebCredentialInput | null,
  baseUrl = DEFAULT_GEMINI_WEB_BASE_URL,
): Promise<{ anonymous: boolean; xsrfFound: boolean; geminiBl?: string }> {
  const normalizedBase = normalizeGeminiWebBaseUrl(baseUrl);
  await assertSafeRemoteUrl(normalizedBase);
  const auth = normalizeGeminiWebAuth(credential);
  if (auth.cookie && !auth.sapisid) {
    throw new GeminiWebCookieError(
      "Google cookie string is missing SAPISID. Export cookies from gemini.google.com.",
    );
  }
  const tokens = await getGeminiWebPageTokens(auth, normalizedBase, {
    forceRefresh: true,
    strict: true,
  });
  if (!auth.anonymous && !tokens.xsrfToken && !auth.xsrfToken) {
    throw new Error(
      "Could not extract SNlM0e XSRF token from gemini.google.com. Refresh Gemini Web and re-export your cookies.",
    );
  }
  return {
    anonymous: auth.anonymous,
    xsrfFound: Boolean(tokens.xsrfToken ?? auth.xsrfToken),
    geminiBl: tokens.geminiBl ?? auth.geminiBl,
  };
}

export async function fetchGeminiWebViewerStatus(
  auth: GeminiWebAuth,
  baseUrl = DEFAULT_GEMINI_WEB_BASE_URL,
  signal?: AbortSignal,
): Promise<GeminiWebViewerStatus | null> {
  const normalizedBase = normalizeGeminiWebBaseUrl(baseUrl);
  const prefix = accountPrefix(auth.authUser);
  const origin = new URL(normalizedBase).origin;

  try {
    const baseHeaders: Record<string, string> = {
      "User-Agent": BROWSER_USER_AGENT,
      Origin: origin,
      Referer: `${normalizedBase}${prefix}/app`,
    };
    if (auth.authUser) baseHeaders["X-Goog-AuthUser"] = auth.authUser;
    if (auth.cookie) baseHeaders.Cookie = auth.cookie;
    if (auth.sapisid) {
      baseHeaders.Authorization = await makeSapisidHash(auth.sapisid, origin);
    }

    let graphqlXsrf = "";
    if (auth.cookie) {
      const xsrfRes = await fetch(`${normalizedBase}${prefix}/_/BardChatUi/graphql/xsrfToken`, {
        method: "GET",
        headers: baseHeaders,
        signal: signal ?? AbortSignal.timeout(10_000),
      });
      if (xsrfRes.ok) {
        graphqlXsrf = (await xsrfRes.text()).trim();
      }
    }

    const res = await fetch(
      `${normalizedBase}${prefix}/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery`,
      {
        method: "POST",
        headers: {
          ...baseHeaders,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(graphqlXsrf ? { "X-Framework-XSRF-Token": graphqlXsrf } : {}),
        },
        body: JSON.stringify({
          querySignature: BOOTSTRAP_QUERY_SIGNATURE,
          variables: {},
        }),
        signal: signal ?? AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) return null;
    const payload = await res.json().catch(() => null);
    const first = Array.isArray(payload) ? payload[0] : payload;
    const status = first?.data?.viewer?.status;
    return status && typeof status === "object" ? (status as GeminiWebViewerStatus) : null;
  } catch {
    return null;
  }
}
