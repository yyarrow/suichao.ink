import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp, getUtcDayStamp, verifySameOrigin } from "@/lib/security";
import {
  generateSyncCode,
  getSyncStorageMode,
  isValidSyncCode,
  saveSyncPayload,
} from "@/lib/syncStore";
import type { BuiltinFontKey, GridKey, SyncPayload } from "@/lib/types";

export const runtime = "nodejs";

const MAX_CONTENT_LENGTH = 15000;

export async function POST(req: Request) {
  try {
    const originCheck = verifySameOrigin(req);
    if (!originCheck.ok) {
      return NextResponse.json({ error: "非法来源请求" }, { status: 403 });
    }

    const contentLength = Number(req.headers.get("content-length") || 0);
    if (contentLength > 64_000) {
      return NextResponse.json({ error: "传屏数据体积超出限制" }, { status: 413 });
    }

    const ip = getClientIp(req);
    const day = getUtcDayStamp();
    const [burstRl, dailyRl] = await Promise.all([
      checkRateLimit({ key: `sync:post:burst:${ip}`, limit: 15, windowSeconds: 600 }),
      checkRateLimit({ key: `sync:post:day:${day}:${ip}`, limit: 80, windowSeconds: 86400 }),
    ]);
    if (!burstRl.allowed || !dailyRl.allowed) {
      const retry = !burstRl.allowed ? burstRl.retryAfterSeconds : dailyRl.retryAfterSeconds;
      return NextResponse.json(
        { error: "传屏操作过于频繁，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(retry) } }
      );
    }

    const body = (await req.json()) as {
      code?: string;
      title?: string;
      content?: string;
      category?: string;
      grid?: GridKey;
      cols?: number;
      font?: BuiltinFontKey;
      indent?: boolean;
    };

    const content = (body?.content || "").trim();
    if (!content) {
      return NextResponse.json({ error: "传屏文稿内容不能为空" }, { status: 400 });
    }
    if (content.length > MAX_CONTENT_LENGTH) {
      return NextResponse.json({ error: "单次传屏内容请控制在 15000 字以内" }, { status: 413 });
    }

    const code =
      body.code && isValidSyncCode(String(body.code))
        ? String(body.code)
        : generateSyncCode();

    const payload: SyncPayload = {
      code,
      title: (body.title || "").trim().slice(0, 24) || content.slice(0, 12),
      content,
      category: (body.category || "传屏").slice(0, 8),
      grid: body.grid,
      cols: body.cols,
      font: body.font,
      indent: body.indent !== undefined ? Boolean(body.indent) : true,
      createdAt: Date.now(),
    };

    await saveSyncPayload(payload);

    return NextResponse.json({
      code,
      storage: getSyncStorageMode(),
      expiresInSeconds: 86400,
    });
  } catch (err) {
    console.error("[/api/sync] POST error:", err);
    return NextResponse.json({ error: "传屏保存失败，请稍后重试" }, { status: 500 });
  }
}
