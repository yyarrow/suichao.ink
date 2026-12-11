import JSZip from "jszip";
import { cleanNoiseText } from "./constants";
import type { BuiltinFontKey, GridKey } from "./types";

export interface ParsedTextDocument {
  kind: "text";
  category: string;
  title: string;
  rawText: string;
  cleanText: string;
  recommendedGrid: GridKey;
  recommendedCols: number;
  recommendedFont: BuiltinFontKey;
  notice?: string;
}

export interface ScannedPdfDocument {
  kind: "scanned-pdf";
  title: string;
  pageCount: number;
  file: File;
}

export type LocalParseResult = ParsedTextDocument | ScannedPdfDocument;

function baseFilename(name: string): string {
  return name.replace(/\.[^.]+$/, "").trim().slice(0, 20) || "导入文稿";
}

function stripMarkdownSyntax(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

function recommendForText(text: string): {
  recommendedGrid: GridKey;
  recommendedCols: number;
  recommendedFont: BuiltinFontKey;
} {
  const len = text.replace(/\s+/g, "").length;
  if (len >= 260) {
    return { recommendedGrid: "shenlun", recommendedCols: 20, recommendedFont: "xingkai" };
  }
  return { recommendedGrid: "mi", recommendedCols: 12, recommendedFont: "kaishu" };
}

async function decodeTextFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(buf);
    } catch {
      return new TextDecoder("utf-8").decode(buf);
    }
  }
}

async function parseDocxFile(file: File): Promise<ParsedTextDocument> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const xmlFile = zip.file("word/document.xml");
  if (!xmlFile) {
    throw new Error("未在 .docx 中找到正文内容，请确认文件未损坏或未加密");
  }

  const xmlStr = await xmlFile.async("string");
  const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
  const paragraphs: string[] = [];

  // Iterate all <w:p> nodes cleanly regardless of XML namespace prefix handling
  const pNodes = doc.getElementsByTagNameNS("*", "p");
  for (let i = 0; i < pNodes.length; i++) {
    const p = pNodes[i];
    const tNodes = p.getElementsByTagNameNS("*", "t");
    let line = "";
    for (let j = 0; j < tNodes.length; j++) {
      line += tNodes[j].textContent || "";
    }
    const cleaned = line.replace(/\s+/g, " ").trim();
    if (cleaned) paragraphs.push(cleaned);
  }

  const rawText = paragraphs.join("\n").slice(0, 15000);
  if (!rawText) {
    throw new Error("该 Word 文档中没有提取到可复制文字");
  }
  const cleanText = cleanNoiseText(rawText) || rawText;
  return {
    kind: "text",
    category: "Word",
    title: baseFilename(file.name),
    rawText,
    cleanText,
    ...recommendForText(cleanText),
  };
}

interface PdfTextItem {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  if (typeof window !== "undefined") {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }
  return pdfjs;
}

async function parsePdfFile(file: File): Promise<LocalParseResult> {
  const pdfjs = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;

  const pageCount = pdf.numPages;
  const maxPagesToExtract = Math.min(pageCount, 8);
  const pageParagraphs: string[] = [];

  for (let pageNum = 1; pageNum <= maxPagesToExtract; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items = content.items as PdfTextItem[];

    const lines: string[] = [];
    let currentLine = "";
    let lastY: number | null = null;

    for (const item of items) {
      const text = item.str || "";
      const y = Array.isArray(item.transform) ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = text;
      } else {
        currentLine += text;
      }
      if (item.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = "";
        lastY = null;
      } else if (y !== null) {
        lastY = y;
      }
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    // Merge soft visual wraps inside paragraphs (keep line break after sentence-ending punctuation or short headings)
    const merged: string[] = [];
    for (const ln of lines) {
      if (merged.length === 0) {
        merged.push(ln);
        continue;
      }
      const prev = merged[merged.length - 1];
      const endsParagraph = /[。！？：；…"”]$/.test(prev) || prev.length <= 16;
      if (endsParagraph) {
        merged.push(ln);
      } else {
        merged[merged.length - 1] = `${prev}${ln}`;
      }
    }
    if (merged.length > 0) {
      pageParagraphs.push(...merged);
    }
  }

  const rawText = pageParagraphs.join("\n").slice(0, 15000);
  const validCount = rawText.replace(/\s+/g, "").length;

  // If almost no selectable text layer exists, treat as a scanned image PDF
  if (validCount < 16) {
    return {
      kind: "scanned-pdf",
      title: baseFilename(file.name),
      pageCount,
      file,
    };
  }

  const cleanText = cleanNoiseText(rawText) || rawText;
  return {
    kind: "text",
    category: "PDF",
    title: baseFilename(file.name),
    rawText,
    cleanText,
    ...recommendForText(cleanText),
    notice:
      pageCount > maxPagesToExtract
        ? `共 ${pageCount} 页，已本地提取前 ${maxPagesToExtract} 页文字（零 AI 费用）。`
        : `共 ${pageCount} 页，已本地提取正文（零 AI 费用）。`,
  };
}

/**
 * Renders a specific page (1-indexed) of a scanned PDF into a crisp JPEG File
 * ready for our existing grayscale compression + /api/ocr pipeline.
 */
export async function renderPdfPageToImageFile(file: File, pageNumber: number): Promise<File> {
  const pdfjs = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const safePage = Math.max(1, Math.min(pageNumber, pdf.numPages));
  const page = await pdf.getPage(safePage);

  const baseViewport = page.getViewport({ scale: 1 });
  const targetScale = Math.min(2.2, 1400 / Math.max(baseViewport.width, baseViewport.height));
  const viewport = page.getViewport({ scale: Math.max(1, targetScale) });

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.85)
  );
  if (!blob) throw new Error("PDF 页面渲染失败");

  return new File([blob], `${baseFilename(file.name)}-第${safePage}页.jpg`, {
    type: "image/jpeg",
  });
}

export function detectFileKind(file: File): "image" | "pdf" | "docx" | "doc" | "txt" | "unknown" {
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  if (type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|bmp)$/.test(name)) return "image";
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  ) {
    return "docx";
  }
  if (type === "application/msword" || name.endsWith(".doc")) return "doc";
  if (type.startsWith("text/") || /\.(txt|md|markdown)$/.test(name)) return "txt";
  return "unknown";
}

export async function parseLocalDocumentFile(file: File): Promise<LocalParseResult> {
  const kind = detectFileKind(file);
  if (kind === "doc") {
    throw new Error("暂不支持旧版二进制 .doc，请另存为 .docx / .pdf 或复制文字后粘贴");
  }
  if (kind === "docx") {
    return parseDocxFile(file);
  }
  if (kind === "pdf") {
    return parsePdfFile(file);
  }
  if (kind === "txt") {
    const raw = (await decodeTextFile(file)).slice(0, 15000);
    const isMd = /\.(md|markdown)$/i.test(file.name);
    const clean = isMd ? stripMarkdownSyntax(raw) : cleanNoiseText(raw) || raw.trim();
    if (!clean) throw new Error("该文本文件为空");
    return {
      kind: "text",
      category: isMd ? "文档" : "TXT",
      title: baseFilename(file.name),
      rawText: raw,
      cleanText: clean,
      ...recommendForText(clean),
    };
  }
  throw new Error("支持图片（JPG/PNG/WebP/HEIC）、PDF、Word（.docx）和 TXT / Markdown");
}

export function extractSingleUrl(text: string): string | null {
  const trimmed = (text || "").trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}
