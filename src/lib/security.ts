import crypto from "crypto";

interface MemoryBucket {
  count: number;
  resetAt: number;
}

declare global {
  var __suichaoRateMemory: Map<string, MemoryBucket> | undefined;
  var __suichaoOcrCache: Map<string, { value: string; expiresAt: number }> | undefined;
}

function getRateMemory() {
  if (!globalThis.__suichaoRateMemory) {
    globalThis.__suichaoRateMemory = new Map();
  }
  return globalThis.__suichaoRateMemory;
}

function getOcrCacheMemory() {
  if (!globalThis.__suichaoOcrCache) {
    globalThis.__suichaoOcrCache = new Map();
  }
  return globalThis.__suichaoOcrCache;
}

function getUpstashConfig() {
  const url = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ""
  ).replace(/\/$/, "");
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    "";
  if (!url || !token) return null;
  return { url, token };
}

async function upstashPipeline(commands: Array<Array<string | number>>) {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Upstash error ${res.status}`);
  return (await res.json()) as Array<{ result?: unknown }>;
}

/**
 * Extracts client IP safely, preferring Cloudflare's verified edge header when proxied.
 */
export function getClientIp(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip");
  if (cfIp && cfIp.trim()) return cfIp.trim();

  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = req.headers.get("x-real-ip");
  if (realIp && realIp.trim()) return realIp.trim();

  return "unknown";
}

/**
 * Blocks cross-site script / hotlink abuse by verifying Origin/Referer and Sec-Fetch-Site.
 */
export function verifySameOrigin(req: Request): { ok: boolean; reason?: string } {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "same-site" && secFetchSite !== "none") {
    return { ok: false, reason: "Cross-site request blocked" };
  }

  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  const sourceHeader = origin || referer;

  if (!sourceHeader) {
    // Allow local dev / server-side health checks without Origin only on localhost
    if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) {
      return { ok: true };
    }
    return { ok: false, reason: "Missing Origin header" };
  }

  try {
    const parsed = new URL(sourceHeader);
    const sourceHost = parsed.host.toLowerCase();
    if (sourceHost === host) return { ok: true };

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
    if (siteUrl) {
      const allowedHost = new URL(siteUrl).host.toLowerCase();
      if (sourceHost === allowedHost) return { ok: true };
    }

    if (
      sourceHost === "suichao.warmbeing.com" ||
      sourceHost.endsWith(".vercel.app") ||
      sourceHost.startsWith("localhost:") ||
      sourceHost.startsWith("127.0.0.1:")
    ) {
      return { ok: true };
    }

    return { ok: false, reason: "Origin not allowed" };
  } catch {
    return { ok: false, reason: "Malformed Origin header" };
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window distributed rate limiter backed by Upstash Redis REST (with local in-memory fallback).
 */
export async function checkRateLimit(opts: {
  key: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const { key, limit, windowSeconds } = opts;
  const fullKey = `suichao:rl:${key}`;

  try {
    if (getUpstashConfig()) {
      const res = await upstashPipeline([
        ["INCR", fullKey],
        ["TTL", fullKey],
      ]);
      const count = Number(res?.[0]?.result ?? 1);
      let ttl = Number(res?.[1]?.result ?? -1);
      if (count === 1 || ttl < 0) {
        await upstashPipeline([["EXPIRE", fullKey, windowSeconds]]);
        ttl = windowSeconds;
      }
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        retryAfterSeconds: Math.max(1, ttl),
      };
    }
  } catch (err) {
    console.warn("[security] Upstash rate-limit fallback to memory:", err);
  }

  const mem = getRateMemory();
  const now = Date.now();
  const existing = mem.get(fullKey);
  if (!existing || existing.resetAt <= now) {
    // Opportunistic prune to keep memory bounded
    if (mem.size > 2000) {
      for (const [k, v] of mem.entries()) {
        if (v.resetAt <= now) mem.delete(k);
      }
    }
    mem.set(fullKey, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSeconds: windowSeconds };
  }

  existing.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  return {
    allowed: existing.count <= limit,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds,
  };
}

export function hashImageContent(dataUrl: string): string {
  return crypto.createHash("sha256").update(dataUrl).digest("hex").slice(0, 32);
}

export async function getCachedOcrResult<T>(hash: string): Promise<T | null> {
  const key = `suichao:ocr-cache:${hash}`;
  try {
    if (getUpstashConfig()) {
      const cfg = getUpstashConfig()!;
      const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${cfg.token}` },
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: string | null };
        if (data.result) return JSON.parse(data.result) as T;
      }
      return null;
    }
  } catch {
    // Fall back silently
  }

  const mem = getOcrCacheMemory();
  const entry = mem.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    mem.delete(key);
    return null;
  }
  try {
    return JSON.parse(entry.value) as T;
  } catch {
    return null;
  }
}

export async function setCachedOcrResult(hash: string, value: unknown, ttlSeconds = 86400): Promise<void> {
  const key = `suichao:ocr-cache:${hash}`;
  const serialized = JSON.stringify(value);
  try {
    if (getUpstashConfig()) {
      await upstashPipeline([["SET", key, serialized, "EX", ttlSeconds]]);
      return;
    }
  } catch {
    // Fall back silently
  }

  const mem = getOcrCacheMemory();
  if (mem.size > 300) {
    const firstKey = mem.keys().next().value;
    if (firstKey) mem.delete(firstKey);
  }
  mem.set(key, { value: serialized, expiresAt: Date.now() + ttlSeconds * 1000 });
}

export function getUtcDayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}
