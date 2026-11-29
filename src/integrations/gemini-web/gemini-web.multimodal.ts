import { assertSafeRemoteUrl } from "../../services/ssrf";
import {
  getGeminiWebPageTokens,
  makeSapisidHash,
  normalizeGeminiWebBaseUrl,
} from "./gemini-web.auth";
import type { GeminiWebAuth, GeminiWebImageRef } from "./gemini-web.types";

const SCOTTY_UPLOAD_URL = "https://content-push.googleapis.com/upload/";
const DEFAULT_PUSH_ID = "feeds/mcudyrk2a4khkz";
const DEFAULT_PCTX = "CgcSBWjK7pYx";
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

export function detectImageMime(
  bytes: Uint8Array,
  fallback = "image/png",
): string {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return fallback;
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const header6 = new TextDecoder().decode(bytes.subarray(0, 6));
  if (header6 === "GIF87a" || header6 === "GIF89a") return "image/gif";
  if (
    bytes.byteLength >= 12 &&
    new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" &&
    new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return "image/tiff";
  }
  if (
    bytes.byteLength >= 12 &&
    new TextDecoder().decode(bytes.subarray(4, 8)) === "ftyp"
  ) {
    const brand = new TextDecoder().decode(bytes.subarray(8, 12));
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (brand === "heic" || brand === "heix" || brand === "hevc" || brand === "hevx") {
      return "image/heic";
    }
  }
  return fallback;
}

export async function fetchImageBytes(
  url: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported image URL scheme: ${parsed.protocol}`);
  }
  await assertSafeRemoteUrl(url);
  const response = await fetch(url, {
    headers: { "User-Agent": BROWSER_USER_AGENT },
    signal: signal ?? AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Image fetch failed (${response.status})`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export async function uploadImage(
  imageBytes: Uint8Array,
  mimeType: string,
  auth: GeminiWebAuth,
  baseUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const normalizedBase = normalizeGeminiWebBaseUrl(baseUrl);
  const tokens = await getGeminiWebPageTokens(auth, normalizedBase, { signal });
  const pushId = tokens.pushId ?? DEFAULT_PUSH_ID;
  const pctx = tokens.pctx ?? DEFAULT_PCTX;

  const startHeaders: Record<string, string> = {
    "Push-ID": pushId,
    "X-Tenant-Id": "bard-storage",
    "X-Client-Pctx": pctx,
    "X-Goog-Upload-Header-Content-Length": String(imageBytes.byteLength),
    "X-Goog-Upload-Header-Content-Type": mimeType,
    "X-Goog-Upload-Protocol": "resumable",
    "X-Goog-Upload-Command": "start",
    "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
    "User-Agent": BROWSER_USER_AGENT,
  };
  if (auth.cookie) startHeaders.Cookie = auth.cookie;
  if (auth.sapisid) {
    startHeaders.Authorization = await makeSapisidHash(
      auth.sapisid,
      new URL(normalizedBase).origin,
    );
  }

  const startResponse = await fetch(SCOTTY_UPLOAD_URL, {
    method: "POST",
    headers: startHeaders,
    body: new Uint8Array(),
    signal: signal ?? AbortSignal.timeout(30_000),
  });
  if (!startResponse.ok) {
    throw new Error(`Scotty upload initiation failed (${startResponse.status})`);
  }

  const uploadUrl = startResponse.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new Error("Scotty upload response missing X-Goog-Upload-URL header");
  }

  const uploadResponse = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "X-Goog-Upload-Command": "upload, finalize",
      "X-Goog-Upload-Offset": "0",
      "Content-Type": "application/octet-stream",
      "User-Agent": BROWSER_USER_AGENT,
    },
    body: Buffer.from(imageBytes),
    signal: signal ?? AbortSignal.timeout(60_000),
  });
  if (!uploadResponse.ok) {
    throw new Error(`Scotty image upload failed (${uploadResponse.status})`);
  }

  const fileRef = (await uploadResponse.text()).trim();
  if (!fileRef || !fileRef.startsWith("/")) {
    throw new Error(`Invalid Scotty file reference: ${fileRef.slice(0, 100)}`);
  }
  return fileRef;
}

export async function uploadImages(
  images: GeminiWebImageRef[],
  auth: GeminiWebAuth,
  baseUrl: string,
  signal?: AbortSignal,
): Promise<string[] | undefined> {
  if (!images.length) return undefined;
  const refs: string[] = [];
  for (const item of images) {
    const bytes =
      typeof item.data === "string"
        ? await fetchImageBytes(item.data, signal)
        : item.data;
    if (!bytes.byteLength) {
      throw new Error("Image fetch returned empty data");
    }
    const mimeType = detectImageMime(bytes, item.mimeType || "image/png");
    const ref = await uploadImage(bytes, mimeType, auth, baseUrl, signal);
    refs.push(ref);
  }
  return refs.length ? refs : undefined;
}
