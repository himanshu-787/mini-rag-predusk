import crypto from "crypto";

/**
 * Lightweight, deterministic logger that emits structured JSON lines
 * with no secrets or API keys ever logged.
 */
export function logInfo(event: string, data: Record<string, unknown> = {}) {
  console.log(
    JSON.stringify({
      level: "info",
      event,
      ts: new Date().toISOString(),
      ...data,
    })
  );
}

export function logWarn(event: string, data: Record<string, unknown> = {}) {
  console.warn(
    JSON.stringify({
      level: "warn",
      event,
      ts: new Date().toISOString(),
      ...data,
    })
  );
}

export function logError(event: string, err: unknown, data: Record<string, unknown> = {}) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(
    JSON.stringify({
      level: "error",
      event,
      ts: new Date().toISOString(),
      error: message,
      ...data,
    })
  );
}

/**
 * Produces a deterministic UUID (v5-formatted from SHA-256) so repeated upserts
 * of the same document/chunk ID are strictly idempotent in Qdrant Cloud.
 */
export function deterministicUuid(seed: string): string {
  const hash = crypto.createHash("sha256").update(seed).digest("hex");
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "5" + hash.slice(13, 16),
    ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80)
      .toString(16)
      .padStart(2, "0") + hash.slice(18, 20),
    hash.slice(20, 32),
  ].join("-");
}

export function sha256Short(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}
