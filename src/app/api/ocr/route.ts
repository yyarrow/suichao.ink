import { NextResponse } from "next/server";
import { cleanNoiseText, PRESET_DOCS } from "@/lib/constants";
import {
  checkRateLimit,
  getCachedOcrResult,
  getClientIp,
  getUtcDayStamp,
  hashImageContent,
  setCachedOcrResult,
  verifySameOrigin,
} from "@/lib/security";
import type { BuiltinFontKey, GridKey, OcrApiResponse } from "@/lib/types";

export const runtime = "nodejs";

// Client preprocesses photos to ~70-200KB grayscale JPEG; hard cap at 1.8MB base64 (~1.35MB binary)
const MAX_DATA_URL_LENGTH = 1_800_000;
const ALLOWED_MIME_PREFIXES = ["data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,"];

const OCR_SYSTEM_PROMPT = `你是「随抄帖」中文文稿识字引擎。只输出合法 JSON（禁止代码块与多余文字）：
{"title":"<=14字标题","rawText":"原图逐行识别全文","text":"去页码页眉噪点后的干净正文；同一自然段内的纸面自动折行请合并成同一行，仅在真正分段处用\\n分隔","recommendedGrid":"mi|tian|hui|shenlun","recommendedCols":12,"recommendedFont":"kaishu|xingkai|maoken"}`;

function sanitizeGrid(val: unknown): GridKey {
  if (val === "mi" || val === "tian" || val === "hui" || val === "shenlun") return val;
  return "mi";
}

