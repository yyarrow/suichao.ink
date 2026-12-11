import { NextResponse } from "next/server";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import {
  assertSafePublicUrl,
  checkRateLimit,
  getCachedJson,
  getClientIp,
  getUtcDayStamp,
  hashImageContent,
  setCachedJson,
  verifySameOrigin,
} from "@/lib/security";
import type { FetchUrlResponse } from "@/lib/types";

export const runtime = "nodejs";

const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2MB cap
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 10_000;

async function safeFetchPublicHtml(initialUrl: string): Promise<{ finalUrl: URL; buffer: Uint8Array; contentType: string }> {
  let currentUrl = await assertSafePublicUrl(initialUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);

    let res: Response;
    try {
      res = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.5",
        },
        signal: abort.signal,
        cache: "no-store",
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("网页重定向无效");
      if (hop === MAX_REDIRECTS) throw new Error("网页重定向次数过多");
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(nextUrl);
      continue;
    }

    if (!res.ok) {
      throw new Error(`目标网页返回状态 ${res.status}，可能开启了访问限制，建议复制正文粘贴`);
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("text/plain") &&
      !contentType.includes("application/xhtml")
    ) {
      throw new Error("该链接不是网页文章（如图片或下载文件），请直接拖入文件或复制文字");
    }

    const cl = Number(res.headers.get("content-length") || 0);
    if (cl > MAX_HTML_BYTES) {
      throw new Error("目标网页体积过大，请复制正文后粘贴");
    }

    const reader = res.body?.getReader();
    if (!reader) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > MAX_HTML_BYTES) throw new Error("目标网页体积过大，请复制正文后粘贴");
      return { finalUrl: currentUrl, buffer: new Uint8Array(ab), contentType };
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_HTML_BYTES) {
          await reader.cancel();
          throw new Error("目标网页体积过大，请复制正文后粘贴");
        }
        chunks.push(value);
      }
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return { finalUrl: currentUrl, buffer: merged, contentType };
  }

  throw new Error("网页请求失败");
}

function decodeHtmlBuffer(buffer: Uint8Array, contentType: string): string {
  const ctMatch = contentType.match(/charset=([a-z0-9_-]+)/i);
  let charset = ctMatch?.[1]?.toLowerCase() || "";

  if (!charset) {
    const headPreview = new TextDecoder("latin1").decode(buffer.slice(0, 2048));
    const metaMatch = headPreview.match(/charset=["']?\s*([a-z0-9_-]+)/i);
    charset = metaMatch?.[1]?.toLowerCase() || "utf-8";
  }

  if (charset === "gb2312" || charset === "gbk" || charset === "gb18030") {
    try {
      return new TextDecoder("gb18030").decode(buffer);
    } catch {
      return new TextDecoder("utf-8").decode(buffer);
    }
  }
  return new TextDecoder("utf-8").decode(buffer);
}

function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .slice(0, 12000);
}

export async function POST(req: Request) {
  try {
    const originCheck = verifySameOrigin(req);
    if (!originCheck.ok) {
      return NextResponse.json({ error: "非法来源请求" }, { status: 403 });
    }

    const ip = getClientIp(req);
    const day = getUtcDayStamp();
    const [burstRl, dailyRl] = await Promise.all([
      checkRateLimit({ key: `url:burst:${ip}`, limit: 15, windowSeconds: 600 }),
      checkRateLimit({ key: `url:day:${day}:${ip}`, limit: 60, windowSeconds: 86400 }),
    ]);

    if (!burstRl.allowed || !dailyRl.allowed) {
      const retry = !burstRl.allowed ? burstRl.retryAfterSeconds : dailyRl.retryAfterSeconds;
      return NextResponse.json(
        { error: "网页提取频率过高，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(retry) } }
      );
    }

    const body = (await req.json()) as { url?: string };
    const rawUrl = (body?.url || "").trim();
    if (!rawUrl || rawUrl.length > 1000) {
      return NextResponse.json({ error: "请输入有效的网页链接" }, { status: 400 });
    }

    const urlHash = `url:${hashImageContent(rawUrl)}`;
    const cached = await getCachedJson<FetchUrlResponse>(urlHash);
    if (cached) {
      return NextResponse.json(cached, {
        status: 200,
        headers: { "X-URL-Cache": "HIT", "Cache-Control": "no-store" },
      });
    }

    const { finalUrl, buffer, contentType } = await safeFetchPublicHtml(rawUrl);
    const decoded = decodeHtmlBuffer(buffer, contentType);

    let title = "";
    let cleanText = "";

    if (contentType.includes("text/plain")) {
      cleanText = normalizeExtractedText(decoded);
      title = cleanText.split("\n")[0]?.slice(0, 18) || finalUrl.hostname;
    } else {
      const { document } = parseHTML(decoded);
      // Remove script/style/nav clutter before Readability
      document.querySelectorAll("script, style, noscript, iframe, svg").forEach((el) => el.remove());

      // WeChat Official Account pages keep clean content in #js_content & #activity-name
      const wxTitle = document.querySelector("#activity-name")?.textContent?.trim();
      const wxBody = document.querySelector("#js_content")?.textContent;
      if (wxBody && wxBody.trim().length > 40) {
        title = (wxTitle || document.title || "").trim();
        cleanText = normalizeExtractedText(wxBody);
      } else {
        const reader = new Readability(document as unknown as Document);
        const article = reader.parse();
        title = (article?.title || document.title || "").trim();
        cleanText = normalizeExtractedText(article?.textContent || document.body?.textContent || "");
      }
    }

    if (!cleanText || cleanText.length < 15) {
      return NextResponse.json(
        { error: "该网页需要登录或开启了反爬验证，未能提取到正文，请直接复制文章内容粘贴" },
        { status: 422 }
      );
    }

    const isLongEssay = cleanText.length >= 260;
    const resp: FetchUrlResponse = {
      title: (title || cleanText.slice(0, 14)).replace(/\s+/g, " ").slice(0, 22),
      text: cleanText,
      sourceHost: finalUrl.hostname,
      recommendedGrid: isLongEssay ? "shenlun" : "mi",
      recommendedCols: isLongEssay ? 20 : 12,
      recommendedFont: isLongEssay ? "xingkai" : "kaishu",
    };

    await setCachedJson(urlHash, resp, 3600);
    return NextResponse.json(resp, {
      status: 200,
      headers: { "X-URL-Cache": "MISS", "Cache-Control": "no-store" },
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return NextResponse.json({ error: "抓取网页超时，目标站点响应过慢，建议复制正文粘贴" }, { status: 504 });
    }
    const msg = err instanceof Error ? err.message : "网页提取失败，请检查链接或直接复制正文粘贴";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
