import crypto from "crypto";
import type { SyncPayload } from "./types";

const SYNC_TTL_SECONDS = 60 * 60 * 24; // 24 hours for 4-digit cross-device sync
const SHARE_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days for shareable homework/assignment links
const SYNC_KEY_PREFIX = "suichao:sync:";
const SHARE_KEY_PREFIX = "suichao:share:";

declare global {
  var __suichaoSyncMemory: Map<string, { payload: SyncPayload; expiresAt: number }> | undefined;
}

function getMemoryMap() {
  if (!globalThis.__suichaoSyncMemory) {
    globalThis.__suichaoSyncMemory = new Map();
  }
  return globalThis.__suichaoSyncMemory;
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

async function upstashFetch(path: string, init?: RequestInit) {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  const res = await fetch(`${cfg.url}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Upstash error ${res.status}`);
  }
  return res.json();
}

export function isValidSyncCode(code: string): boolean {
  return /^\d{4}$/.test(code);
}

export function isValidShareId(code: string): boolean {
  return /^[a-z0-9]{6,10}$/.test(code);
}

export function isValidLookupId(code: string): boolean {
  return isValidSyncCode(code) || isValidShareId(code);
}

export function generateSyncCode(): string {
  return String(1000 + Math.floor(Math.random() * 9000));
}

const SHARE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // unambiguous lowercase chars
export function generateShareId(len = 6): string {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += SHARE_ALPHABET[bytes[i] % SHARE_ALPHABET.length];
  }
  return out;
}

export function getSyncStorageMode(): "upstash" | "memory" {
  return getUpstashConfig() ? "upstash" : "memory";
}

function resolveKeyAndTtl(code: string, mode?: "sync" | "share") {
  const isShare = mode === "share" || isValidShareId(code);
  return {
    key: `${isShare ? SHARE_KEY_PREFIX : SYNC_KEY_PREFIX}${code}`,
    ttl: isShare ? SHARE_TTL_SECONDS : SYNC_TTL_SECONDS,
  };
}

export async function saveSyncPayload(payload: SyncPayload): Promise<{ ttlSeconds: number }> {
  const { key, ttl } = resolveKeyAndTtl(payload.code, payload.mode);
  const serialized = JSON.stringify(payload);

  if (getUpstashConfig()) {
    await upstashFetch(`/pipeline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([["SET", key, serialized, "EX", ttl]]),
    });
    return { ttlSeconds: ttl };
  }

  const mem = getMemoryMap();
  const now = Date.now();
  for (const [k, v] of mem.entries()) {
    if (v.expiresAt <= now) mem.delete(k);
  }
  mem.set(key, { payload, expiresAt: now + ttl * 1000 });
  return { ttlSeconds: ttl };
}

export async function loadSyncPayload(code: string): Promise<SyncPayload | null> {
  if (!isValidLookupId(code)) return null;
  const { key } = resolveKeyAndTtl(code);

  if (getUpstashConfig()) {
    const data = await upstashFetch(`/get/${encodeURIComponent(key)}`);
    const raw = data?.result;
    if (!raw || typeof raw !== "string") return null;
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === "string" ? (JSON.parse(parsed) as SyncPayload) : (parsed as SyncPayload);
    } catch {
      return null;
    }
  }

  const mem = getMemoryMap();
  const entry = mem.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    mem.delete(key);
    return null;
  }
  return entry.payload;
}