function sanitizeFont(val: unknown): BuiltinFontKey {
  if (val === "kaishu" || val === "xingkai" || val === "maoken") return val;
  return "kaishu";
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  try {
    // 1. Same-origin verification to stop third-party hotlinking & curl scripts
    const originCheck = verifySameOrigin(req);
    if (!originCheck.ok) {
      return NextResponse.json({ error: "非法来源请求" }, { status: 403 });
    }

    // 2. Reject oversized requests before parsing JSON body
    const contentLength = Number(req.headers.get("content-length") || 0);
    if (contentLength > MAX_DATA_URL_LENGTH + 4096) {
      return NextResponse.json({ error: "图片体积过大，请重新拍摄或选择较小图片" }, { status: 413 });
    }

    // 3. Per-IP anti-abuse rate limits (burst + daily)
    const ip = getClientIp(req);
    const day = getUtcDayStamp();

    const [burstRl, ipDailyRl] = await Promise.all([
      checkRateLimit({ key: `ocr:burst:${ip}`, limit: 5, windowSeconds: 600 }),
      checkRateLimit({ key: `ocr:day:${day}:${ip}`, limit: 20, windowSeconds: 86400 }),
    ]);

    if (!burstRl.allowed) {
      return NextResponse.json(
        { error: "识字频率过高，请稍等几分钟再试" },
        { status: 429, headers: { "Retry-After": String(burstRl.retryAfterSeconds) } }
      );
    }
    if (!ipDailyRl.allowed) {
      return NextResponse.json(
        { error: "今日免费识字次数已达上限，可直接粘贴文字成帖或明天再试" },
        { status: 429, headers: { "Retry-After": String(ipDailyRl.retryAfterSeconds) } }
      );
    }

    const body = (await req.json()) as {
      imageDataUrl?: string;
      filename?: string;
    };

    const imageDataUrl = body?.imageDataUrl;
    if (
      !imageDataUrl ||
      typeof imageDataUrl !== "string" ||
      !ALLOWED_MIME_PREFIXES.some((p) => imageDataUrl.startsWith(p))
    ) {
      return NextResponse.json({ error: "请上传有效的 JPG / PNG / WebP 图片" }, { status: 400 });
    }
    if (imageDataUrl.length > MAX_DATA_URL_LENGTH) {
      return NextResponse.json({ error: "处理后的图片仍超过 1.3MB 限制，请裁切后再试" }, { status: 413 });
    }

    // 4. Content-hash deduplication cache (identical image returns instantly at $0 API cost)
    const imgHash = hashImageContent(imageDataUrl);
    const cached = await getCachedOcrResult<OcrApiResponse>(imgHash);
    if (cached) {
      return NextResponse.json(cached, {
        status: 200,
        headers: { "X-OCR-Cache": "HIT", "Cache-Control": "no-store" },
      });
    }

    const apiKey = process.env.OPENROUTER_API_KEY;
    const primaryModel = process.env.OPENROUTER_MODEL || "google/gemini-2.5-flash-lite";
    const fallbackModels = [
      primaryModel,
      "google/gemini-2.5-flash-lite",
      "google/gemini-3.5-flash-lite",
      "google/gemini-3.1-flash-lite",
    ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://suichao.warmbeing.com";

    // Graceful demo fallback when OPENROUTER_API_KEY is not yet configured
    if (!apiKey) {
      const sample = PRESET_DOCS[0];
      const fallbackResp: OcrApiResponse = {
        title: "实拍文稿（演示）",
        rawText: sample.rawWithNoise || sample.content,
        text: sample.content,
        recommendedGrid: sample.recommendedGrid || "mi",
        recommendedCols: sample.recommendedCols || 12,
        recommendedFont: sample.recommendedFont || "kaishu",
        fallback: true,
        notice: "尚未在 Vercel Environment Variables 配置 OPENROUTER_API_KEY，当前返回演示文本。",
      };
      return NextResponse.json(fallbackResp, { status: 200 });
    }

    // 5. Global daily hard circuit breaker (counts only actual upstream AI calls)
    const globalDailyLimit = Math.max(10, Number(process.env.OCR_DAILY_GLOBAL_LIMIT || 200));
    const globalRl = await checkRateLimit({
      key: `ocr:global:${day}`,
      limit: globalDailyLimit,
      windowSeconds: 86400,
    });
    if (!globalRl.allowed) {
      return NextResponse.json(
        { error: "今日全站识字额度已满，建议先使用「粘贴文稿」功能" },
        { status: 429, headers: { "Retry-After": String(globalRl.retryAfterSeconds) } }
      );
    }

    // 5. Tightly bounded upstream call (22s timeout, max_tokens=1400, temperature=0)
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 22_000);

    let upstream: Response;
    try {
      upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": siteUrl,
          "X-Title": "Suichao Copybook",
        },
        body: JSON.stringify({
          model: primaryModel,
          models: fallbackModels,
          temperature: 0,
          max_tokens: 1400,
          messages: [
            { role: "system", content: OCR_SYSTEM_PROMPT },
            {
              role: "user",
              content: [
                { type: "text", text: "识别图片中的中文文稿并按指定 JSON 返回。" },
                { type: "image_url", image_url: { url: imageDataUrl } },
              ],
            },
          ],
        }),
        signal: abort.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!upstream.ok) {
      const errSnippet = await upstream.text().catch(() => "");
      console.error("[/api/ocr] OpenRouter HTTP error:", upstream.status, errSnippet.slice(0, 240));
      return NextResponse.json(
        { error: `识字服务暂时繁忙（${upstream.status}），请稍后重试` },
        { status: 503 }
      );
    }

    const data = (await upstream.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content || "";
    const parsed = extractJsonObject(content);

    let resp: OcrApiResponse;
    if (parsed && typeof parsed.text === "string" && parsed.text.trim()) {
      const grid = sanitizeGrid(parsed.recommendedGrid);
      const rawCols = Number(parsed.recommendedCols);
      const cols = grid === "shenlun" ? 20 : [10, 12, 15, 20].includes(rawCols) ? rawCols : 12;
      const rawText =
        typeof parsed.rawText === "string" && parsed.rawText.trim()
          ? parsed.rawText.trim()
          : parsed.text.trim();

      resp = {
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title.trim().slice(0, 18)
            : parsed.text.trim().slice(0, 12),
        rawText,
        text: parsed.text.trim(),
        recommendedGrid: grid,
        recommendedCols: cols,
        recommendedFont: sanitizeFont(parsed.recommendedFont),
      };
    } else {
      const plain = content.replace(/^```[\s\S]*?\n|```$/g, "").trim();
      if (!plain) {
        return NextResponse.json({ error: "未能从图片中识别出文字，请换一张更清晰的照片" }, { status: 422 });
      }
      resp = {
        title: plain.slice(0, 12),
        rawText: plain,
        text: cleanNoiseText(plain) || plain,
        recommendedGrid: "mi",
        recommendedCols: 12,
        recommendedFont: "kaishu",
      };
    }

    await setCachedOcrResult(imgHash, resp, 86400);
    return NextResponse.json(resp, {
      status: 200,
      headers: { "X-OCR-Cache": "MISS", "Cache-Control": "no-store" },
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return NextResponse.json({ error: "识字超时，请拍清晰一点或稍后重试" }, { status: 504 });
    }
    console.error("[/api/ocr] unexpected error:", err);
    return NextResponse.json({ error: "识字请求处理失败，请重试" }, { status: 500 });
  }
}
