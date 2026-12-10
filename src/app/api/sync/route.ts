import { NextResponse } from "next/server";
import {
  generateSyncCode,
  getSyncStorageMode,
  isValidSyncCode,
  saveSyncPayload,
} from "@/lib/syncStore";
import type { BuiltinFontKey, GridKey, SyncPayload } from "@/lib/types";

export const runtime = "nodejs";

const MAX_CONTENT_LENGTH = 20000;

export async function POST(req: Request) {
  try {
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
      return NextResponse.json({ error: "单次传屏内容请控制在 20000 字以内" }, { status: 413 });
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
