import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp, verifySameOrigin } from "@/lib/security";
import { isValidSyncCode, loadSyncPayload } from "@/lib/syncStore";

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

    // Strict lookup rate limit to prevent brute-forcing 4-digit sync codes
    const ip = getClientIp(req);
    const lookupRl = await checkRateLimit({
      key: `sync:get:${ip}`,
      limit: 15,
      windowSeconds: 600,
    });
    if (!lookupRl.allowed) {
      return NextResponse.json(
        { error: "查询次数过多，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(lookupRl.retryAfterSeconds) } }
      );
    }

    const { code } = await context.params;
    if (!isValidSyncCode(code)) {
      return NextResponse.json({ error: "请输入 4 位数字传屏码" }, { status: 400 });
    }

    const payload = await loadSyncPayload(code);
    if (!payload) {
      return NextResponse.json(
        { error: "未找到该传屏码对应的文稿，或已超过 24 小时过期" },
        { status: 404 }
      );
    }

    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[/api/sync/[code]] GET error:", err);
    return NextResponse.json({ error: "拉取传屏文稿失败" }, { status: 500 });
  }
}
