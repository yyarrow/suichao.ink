import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp, verifySameOrigin } from "@/lib/security";
import { isValidLookupId, isValidShareId, loadSyncPayload } from "@/lib/syncStore";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const originCheck = verifySameOrigin(req);
    if (!originCheck.ok) {
      return NextResponse.json({ error: "非法来源请求" }, { status: 403 });
    }

    const { code } = await context.params;
    const normalized = (code || "").trim().toLowerCase();
    if (!isValidLookupId(normalized)) {
      return NextResponse.json({ error: "无效的分享码或链接标识" }, { status: 400 });
    }

    const ip = getClientIp(req);
    const isShare = isValidShareId(normalized);
    // Stricter rate limit for 4-digit sync codes to block enumeration; generous for 6-char share links
    const lookupRl = await checkRateLimit({
      key: isShare ? `share:get:${ip}` : `sync:get:${ip}`,
      limit: isShare ? 40 : 15,
      windowSeconds: 600,
    });
    if (!lookupRl.allowed) {
      return NextResponse.json(
        { error: "访问过于频繁，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(lookupRl.retryAfterSeconds) } }
      );
    }

    const payload = await loadSyncPayload(normalized);
    if (!payload) {
      return NextResponse.json(
        {
          error: isShare
            ? "该分享字帖链接不存在或已超过 7 天有效期"
            : "未找到该传屏码对应的文稿，或已超过 24 小时过期",
        },
        { status: 404 }
      );
    }

    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[/api/sync/[code]] GET error:", err);
    return NextResponse.json({ error: "获取分享文稿失败" }, { status: 500 });
  }
}
