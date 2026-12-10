import { NextResponse } from "next/server";
import { cleanNoiseText, PRESET_DOCS } from "@/lib/constants";
import type { BuiltinFontKey, GridKey, OcrApiResponse } from "@/lib/types";

export const runtime = "nodejs";

const MAX_DATA_URL_LENGTH = 8 * 1024 * 1024; // ~6MB binary base64 cap

const OCR_SYSTEM_PROMPT = `你是「随抄帖」专业中文文稿识字引擎，用于将用户拍摄的纸质文档、教案、申论材料、书页或板书转为适合练字抄写的干净中文纯文本。
请严格输出 JSON（不要输出 markdown 代码块围栏，也不要输出多余解释），字段如下：
{
  "title": "不超过14字的简洁标题",
  "rawText": "按原图逐段识别的完整文字（含页码/页眉）",
  "text": "清洗掉页码、页眉、页脚与噪点后的干净正文，按自然段用 \\n 分隔，保留中文标点",
  "recommendedGrid": "mi | tian | hui | shenlun（申论/议论文选 shenlun，其余优先 mi）",
  "recommendedCols": 12,
  "recommendedFont": "kaishu | xingkai | maoken"
}`;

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
    const body = (await req.json()) as {
      imageDataUrl?: string;
      filename?: string;
    };

    const imageDataUrl = body?.imageDataUrl;
    if (!imageDataUrl || typeof imageDataUrl !== "string" || !imageDataUrl.startsWith("data:image/")) {
      return NextResponse.json({ error: "请上传有效的图片文件" }, { status: 400 });
    }
    if (imageDataUrl.length > MAX_DATA_URL_LENGTH) {
      return NextResponse.json({ error: "图片体积过大，请控制在 6MB 以内" }, { status: 413 });
    }

    const apiKey = process.env.OPENROUTER_API_KEY;
    const model = process.env.OPENROUTER_MODEL || "google/gemini-2.5-flash";
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://suichao.warmbeing.com";

    // Graceful fallback before OPENROUTER_API_KEY is configured in env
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
        notice: "尚未配置 OPENROUTER_API_KEY，当前返回演示文本；配置后即可真实识图。",
      };
      return NextResponse.json(fallbackResp, { status: 200 });
    }

    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": siteUrl,
        "X-Title": "Suichao Copybook",
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 2400,
        messages: [
          { role: "system", content: OCR_SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "请精准识别图片中的中文文稿，按要求的 JSON 格式返回标题、原文、清洗后的正文及推荐字格。",
              },
              {
                type: "image_url",
                image_url: { url: imageDataUrl },
              },
            ],
          },
        ],
      }),
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => "");
      console.error("[/api/ocr] OpenRouter error:", upstream.status, errText.slice(0, 200));
      return NextResponse.json(
        { error: `识字服务暂时不可用（${upstream.status}），请稍后重试` },
        { status: 502 }
      );
    }

    const data = (await upstream.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content || "";
    const parsed = extractJsonObject(content);

    if (parsed && typeof parsed.text === "string" && parsed.text.trim()) {
      const grid = sanitizeGrid(parsed.recommendedGrid);
      const rawCols = Number(parsed.recommendedCols);
      const cols = grid === "shenlun" ? 20 : [10, 12, 15, 20].includes(rawCols) ? rawCols : 12;
      const rawText = typeof parsed.rawText === "string" && parsed.rawText.trim()
        ? parsed.rawText.trim()
        : parsed.text.trim();

      const resp: OcrApiResponse = {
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
      return NextResponse.json(resp, { status: 200 });
    }

    // Plain-text safety fallback if model ignored JSON instruction
    const plain = content.replace(/^```[\s\S]*?\n|```$/g, "").trim();
    if (!plain) {
      return NextResponse.json({ error: "未能从图片中识别出文字，请换一张更清晰的照片" }, { status: 422 });
    }

    const resp: OcrApiResponse = {
      title: plain.slice(0, 12),
      rawText: plain,
      text: cleanNoiseText(plain) || plain,
      recommendedGrid: "mi",
      recommendedCols: 12,
      recommendedFont: "kaishu",
    };
    return NextResponse.json(resp, { status: 200 });
  } catch (err) {
    console.error("[/api/ocr] unexpected error:", err);
    return NextResponse.json({ error: "识字请求处理失败，请重试" }, { status: 500 });
  }
}
