"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  BRAND,
  CHAR_GUIDES,
  cleanNoiseText,
  countValidChars,
  FONT_CONFIG,
  GRID_LABELS,
  PHONE_PUSH_SAMPLE,
  PRESET_DOCS,
  PUNCT_REGEX,
  THEME_CONFIG,
} from "@/lib/constants";
import {
  detectFileKind,
  extractSingleUrl,
  parseLocalDocumentFile,
  renderPdfPageToImageFile,
  type ScannedPdfDocument,
} from "@/lib/docParser";
import { compressImageForOcr } from "@/lib/imageCompress";
import { createPageCurlController, type PageCurlController } from "@/lib/pageCurl";
import { mountRainRipples } from "@/lib/rainRipples";
import {
  getOrCreateDeskSyncCode,
  loadStoredDocs,
  loadStoredPrefs,
  saveStoredDocs,
  saveStoredPrefs,
} from "@/lib/storage";
import type {
  BuiltinFontKey,
  CopybookDoc,
  FetchUrlResponse,
  FontKey,
  GridKey,
  GridStrength,
  OcrApiResponse,
  RowsPerPageSetting,
  SyncPayload,
  ThemeKey,
} from "@/lib/types";

type MenuId = "doc" | "theme" | "font" | "grid" | "cols" | "rows" | "more" | null;
type InputModalMode = "paste" | "scanning" | "result" | "scanned-pdf" | null;
type ShareTab = "link" | "sync";

interface CharSlot {
  index: number;
  char: string;
  rowIdx: number;
  isPunct: boolean;
}

interface PendingOcrState {
  category: string;
  title: string;
  rawText: string;
  cleanText: string;
  recommendedGrid: GridKey;
  recommendedCols: number;
  recommendedFont: BuiltinFontKey;
  uploadedUrl: string | null;
  notice?: string;
}

const FONT_SAMPLE_TEXT = "永大道至简反复朗读教学目标空山新雨后所爱皆可临";

function GuideSVG({ gridType }: { gridType: GridKey }) {
  if (gridType === "shenlun") return null;
  if (gridType === "tian") {
    return (
      <svg className="cell-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <line x1="50" y1="0" x2="50" y2="100" stroke="currentColor" strokeWidth="1.15" strokeDasharray="3.5 2.5" vectorEffect="non-scaling-stroke" />
        <line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" strokeWidth="1.15" strokeDasharray="3.5 2.5" vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  if (gridType === "mi") {
    return (
      <svg className="cell-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <line x1="50" y1="0" x2="50" y2="100" stroke="currentColor" strokeWidth="1.15" strokeDasharray="3.5 2.5" vectorEffect="non-scaling-stroke" />
        <line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" strokeWidth="1.15" strokeDasharray="3.5 2.5" vectorEffect="non-scaling-stroke" />
        <line x1="0" y1="0" x2="100" y2="100" stroke="currentColor" strokeWidth="1" strokeDasharray="3 2.8" vectorEffect="non-scaling-stroke" />
        <line x1="100" y1="0" x2="0" y2="100" stroke="currentColor" strokeWidth="1" strokeDasharray="3 2.8" vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  return (
    <svg className="cell-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <line x1="50" y1="0" x2="50" y2="100" stroke="currentColor" strokeWidth="0.95" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" strokeWidth="0.95" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <rect x="19" y="14" width="62" height="72" fill="none" stroke="currentColor" strokeWidth="1.15" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function layoutRows(text: string, cols: number, indent: boolean): string[][] {
  const paragraphs = (text || "")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const rows: string[][] = [];
  paragraphs.forEach((para) => {
    const chars = Array.from(para);
    const padded = indent ? ["", "", ...chars] : [...chars];
    for (let i = 0; i < padded.length; i += cols) {
      const slice = padded.slice(i, i + cols);
      while (slice.length < cols) slice.push("");
      rows.push(slice);
    }
  });
  if (rows.length === 0) rows.push(Array(cols).fill(""));
  return rows;
}

export default function SuichaoApp() {
  // Core application state
  const [view, setView] = useState<"home" | "desk">("home");
  const [docs, setDocs] = useState<CopybookDoc[]>(PRESET_DOCS);
  const [activeDocId, setActiveDocId] = useState<string>(PRESET_DOCS[0].id);
  const [previewDocId, setPreviewDocId] = useState<string>(PRESET_DOCS[0].id);
  const [isSpecimenSwapping, setIsSpecimenSwapping] = useState(false);

  const [theme, setTheme] = useState<ThemeKey>("feibai");
  const [grid, setGrid] = useState<GridKey>("mi");
  const [gridStrength, setGridStrength] = useState<GridStrength>("standard");
  const [font, setFont] = useState<FontKey>("kaishu");
  const [customFontName, setCustomFontName] = useState<string | null>(null);
  const [customFontLabel, setCustomFontLabel] = useState<string>("自定");
  const [opacity, setOpacity] = useState<number>(94);
  const [cols, setCols] = useState<number>(12);
  const [savedNonShenlunCols, setSavedNonShenlunCols] = useState<number>(12);
  const [rowsPerPage, setRowsPerPage] = useState<RowsPerPageSetting>("auto");
  const [autoComputedRows, setAutoComputedRows] = useState<number>(8);
  const [currentPage, setCurrentPage] = useState<number>(0);
  const [indent, setIndent] = useState<boolean>(true);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [focusedRow, setFocusedRow] = useState<number>(0);
  const [zenMode, setZenMode] = useState<boolean>(false);

  // Popovers & Modals
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const [inputMode, setInputMode] = useState<InputModalMode>(null);
  const [dropVeilVisible, setDropVeilVisible] = useState<boolean>(false);
  const [syncModalOpen, setSyncModalOpen] = useState<boolean>(false);
  const [inspectOpen, setInspectOpen] = useState<boolean>(false);
  const [inspectIndex, setInspectIndex] = useState<number>(0);
  const [inspectCompareFont, setInspectCompareFont] = useState<BuiltinFontKey>("kaishu");
  const [isWashingCanvas, setIsWashingCanvas] = useState<boolean>(false);

  // Input / OCR / PDF / URL states
  const [pasteTitle, setPasteTitle] = useState<string>("");
  const [pasteText, setPasteText] = useState<string>("");
  const [fetchingUrl, setFetchingUrl] = useState<boolean>(false);
  const [scanHeader, setScanHeader] = useState<string>("原件 · 正在纠偏");
  const [scanLines, setScanLines] = useState<string[]>([]);
  const [scanStatus, setScanStatus] = useState<string>("正在去除阴影并提取文字…");
  const [pendingOcr, setPendingOcr] = useState<PendingOcrState | null>(null);
  const [pendingScannedPdf, setPendingScannedPdf] = useState<ScannedPdfDocument | null>(null);
  const [scannedPdfPage, setScannedPdfPage] = useState<number>(1);
  const [ocrTitle, setOcrTitle] = useState<string>("");
  const [ocrText, setOcrText] = useState<string>("");
  const [ocrCleanNoise, setOcrCleanNoise] = useState<boolean>(true);
  const [ocrIndent, setOcrIndent] = useState<boolean>(true);

  // Share & Sync modal states
  const [shareTab, setShareTab] = useState<ShareTab>("link");
  const [shareNoteInput, setShareNoteInput] = useState<string>("");
  const [generatedShareCode, setGeneratedShareCode] = useState<string | null>(null);
  const [shareQrSvg, setShareQrSvg] = useState<string>("");
  const [activeSharedNote, setActiveSharedNote] = useState<string | null>(null);
  const [deskSyncCode, setDeskSyncCode] = useState<string>("7392");
  const [syncQrSvg, setSyncQrSvg] = useState<string>("");
  const [pullCodeInput, setPullCodeInput] = useState<string>("");
  const [syncBusy, setSyncBusy] = useState<boolean>(false);
  const [syncStatusHint, setSyncStatusHint] = useState<string>("");

  // Toast & Theme Whisper
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [whisper, setWhisper] = useState<{ name: string; sub: string; key: number } | null>(null);

  // DOM refs
  const viewDeskRef = useRef<HTMLElement | null>(null);
  const deskStageRef = useRef<HTMLDivElement | null>(null);
  const paperSheetRef = useRef<HTMLElement | null>(null);
  const paperFrameRef = useRef<HTMLDivElement | null>(null);
  const sheetHeaderRef = useRef<HTMLElement | null>(null);
  const sheetFooterRef = useRef<HTMLElement | null>(null);
  const sheetBodyRef = useRef<HTMLDivElement | null>(null);
  const focusBrushRef = useRef<HTMLDivElement | null>(null);
  const rainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fontFileInputRef = useRef<HTMLInputElement | null>(null);
  const practiceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pasteTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Mutable engine refs
  const hydratedRef = useRef(false);
  const viewRef = useRef(view);
  const loadedFontsRef = useRef<Set<string>>(new Set());
  const curlControllerRef = useRef<PageCurlController | null>(null);
  const rainControllerRef = useRef<ReturnType<typeof mountRainRipples> | null>(null);
  const activeViewTransitionRef = useRef<{ skipTransition?: () => void; finished?: Promise<void> } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const whisperTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);

  viewRef.current = view;

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) || docs[0],
    [docs, activeDocId]
  );

  const previewDoc = useMemo(
    () => docs.find((d) => d.id === previewDocId) || docs[0],
    [docs, previewDocId]
  );

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2100);
  }, []);

  const triggerThemeWhisper = useCallback((cfg: { label: string; desc: string }) => {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    setWhisper({ name: cfg.label, sub: cfg.desc, key: Date.now() });
    if (whisperTimerRef.current) clearTimeout(whisperTimerRef.current);
    whisperTimerRef.current = setTimeout(() => setWhisper(null), 1150);
  }, []);

  const ensureFontLoaded = useCallback(async (fontKey: FontKey) => {
    if (fontKey === "custom" || loadedFontsRef.current.has(fontKey)) return;
    const fontName = FONT_CONFIG[fontKey]?.fontName;
    if (!fontName || typeof document === "undefined" || !document.fonts?.load) {
      loadedFontsRef.current.add(fontKey);
      return;
    }
    try {
      await Promise.race([
        document.fonts.load(`400 36px "${fontName}"`, FONT_SAMPLE_TEXT),
        new Promise((r) => setTimeout(r, 2400)),
      ]);
    } catch {
      // Ignore font load errors and continue smoothly
    }
    loadedFontsRef.current.add(fontKey);
  }, []);

  const syncDomTheme = useCallback((nextTheme: ThemeKey) => {
    document.documentElement.setAttribute("data-theme", nextTheme);
    rainControllerRef.current?.refreshColor();
  }, []);

  const syncDomFont = useCallback(
    (nextFont: FontKey, customName: string | null) => {
      document.documentElement.setAttribute("data-font", nextFont);
      const family =
        nextFont === "custom" && customName
          ? `"${customName}", serif`
          : FONT_CONFIG[nextFont === "custom" ? "kaishu" : nextFont]?.family || FONT_CONFIG.kaishu.family;
      document.documentElement.style.setProperty("--char-font", family);
    },
    []
  );

  // Hydrate persisted docs, prefs, desk sync code, and check ?sync=XXXX query parameter
  useEffect(() => {
    const storedDocs = loadStoredDocs();
    if (storedDocs && storedDocs.length > 0) {
      setDocs(storedDocs);
      setActiveDocId(storedDocs[0].id);
      setPreviewDocId(storedDocs[0].id);
    }

    const prefs = loadStoredPrefs();
    if (prefs) {
      if (prefs.theme && THEME_CONFIG[prefs.theme]) {
        setTheme(prefs.theme);
        syncDomTheme(prefs.theme);
      }
      if (prefs.grid) setGrid(prefs.grid);
      if (prefs.gridStrength) {
        setGridStrength(prefs.gridStrength);
        document.documentElement.setAttribute("data-grid-strength", prefs.gridStrength);
      }
      if (prefs.font && FONT_CONFIG[prefs.font]) {
        setFont(prefs.font);
        syncDomFont(prefs.font, null);
      }
      if (typeof prefs.opacity === "number") {
        setOpacity(prefs.opacity);
        document.documentElement.style.setProperty("--char-opacity", String(prefs.opacity / 100));
      }
      if (typeof prefs.cols === "number") {
        setCols(prefs.cols);
        if (prefs.grid !== "shenlun") setSavedNonShenlunCols(prefs.cols);
      }
      if (prefs.rowsPerPage !== undefined) setRowsPerPage(prefs.rowsPerPage);
      if (typeof prefs.indent === "boolean") setIndent(prefs.indent);
    }

    const code = getOrCreateDeskSyncCode();
    setDeskSyncCode(code);
    hydratedRef.current = true;

    // Warm preload the other hard-pen fonts in idle time
    const keys = Object.keys(FONT_CONFIG) as BuiltinFontKey[];
    const warm = () => {
      keys.forEach((k, i) => {
        setTimeout(() => {
          void ensureFontLoaded(k);
        }, i * 900);
      });
    };
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void };
    if (typeof w.requestIdleCallback === "function") {
      w.requestIdleCallback(warm, { timeout: 2500 });
    } else {
      setTimeout(warm, 1600);
    }

    // Auto-pull if opened via shared link /?s=xxxxxx or sync QR /?sync=xxxx
    const params = new URLSearchParams(window.location.search);
    const shareParam = params.get("s")?.trim().toLowerCase();
    const syncParam = params.get("sync")?.trim();
    const lookupCode =
      shareParam && /^[a-z0-9]{6,10}$/.test(shareParam)
        ? shareParam
        : syncParam && /^\d{4}$/.test(syncParam)
          ? syncParam
          : null;

    if (lookupCode) {
      void (async () => {
        try {
          const res = await fetch(`/api/sync/${lookupCode}`, { cache: "no-store" });
          if (!res.ok) {
            const errData = (await res.json().catch(() => ({}))) as { error?: string };
            showToast(errData.error || "分享链接已失效或不存在");
            return;
          }
          const payload = (await res.json()) as SyncPayload;
          const imported: CopybookDoc = {
            id: `shared-${Date.now()}`,
            category: payload.category || (payload.mode === "share" ? "分享" : "传屏"),
            title: payload.title,
            content: payload.content,
            specimenText: payload.content.replace(/\s+/g, "").slice(0, 8),
            recommendedGrid: payload.grid || "mi",
            recommendedCols: payload.cols || 12,
            recommendedFont: payload.font || "kaishu",
            updatedAt: "刚刚",
          };
          setDocs((prev) => [imported, ...prev]);
          setActiveDocId(imported.id);
          if (imported.recommendedGrid) setGrid(imported.recommendedGrid);
          if (imported.recommendedCols) setCols(imported.recommendedCols);
          if (imported.recommendedFont) {
            await ensureFontLoaded(imported.recommendedFont);
            setFont(imported.recommendedFont);
            syncDomFont(imported.recommendedFont, null);
          }
          setIndent(payload.indent !== undefined ? payload.indent : true);
          setActiveSharedNote(payload.note || null);
          setCurrentPage(0);
          setView("desk");
          window.history.replaceState({}, "", window.location.pathname);
          showToast(
            payload.mode === "share"
              ? `已展开分享字帖「${imported.title}」`
              : `已从传屏码 ${lookupCode} 展开「${imported.title}」`
          );
        } catch {
          // Ignore network errors on initial auto-pull
        }
      })();
    }
  }, [ensureFontLoaded, showToast, syncDomFont, syncDomTheme]);

  // Persist docs & preferences after hydration
  useEffect(() => {
    if (!hydratedRef.current) return;
    saveStoredDocs(docs);
  }, [docs]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    saveStoredPrefs({
      theme,
      grid,
      gridStrength,
      font: font === "custom" ? "kaishu" : font,
      opacity,
      cols,
      rowsPerPage,
      indent,
    });
  }, [theme, grid, gridStrength, font, opacity, cols, rowsPerPage, indent]);

  // Sync CSS variables & body zen class
  useEffect(() => {
    document.documentElement.style.setProperty("--sheet-cols", String(cols));
  }, [cols]);

  useEffect(() => {
    document.documentElement.style.setProperty("--char-opacity", String(opacity / 100));
  }, [opacity]);

  useEffect(() => {
    document.documentElement.setAttribute("data-grid-strength", gridStrength);
  }, [gridStrength]);

  useEffect(() => {
    document.body.classList.toggle("is-zen", zenMode);
    return () => document.body.classList.remove("is-zen");
  }, [zenMode]);

  // Mount Home raindrop ripples & PageCurl controller
  useEffect(() => {
    curlControllerRef.current = createPageCurlController();
    if (rainCanvasRef.current) {
      rainControllerRef.current = mountRainRipples(
        rainCanvasRef.current,
        () => viewRef.current === "home"
      );
    }
    return () => {
      curlControllerRef.current?.cancel();
      rainControllerRef.current?.destroy();
    };
  }, []);

  // Clear rain ripples on entering Desk view
  useEffect(() => {
    if (view === "desk") {
      rainControllerRef.current?.clear();
    } else {
      setZenMode(false);
    }
  }, [view]);

  // Global subtle click ink-drop bloom
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest("#practice-canvas")) return;
      const interactive = target.closest("button:not(:disabled), .char-cell.has-char, .flat-check");
      if (!interactive) return;

      const drop = document.createElement("span");
      drop.className = "ink-drop-bloom";
      const size = 38 + Math.round(Math.random() * 14);
      const rot = Math.round(Math.random() * 360);
      drop.style.left = `${e.clientX}px`;
      drop.style.top = `${e.clientY}px`;
      drop.style.setProperty("--ink-size", `${size}px`);
      drop.style.setProperty("--ink-rot", `${rot}deg`);
      document.body.appendChild(drop);
      const cleanup = () => drop.remove();
      drop.addEventListener("animationend", cleanup, { once: true });
      setTimeout(cleanup, 650);
    };

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  // Generate real QR SVGs for both Share Link and Cross-Device Sync
  useEffect(() => {
    if (!syncModalOpen) return;
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : process.env.NEXT_PUBLIC_SITE_URL || `https://${BRAND.domain}`;
    const syncUrl = `${origin}/?sync=${deskSyncCode}`;
    QRCode.toString(syncUrl, {
      type: "svg",
      margin: 0,
      color: { dark: "#000000", light: "#00000000" },
    })
      .then((svg) => setSyncQrSvg(svg.replace(/#000000/g, "currentColor")))
      .catch(() => setSyncQrSvg(""));

    if (generatedShareCode) {
      const shareUrl = `${origin}/?s=${generatedShareCode}`;
      QRCode.toString(shareUrl, {
        type: "svg",
        margin: 0,
        color: { dark: "#000000", light: "#00000000" },
      })
        .then((svg) => setShareQrSvg(svg.replace(/#000000/g, "currentColor")))
        .catch(() => setShareQrSvg(""));
    } else {
      setShareQrSvg("");
    }
  }, [syncModalOpen, deskSyncCode, generatedShareCode]);

  // Adaptive full-screen rows-per-page measurement
  const computeAutoRows = useCallback((): number => {
    if (typeof window === "undefined" || !viewDeskRef.current || !paperSheetRef.current) {
      return 8;
    }
    const sumV = (el: HTMLElement | null) => {
      if (!el) return 0;
      const cs = getComputedStyle(el);
      return (
        (parseFloat(cs.paddingTop) || 0) +
        (parseFloat(cs.paddingBottom) || 0) +
        (parseFloat(cs.borderTopWidth) || 0) +
        (parseFloat(cs.borderBottomWidth) || 0)
      );
    };

    let chromeH = sumV(viewDeskRef.current) + sumV(paperSheetRef.current) + sumV(paperFrameRef.current);

    if (!zenMode && sheetHeaderRef.current) {
      const hCS = getComputedStyle(sheetHeaderRef.current);
      chromeH += (sheetHeaderRef.current.offsetHeight || 36) + (parseFloat(hCS.marginBottom) || 18);
    }
    if (sheetFooterRef.current) {
      const fCS = getComputedStyle(sheetFooterRef.current);
      chromeH += (sheetFooterRef.current.offsetHeight || 38) + (parseFloat(fCS.marginTop) || 18);
    }
    if (theme === "songke") chromeH += 26;

    const bottomCushion = grid === "shenlun" ? 16 : 6;
    const availableH = Math.max(180, window.innerHeight - chromeH - bottomCushion);
    const bodyW =
      sheetBodyRef.current?.clientWidth ||
      Math.max(300, Math.min(1100, window.innerWidth - 40) - 88);
    const cellH = bodyW / cols + 1;
    const rowGap = grid === "shenlun" ? 13 : 14;
    return Math.max(3, Math.floor((availableH + rowGap) / (cellH + rowGap)));
  }, [cols, grid, theme, zenMode]);

  useEffect(() => {
    if (view !== "desk" || rowsPerPage !== "auto") return;
    const recalc = () => {
      const next = computeAutoRows();
      setAutoComputedRows((prev) => {
        if (prev !== next && prev > 0) {
          setCurrentPage((cp) => Math.floor((cp * prev) / next));
        }
        return next;
      });
    };
    const raf = requestAnimationFrame(recalc);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(recalc, 90);
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [view, rowsPerPage, computeAutoRows]);

  // Pagination & rendered rows
  const allRows = useMemo(
    () => layoutRows(activeDoc.content, cols, indent),
    [activeDoc.content, cols, indent]
  );

  const effectiveRows = rowsPerPage === 0 ? 0 : rowsPerPage === "auto" ? autoComputedRows : rowsPerPage;

  const { pageRows, totalPages, safePage, startRowOffset } = useMemo(() => {
    if (effectiveRows <= 0) {
      return { pageRows: allRows, totalPages: 1, safePage: 0, startRowOffset: 0 };
    }
    const tp = Math.max(1, Math.ceil(allRows.length / effectiveRows));
    const sp = Math.max(0, Math.min(currentPage, tp - 1));
    const offset = sp * effectiveRows;
    return {
      pageRows: allRows.slice(offset, offset + effectiveRows),
      totalPages: tp,
      safePage: sp,
      startRowOffset: offset,
    };
  }, [allRows, effectiveRows, currentPage]);

  const charSlots = useMemo<CharSlot[]>(() => {
    const slots: CharSlot[] = [];
    pageRows.forEach((rowChars, localRowIdx) => {
      rowChars.forEach((ch) => {
        if (ch) {
          slots.push({
            index: slots.length,
            char: ch,
            rowIdx: localRowIdx,
            isPunct: PUNCT_REGEX.test(ch),
          });
        }
      });
    });
    return slots;
  }, [pageRows]);

  // Sync focus brush bar vertical position
  const syncFocusBrushBar = useCallback(() => {
    const bar = focusBrushRef.current;
    const body = sheetBodyRef.current;
    if (!bar || !body) return;
    if (!focusMode || view !== "desk") {
      bar.classList.remove("is-visible");
      return;
    }
    const targetRow = body.querySelector(`.copy-row[data-row="${focusedRow}"]`) as HTMLElement | null;
    if (!targetRow) {
      bar.classList.remove("is-visible");
      return;
    }
    bar.style.transform = `translateY(${targetRow.offsetTop}px)`;
    bar.style.height = `${targetRow.offsetHeight}px`;
    bar.classList.add("is-visible");
  }, [focusMode, focusedRow, view]);

  useEffect(() => {
    const id = requestAnimationFrame(syncFocusBrushBar);
    return () => cancelAnimationFrame(id);
  }, [syncFocusBrushBar, pageRows, cols, zenMode]);

  // Clamp viewport-edge popover placement when opening inline dropdowns
  const clampOpenMenuRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    el.style.transform = "";
    const rect = el.getBoundingClientRect();
    const pad = 12;
    if (rect.left < pad) {
      el.style.transform = `translateX(${Math.ceil(pad - rect.left)}px)`;
    } else if (rect.right > window.innerWidth - pad) {
      el.style.transform = `translateX(${Math.floor(window.innerWidth - pad - rect.right)}px)`;
    }
  }, []);

  // Theme switch with pure CSS @property feathered radial ink-soak from clicked button
  const handleSelectTheme = useCallback(
    (nextTheme: ThemeKey, e?: React.MouseEvent<HTMLButtonElement>) => {
      if (nextTheme === theme) return;
      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const cfg = THEME_CONFIG[nextTheme];

      if (prefersReduced) {
        setTheme(nextTheme);
        syncDomTheme(nextTheme);
        return;
      }

      const rect = e?.currentTarget.getBoundingClientRect();
      const x = e && e.clientX > 0 ? e.clientX : rect ? rect.left + rect.width / 2 : window.innerWidth * 0.5;
      const y = e && e.clientY > 0 ? e.clientY : rect ? rect.top + rect.height / 2 : window.innerHeight * 0.9;
      const maxR = Math.ceil(
        Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 220
      );

      const docWithVT = document as Document & {
        startViewTransition?: (cb: () => void) => {
          skipTransition?: () => void;
          finished: Promise<void>;
        };
      };

      if (typeof docWithVT.startViewTransition === "function") {
        try {
          activeViewTransitionRef.current?.skipTransition?.();
        } catch {
          // Ignore finished transition
        }
        const root = document.documentElement;
        root.style.setProperty("--vt-x", `${x}px`);
        root.style.setProperty("--vt-y", `${y}px`);
        root.style.setProperty("--vt-max-r", `${maxR}px`);
        root.classList.add("is-theme-transitioning");

        const vt = docWithVT.startViewTransition(() => {
          setTheme(nextTheme);
          syncDomTheme(nextTheme);
        });
        activeViewTransitionRef.current = vt;
        vt.finished.finally(() => {
          if (activeViewTransitionRef.current === vt) {
            activeViewTransitionRef.current = null;
            root.classList.remove("is-theme-transitioning");
          }
        });
        requestAnimationFrame(() => triggerThemeWhisper(cfg));
      } else {
        setTheme(nextTheme);
        syncDomTheme(nextTheme);
        triggerThemeWhisper(cfg);
      }
    },
    [theme, syncDomTheme, triggerThemeWhisper]
  );

  // Trigger real curling page-turn on Desk view (for Font, Doc, Page switches)
  const triggerDeskCurl = useCallback(
    async (opts: {
      direction?: "next" | "prev";
      beforeReveal?: () => Promise<void>;
      onCommit: () => void;
    }) => {
      if (
        viewRef.current !== "desk" ||
        !deskStageRef.current ||
        !paperSheetRef.current ||
        !curlControllerRef.current
      ) {
        if (opts.beforeReveal) await opts.beforeReveal();
        opts.onCommit();
        return;
      }
      await curlControllerRef.current.run({
        stage: deskStageRef.current,
        sheet: paperSheetRef.current,
        theme,
        direction: opts.direction || "next",
        beforeReveal: opts.beforeReveal,
        onCommit: opts.onCommit,
      });
    },
    [theme]
  );

  const openDocInDesk = useCallback(
    async (docId: string) => {
      const targetDoc = docs.find((d) => d.id === docId);
      if (!targetDoc) return;

      const commitDoc = () => {
        setActiveDocId(targetDoc.id);
        setCurrentPage(0);
        setFocusedRow(0);
        if (targetDoc.recommendedGrid) setGrid(targetDoc.recommendedGrid);
        if (targetDoc.recommendedCols) {
          setCols(targetDoc.recommendedCols);
          if (targetDoc.recommendedGrid !== "shenlun") {
            setSavedNonShenlunCols(targetDoc.recommendedCols);
          }
        }
        if (targetDoc.recommendedFont) {
          setFont(targetDoc.recommendedFont);
          syncDomFont(targetDoc.recommendedFont, customFontName);
        }
      };

      if (viewRef.current === "desk") {
        if (targetDoc.id === activeDocId) return;
        await triggerDeskCurl({
          direction: "next",
          beforeReveal: () =>
            targetDoc.recommendedFont
              ? ensureFontLoaded(targetDoc.recommendedFont)
              : Promise.resolve(),
          onCommit: () => {
            commitDoc();
            window.scrollTo({ top: 0, behavior: "smooth" });
          },
        });
        return;
      }

      if (targetDoc.recommendedFont) {
        await ensureFontLoaded(targetDoc.recommendedFont);
      }
      commitDoc();
      setView("desk");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [docs, activeDocId, customFontName, ensureFontLoaded, syncDomFont, triggerDeskCurl]
  );

  const handleSelectFont = useCallback(
    async (nextFont: FontKey) => {
      setOpenMenu(null);
      if (nextFont === font) return;
      await triggerDeskCurl({
        direction: "next",
        beforeReveal: () => ensureFontLoaded(nextFont),
        onCommit: () => {
          setFont(nextFont);
          syncDomFont(nextFont, customFontName);
        },
      });
    },
    [font, customFontName, ensureFontLoaded, syncDomFont, triggerDeskCurl]
  );

  const handleSelectGrid = useCallback(
    (nextGrid: GridKey) => {
      setOpenMenu(null);
      if (nextGrid === grid) return;
      if (nextGrid === "shenlun" && grid !== "shenlun") {
        setSavedNonShenlunCols(cols);
        if (cols < 20) setCols(20);
      } else if (nextGrid !== "shenlun" && grid === "shenlun") {
        setCols(savedNonShenlunCols || 12);
      }
      setGrid(nextGrid);
      setCurrentPage(0);
    },
    [grid, cols, savedNonShenlunCols]
  );

  const handleSelectCols = useCallback(
    (nextCols: number) => {
      setOpenMenu(null);
      if (nextCols === cols) return;
      setCols(nextCols);
      if (grid !== "shenlun") setSavedNonShenlunCols(nextCols);
      setCurrentPage(0);
    },
    [cols, grid]
  );

  const handleSelectRowsPerPage = useCallback((nextVal: RowsPerPageSetting) => {
    setOpenMenu(null);
    setRowsPerPage(nextVal);
    setCurrentPage(0);
    setFocusedRow(0);
  }, []);

  const goToPage = useCallback(
    (targetPage: number) => {
      if (rowsPerPage === 0) return;
      const clamped = Math.max(0, Math.min(targetPage, totalPages - 1));
      if (clamped === safePage) return;
      const direction = clamped < safePage ? "prev" : "next";
      void triggerDeskCurl({
        direction,
        onCommit: () => {
          setCurrentPage(clamped);
          setFocusedRow(0);
          window.scrollTo({ top: 0, behavior: "smooth" });
        },
      });
    },
    [rowsPerPage, totalPages, safePage, triggerDeskCurl]
  );

  const stepFocusRow = useCallback(
    (nextRow: number) => {
      if (pageRows.length === 0) return;
      if (nextRow < 0 && safePage > 0) {
        setCurrentPage(safePage - 1);
        setFocusedRow(Math.max(0, (effectiveRows || 1) - 1));
        return;
      }
      if (nextRow >= pageRows.length && safePage < totalPages - 1) {
        setCurrentPage(safePage + 1);
        setFocusedRow(0);
        return;
      }
      setFocusedRow(Math.max(0, Math.min(nextRow, pageRows.length - 1)));
    },
    [pageRows.length, safePage, effectiveRows, totalPages]
  );

  // Custom local .ttf/.otf/.woff2 upload
  const handleCustomFontUpload = useCallback(
    async (file?: File) => {
      if (!file) return;
      try {
        const buffer = await file.arrayBuffer();
        const fName = `SuichaoCustom_${Date.now()}`;
        const face = new FontFace(fName, buffer);
        await face.load();
        document.fonts.add(face);
        const label = file.name.replace(/\.(ttf|otf|woff2)$/i, "").slice(0, 8);
        setCustomFontName(fName);
        setCustomFontLabel(label);
        setOpenMenu(null);
        await triggerDeskCurl({
          direction: "next",
          onCommit: () => {
            setFont("custom");
            syncDomFont("custom", fName);
          },
        });
        showToast(`已载入本地字体「${label}」`);
      } catch {
        showToast("字体解析失败，请确认是有效的 .ttf / .otf / .woff2 文件");
      }
    },
    [showToast, syncDomFont, triggerDeskCurl]
  );

  // Real OpenRouter Vision OCR flow (with graceful sample mode & fallback)
  const runOcrFlow = useCallback(
    async ({ sampleKey, uploadedFile }: { sampleKey?: string; uploadedFile?: File }) => {
      ocrAbortRef.current?.abort();
      const abort = new AbortController();
      ocrAbortRef.current = abort;

      setOpenMenu(null);
      setInputMode("scanning");

      if (!uploadedFile) {
        const sample = PRESET_DOCS.find((d) => d.id === sampleKey) || PRESET_DOCS[0];
        setScanHeader(`${sample.category}原件 · 正在纠偏`);
        setScanLines(sample.content.slice(0, 72).match(/.{1,16}/g) || []);
        setScanStatus("正在去除阴影并提取文字…");

        await new Promise((r) => setTimeout(r, 420));
        if (abort.signal.aborted) return;
        setScanStatus("正在清洗页码与段落…");

        await new Promise((r) => setTimeout(r, 480));
        if (abort.signal.aborted) return;

        const meta: PendingOcrState = {
          category: sample.category,
          title: sample.title,
          rawText: sample.rawWithNoise || sample.content,
          cleanText: sample.content,
          recommendedGrid: sample.recommendedGrid || "mi",
          recommendedCols: sample.recommendedCols || 12,
          recommendedFont: sample.recommendedFont || "kaishu",
          uploadedUrl: null,
        };
        setPendingOcr(meta);
        setOcrTitle(meta.title);
        setOcrText(meta.cleanText);
        setOcrCleanNoise(true);
        setOcrIndent(true);
        setInputMode("result");
        return;
      }

      const previewUrl = URL.createObjectURL(uploadedFile);
      setScanHeader("原件 · 正在压缩并识字");
      setScanLines(["正在上传压缩后的清晰稿件…", "调用视觉模型提取正文段落…", "自动过滤页码与页眉噪点…"]);
      setScanStatus("正在识图提取文字…");

      try {
        const { dataUrl, bytes } = await compressImageForOcr(uploadedFile);
        if (abort.signal.aborted) {
          URL.revokeObjectURL(previewUrl);
          return;
        }
        const kb = Math.max(1, Math.round(bytes / 1024));
        setScanStatus(`已去影压至 ${kb} KB · AI 识字中…`);

        const res = await fetch("/api/ocr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageDataUrl: dataUrl, filename: uploadedFile.name }),
          signal: abort.signal,
        });

        const rawResp = await res.text();
        let data: (OcrApiResponse & { error?: string }) | null = null;
        try {
          data = JSON.parse(rawResp) as OcrApiResponse & { error?: string };
        } catch {
          if (res.status === 413) {
            throw new Error("图片体积过大，请换一张小一点的照片");
          }
          if (res.status === 403) {
            throw new Error("请求被安全校验拦截，请刷新页面后重试");
          }
          throw new Error(`识字请求返回异常（HTTP ${res.status}），请刷新重试`);
        }

        if (!res.ok || !data) {
          throw new Error(data?.error || `识字失败（HTTP ${res.status}）`);
        }

        const baseName = uploadedFile.name.replace(/\.[^.]+$/, "");
        const fallbackTitle = /^(微信图片|IMG|DSC|Screenshot|WXWork)/i.test(baseName)
          ? data.title || "实拍文稿"
          : data.title || baseName.slice(0, 18);

        const meta: PendingOcrState = {
          category: "实拍",
          title: fallbackTitle,
          rawText: data.rawText || data.text,
          cleanText: data.text,
          recommendedGrid: data.recommendedGrid || "mi",
          recommendedCols: data.recommendedCols || 12,
          recommendedFont: data.recommendedFont || "kaishu",
          uploadedUrl: previewUrl,
          notice: data.notice,
        };
        setPendingOcr(meta);
        setOcrTitle(meta.title);
        setOcrText(meta.cleanText);
        setOcrCleanNoise(true);
        setOcrIndent(true);
        setInputMode("result");
      } catch (err) {
        URL.revokeObjectURL(previewUrl);
        if (abort.signal.aborted) return;
        setInputMode(null);
        showToast(err instanceof Error ? err.message : "识字请求失败，请重试");
      }
    },
    [showToast]
  );

  const closeInputModal = useCallback(() => {
    ocrAbortRef.current?.abort();
    setInputMode(null);
    setFetchingUrl(false);
    setPendingScannedPdf(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  // Unified local file router: Image -> OCR, TXT/MD/DOCX/Text-PDF -> Local $0 Parse, Scanned-PDF -> Page Picker -> OCR
  const handleUploadedFile = useCallback(
    async (file: File) => {
      const kind = detectFileKind(file);
      if (kind === "image") {
        await runOcrFlow({ uploadedFile: file });
        return;
      }

      if (kind === "unknown") {
        showToast("支持图片、PDF、Word（.docx）和 TXT / Markdown");
        return;
      }

      setOpenMenu(null);
      setInputMode("scanning");
      setScanHeader(`${file.name.slice(0, 16)} · 本地解析`);
      setScanLines(["正在浏览器本地提取正文段落…", "不上传文件、零 AI 费用…"]);
      setScanStatus("正在解析文档内容…");

      try {
        const result = await parseLocalDocumentFile(file);
        if (result.kind === "scanned-pdf") {
          setPendingScannedPdf(result);
          setScannedPdfPage(1);
          setInputMode("scanned-pdf");
          return;
        }

        const meta: PendingOcrState = {
          category: result.category,
          title: result.title,
          rawText: result.rawText,
          cleanText: result.cleanText,
          recommendedGrid: result.recommendedGrid,
          recommendedCols: result.recommendedCols,
          recommendedFont: result.recommendedFont,
          uploadedUrl: null,
          notice: result.notice,
        };
        setPendingOcr(meta);
        setOcrTitle(meta.title);
        setOcrText(meta.cleanText);
        setOcrCleanNoise(true);
        setOcrIndent(true);
        setInputMode("result");
      } catch (err) {
        setInputMode(null);
        showToast(err instanceof Error ? err.message : "文档解析失败");
      }
    },
    [runOcrFlow, showToast]
  );

  const handleRunScannedPdfPage = useCallback(async () => {
    if (!pendingScannedPdf) return;
    const targetPdf = pendingScannedPdf;
    const pageNum = Math.max(1, Math.min(scannedPdfPage, targetPdf.pageCount));
    setInputMode("scanning");
    setScanHeader(`PDF 第 ${pageNum} 页 · 渲染中`);
    setScanLines(["正在将扫描页渲染为高清灰度稿…", "即将交由视觉模型识字…"]);
    setScanStatus(`正在渲染第 ${pageNum} / ${targetPdf.pageCount} 页…`);
    try {
      const imgFile = await renderPdfPageToImageFile(targetPdf.file, pageNum);
      setPendingScannedPdf(null);
      await runOcrFlow({ uploadedFile: imgFile });
    } catch (err) {
      setInputMode(null);
      showToast(err instanceof Error ? err.message : "PDF 页面渲染失败");
    }
  }, [pendingScannedPdf, scannedPdfPage, runOcrFlow, showToast]);

  const handleFetchWebUrl = useCallback(
    async (rawUrl: string) => {
      setFetchingUrl(true);
      try {
        const res = await fetch("/api/fetch-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: rawUrl }),
        });
        const rawResp = await res.text();
        let data: (FetchUrlResponse & { error?: string }) | null = null;
        try {
          data = JSON.parse(rawResp) as FetchUrlResponse & { error?: string };
        } catch {
          throw new Error(`网页提取返回异常（HTTP ${res.status}）`);
        }
        if (!res.ok || !data) {
          throw new Error(data?.error || "网页正文提取失败");
        }

        const meta: PendingOcrState = {
          category: "网页",
          title: pasteTitle.trim() || data.title,
          rawText: data.text,
          cleanText: data.text,
          recommendedGrid: data.recommendedGrid,
          recommendedCols: data.recommendedCols,
          recommendedFont: data.recommendedFont,
          uploadedUrl: null,
          notice: `已从 ${data.sourceHost} 提取正文（零 AI 费用），可直接校对开抄。`,
        };
        setPendingOcr(meta);
        setOcrTitle(meta.title);
        setOcrText(meta.cleanText);
        setOcrCleanNoise(false);
        setOcrIndent(true);
        setPasteText("");
        setPasteTitle("");
        setInputMode("result");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "网页提取失败");
      } finally {
        setFetchingUrl(false);
      }
    },
    [pasteTitle, showToast]
  );

  const createDocAndLaunch = useCallback(
    async (opts: {
      title: string;
      content: string;
      category?: string;
      grid?: GridKey;
      cols?: number;
      font?: BuiltinFontKey;
      indent?: boolean;
    }) => {
      const cleaned = (opts.content || "").trim();
      if (!cleaned) {
        showToast("请先输入或识别文字");
        return;
      }
      const nextGrid = opts.grid || grid;
      const nextCols = opts.cols || (nextGrid === "shenlun" ? 20 : cols);
      const nextFont = opts.font || (font === "custom" ? "kaishu" : font);

      const newDoc: CopybookDoc = {
        id: `doc-${Date.now()}`,
        category: opts.category || "自定",
        title: (opts.title || "").trim() || cleaned.slice(0, 12),
        specimenText: cleaned.replace(/\s+/g, "").slice(0, 8),
        recommendedGrid: nextGrid,
        recommendedCols: nextCols,
        recommendedFont: nextFont,
        content: cleaned,
        updatedAt: "刚刚",
      };

      setIndent(opts.indent !== undefined ? opts.indent : true);
      setDocs((prev) => [newDoc, ...prev]);
      closeInputModal();

      await ensureFontLoaded(nextFont);
      setActiveDocId(newDoc.id);
      setCurrentPage(0);
      setFocusedRow(0);
      setGrid(nextGrid);
      setCols(nextCols);
      setFont(nextFont);
      syncDomFont(nextFont, customFontName);
      setView("desk");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [grid, cols, font, customFontName, closeInputModal, ensureFontLoaded, showToast, syncDomFont]
  );

  // Real Share Link (7d) & Cross-Device Sync (24h) API actions
  const openShareModal = useCallback((defaultTab: ShareTab = "link") => {
    setOpenMenu(null);
    setShareTab(defaultTab);
    setGeneratedShareCode(null);
    setSyncStatusHint("");
    setSyncModalOpen(true);
  }, []);

  const copyTextReliable = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to execCommand fallback
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }, []);

  const handleGenerateShareLink = useCallback(async () => {
    setSyncBusy(true);
    setSyncStatusHint("");
    const targetDoc = view === "desk" ? activeDoc : previewDoc;

    // Start the fetch immediately so Safari/iOS ClipboardItem can bind to the click gesture
    const urlPromise = (async () => {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "share",
          title: targetDoc.title,
          content: targetDoc.content,
          category: targetDoc.category,
          note: shareNoteInput.trim() || undefined,
          grid,
          cols,
          font: font === "custom" ? "kaishu" : font,
          indent,
        }),
      });
      const data = (await res.json()) as { code?: string; error?: string };
      if (!res.ok || !data.code) throw new Error(data.error || "生成分享链接失败");
      return { code: data.code, url: `${window.location.origin}/?s=${data.code}` };
    })();

    let clipboardPromise: Promise<boolean> | null = null;
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      try {
        const item = new ClipboardItem({
          "text/plain": urlPromise.then(({ url }) => new Blob([url], { type: "text/plain" })),
        });
        clipboardPromise = navigator.clipboard
          .write([item])
          .then(() => true)
          .catch(() => false);
      } catch {
        clipboardPromise = null;
      }
    }

    try {
      const { code, url } = await urlPromise;
      setGeneratedShareCode(code);
      let copied = clipboardPromise ? await clipboardPromise : false;
      if (!copied) {
        copied = await copyTextReliable(url);
      }
      showToast(copied ? "已生成并复制链接（7天有效）" : "链接已生成，请点击复制（7天有效）");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "生成分享链接失败");
    } finally {
      setSyncBusy(false);
    }
  }, [view, activeDoc, previewDoc, shareNoteInput, grid, cols, font, indent, copyTextReliable, showToast]);

  const handlePushCurrentToSync = useCallback(async () => {
    setSyncBusy(true);
    setSyncStatusHint("");
    try {
      const targetDoc = view === "desk" ? activeDoc : previewDoc;
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: deskSyncCode,
          title: targetDoc.title,
          content: targetDoc.content,
          category: targetDoc.category,
          grid,
          cols,
          font: font === "custom" ? "kaishu" : font,
          indent,
        }),
      });
      const data = (await res.json()) as { code?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "推送失败");
      setSyncStatusHint(`已暂存「${targetDoc.title}」（24小时有效），另一台设备扫码或输入 ${data.code} 即可秒开`);
      showToast(`已生成传屏码 ${data.code}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "传屏保存失败");
    } finally {
      setSyncBusy(false);
    }
  }, [view, activeDoc, previewDoc, deskSyncCode, grid, cols, font, indent, showToast]);

  const handlePullFromSyncCode = useCallback(
    async (rawCode?: string) => {
      const code = (rawCode ?? pullCodeInput).trim();
      if (!/^\d{4}$/.test(code)) {
        showToast("请输入 4 位数字传屏码");
        return;
      }
      setSyncBusy(true);
      try {
        const res = await fetch(`/api/sync/${code}`, { cache: "no-store" });
        const data = (await res.json()) as SyncPayload & { error?: string };
        if (!res.ok) throw new Error(data.error || "未找到该传屏码");
        setSyncModalOpen(false);
        setPullCodeInput("");
        await createDocAndLaunch({
          title: data.title,
          content: data.content,
          category: data.category || "传屏",
          grid: data.grid,
          cols: data.cols,
          font: data.font,
          indent: data.indent,
        });
        showToast(`已接收传屏文稿「${data.title}」`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "拉取失败");
      } finally {
        setSyncBusy(false);
      }
    },
    [pullCodeInput, createDocAndLaunch, showToast]
  );

  const handleDemoPhonePush = useCallback(async () => {
    setSyncModalOpen(false);
    await createDocAndLaunch({
      title: PHONE_PUSH_SAMPLE.title,
      content: PHONE_PUSH_SAMPLE.content,
      category: PHONE_PUSH_SAMPLE.category,
      grid: PHONE_PUSH_SAMPLE.recommendedGrid,
      cols: PHONE_PUSH_SAMPLE.recommendedCols,
      font: PHONE_PUSH_SAMPLE.recommendedFont,
      indent: true,
    });
  }, [createDocAndLaunch]);

  // Practice canvas drawing in Inspect modal
  const drawStateRef = useRef<{ drawing: boolean; last: { x: number; y: number } | null; time: number }>({
    drawing: false,
    last: null,
    time: 0,
  });

  const clearPracticeCanvasInstant = useCallback(() => {
    const canvas = practiceCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  const washPracticeCanvas = useCallback(() => {
    setIsWashingCanvas(true);
    setTimeout(() => {
      clearPracticeCanvasInstant();
      setIsWashingCanvas(false);
    }, 240);
  }, [clearPracticeCanvasInstant]);

  const openInspect = useCallback(
    (slotIndex: number) => {
      if (charSlots.length === 0) return;
      setOpenMenu(null);
      let idx = Math.max(0, Math.min(slotIndex, charSlots.length - 1));
      if (charSlots[idx].isPunct) {
        const nextReal = charSlots.findIndex((s, i) => i >= idx && !s.isPunct);
        if (nextReal !== -1) idx = nextReal;
      }
      setInspectIndex(idx);
      setInspectCompareFont(font === "custom" ? "kaishu" : font);
      setInspectOpen(true);
      requestAnimationFrame(clearPracticeCanvasInstant);
    },
    [charSlots, font, clearPracticeCanvasInstant]
  );

  const stepInspect = useCallback(
    (delta: number) => {
      let next = inspectIndex + delta;
      while (next >= 0 && next < charSlots.length && charSlots[next].isPunct) {
        next += delta;
      }
      if (next >= 0 && next < charSlots.length) {
        setInspectIndex(next);
        clearPracticeCanvasInstant();
      }
    },
    [inspectIndex, charSlots, clearPracticeCanvasInstant]
  );

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = practiceCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
      pressure: e.pressure && e.pressure > 0 ? e.pressure : 0.55,
    };
  };

  // Drag & Drop image upload on Home view
  useEffect(() => {
    let dragCounter = 0;
    const onDragEnter = (e: DragEvent) => {
      if (viewRef.current !== "home") return;
      if (e.dataTransfer?.types?.includes("Files")) {
        dragCounter += 1;
        setDropVeilVisible(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (viewRef.current === "home") e.preventDefault();
    };
    const onDragLeave = () => {
      if (viewRef.current !== "home") return;
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) setDropVeilVisible(false);
    };
    const onDrop = (e: DragEvent) => {
      if (viewRef.current !== "home") return;
      e.preventDefault();
      dragCounter = 0;
      setDropVeilVisible(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        void handleUploadedFile(file);
      }
    };
    document.addEventListener("dragenter", onDragEnter);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("dragenter", onDragEnter);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
    };
  }, [handleUploadedFile]);

  // Global keyboard shortcuts & click-outside menu close
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!openMenu) return;
      const target = e.target;
      if (target instanceof Element && target.closest(".sheet-menu-anchor")) return;
      setOpenMenu(null);
    };
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, [openMenu]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (e.key === "Escape") {
        if (inputMode) {
          closeInputModal();
          return;
        }
        if (inspectOpen) {
          setInspectOpen(false);
          return;
        }
        if (syncModalOpen) {
          setSyncModalOpen(false);
          return;
        }
        if (openMenu) {
          setOpenMenu(null);
          return;
        }
        if (zenMode) {
          setZenMode(false);
          return;
        }
      }

      if (view !== "desk") return;

      if (inspectOpen) {
        if (e.key === "ArrowRight") stepInspect(1);
        if (e.key === "ArrowLeft") stepInspect(-1);
        return;
      }

      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        goToPage(safePage + 1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        goToPage(safePage - 1);
      } else if (focusMode && e.key === "ArrowDown") {
        e.preventDefault();
        stepFocusRow(focusedRow + 1);
      } else if (focusMode && e.key === "ArrowUp") {
        e.preventDefault();
        stepFocusRow(focusedRow - 1);
      } else if (e.key.toLowerCase() === "z") {
        setZenMode((z) => !z);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    inputMode,
    inspectOpen,
    syncModalOpen,
    openMenu,
    zenMode,
    view,
    safePage,
    focusMode,
    focusedRow,
    closeInputModal,
    stepInspect,
    goToPage,
    stepFocusRow,
  ]);

  // Derived labels
  const specimenChars = useMemo(() => {
    const raw = previewDoc.specimenText || previewDoc.content.replace(/\s+/g, "");
    const arr = Array.from(raw).slice(0, 8);
    while (arr.length < 8) arr.push("");
    return arr;
  }, [previewDoc]);

  const currentFontShortLabel =
    font === "custom" ? customFontLabel : FONT_CONFIG[font]?.shortLabel || "硬笔楷";

  const rowsHeaderLabel =
    rowsPerPage === "auto" ? "自适应" : rowsPerPage === 0 ? "长卷" : `${rowsPerPage}行/页`;

  const inspectedChar = charSlots[inspectIndex]?.char || "教";
  const inspectedGuide = CHAR_GUIDES[inspectedChar] || {
    tags: ["中宫收紧", "米字定位"],
    tip: `对照米字格横竖中线与两条斜线，观察「${inspectedChar}」的主笔起收位置：横画略向右上抗肩，竖画挺直居中，主笔舒展以稳全字。`,
  };

  const handleHoverExample = (docId: string) => {
    if (docId === previewDocId) return;
    setIsSpecimenSwapping(true);
    setTimeout(() => {
      setPreviewDocId(docId);
      setIsSpecimenSwapping(false);
    }, 85);
  };

  const syncDigits = Array.from(deskSyncCode.padEnd(4, "0").slice(0, 4));

  return (
    <>
      <div className="paper-grain" aria-hidden="true" />
      <canvas className="rain-ripple-canvas" ref={rainCanvasRef} aria-hidden="true" />

      {zenMode && (
        <button
          className="zen-exit-btn"
          type="button"
          onClick={() => setZenMode(false)}
        >
          显示书眉 · Esc
        </button>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.pdf,.docx,.doc,.txt,.md,.markdown"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadedFile(file);
        }}
      />

      {/* ==================== 视图 A：现代东方极简主页（随抄帖 · 所爱皆可临） ==================== */}
      <main className="view view-home" hidden={view !== "home"}>
        {dropVeilVisible && (
          <div className="drop-veil" aria-hidden="true">
            <div className="drop-veil-inner">
              <span>松开导入文稿</span>
            </div>
          </div>
        )}

        <div className="home-canvas">
          <aside className="rail-left">
            <div className="rail-brand">{BRAND.enMark}</div>
            <nav className="rail-links" aria-label="辅助功能">
              <button
                className="rail-link"
                type="button"
                onClick={() => openShareModal("link")}
              >
                分享字帖
              </button>
              <button
                className="rail-link"
                type="button"
                onClick={() => void runOcrFlow({ sampleKey: previewDocId || "lesson" })}
              >
                实拍示例
              </button>
            </nav>
          </aside>

          <section className="editorial-stage">
            <div className="stage-guide-line" aria-hidden="true" />

            <div className="hero-kanji hero-kanji-top" aria-hidden="true">
              <span>{BRAND.topKanji}</span>
              <span className="hero-micro-vert">SUICHAO.INK</span>
            </div>

            <div className="specimen-ribbon-wrap">
              <button
                className="specimen-ribbon"
                type="button"
                title="点击进入字帖"
                onClick={() => void openDocInDesk(previewDocId || activeDocId)}
              >
                <div className={`specimen-cells${isSpecimenSwapping ? " is-swapping" : ""}`}>
                  {specimenChars.map((ch, idx) => (
                    <span className="specimen-cell" key={idx}>
                      <GuideSVG gridType="mi" />
                      <span className={`specimen-glyph font-${previewDoc.recommendedFont || "kaishu"}`}>
                        {ch}
                      </span>
                    </span>
                  ))}
                </div>
              </button>
              <div className="specimen-side-action">
                <button
                  className="vert-action-link"
                  type="button"
                  onClick={() => void openDocInDesk(previewDocId || activeDocId)}
                >
                  <span>展卷临摹</span>
                  <span className="vert-arrow" aria-hidden="true">
                    ↓
                  </span>
                </button>
              </div>
            </div>

            <div className="hero-lower">
              <div className="hero-kanji hero-kanji-bottom" aria-hidden="true">
                <span>{BRAND.bottomKanji}</span>
                <span className="hero-micro-tags">
                  <span>KAISHU</span>
                  <span>XINGKAI</span>
                  <span>COPYBOOK</span>
                </span>
              </div>
              <p className="hero-manifesto">
                {BRAND.slogan}。
              </p>
            </div>

            <div className="moge-entries" aria-label="核心功能">
              <button
                className="moge-entry"
                type="button"
                onClick={() => fileInputRef.current?.click()}
              >
                <span className="entry-mi-box entry-mi-camera" aria-hidden="true">
                  <GuideSVG gridType="mi" />
                  <i className="cam-corner cam-tl" />
                  <i className="cam-corner cam-tr" />
                  <i className="cam-corner cam-bl" />
                  <i className="cam-corner cam-br" />
                  <span className="entry-mi-glyph font-kaishu">拍</span>
                </span>
                <span className="entry-meta">
                  <span className="entry-title">拍图 / 文档</span>
                  <span className="entry-sub">图片 · PDF · Word · TXT</span>
                </span>
              </button>

              <button
                className="moge-entry"
                type="button"
                aria-expanded={inputMode === "paste"}
                onClick={() => {
                  setInputMode("paste");
                  requestAnimationFrame(() => pasteTextareaRef.current?.focus());
                }}
              >
                <span className="entry-mi-box entry-mi-paste" aria-hidden="true">
                  <GuideSVG gridType="mi" />
                  <span className="entry-mi-glyph font-kaishu">录</span>
                  <i className="paste-caret" />
                </span>
                <span className="entry-meta">
                  <span className="entry-title">粘贴 / 链接</span>
                  <span className="entry-sub">文字或网页链接即成帖</span>
                </span>
              </button>
            </div>

            <section className="examples-bar" aria-label="示例文稿">
              <span className="examples-label">示例</span>
              <div className="examples-links">
                {docs.slice(0, 5).map((doc, idx) => (
                  <button
                    key={doc.id}
                    type="button"
                    className={`example-link${doc.id === previewDocId ? " is-previewing" : ""}`}
                    onMouseEnter={() => handleHoverExample(doc.id)}
                    onFocus={() => handleHoverExample(doc.id)}
                    onClick={() => void openDocInDesk(doc.id)}
                  >
                    <span className="example-num tabular-nums">{String(idx + 1).padStart(2, "0")}</span>
                    <span>{doc.title}</span>
                  </button>
                ))}
              </div>
            </section>
          </section>

          <aside className="rail-right" role="radiogroup" aria-label="纸墨">
            {(Object.keys(THEME_CONFIG) as ThemeKey[]).map((tKey) => (
              <button
                key={tKey}
                type="button"
                className={`vert-nav-item${theme === tKey ? " is-active" : ""}`}
                onClick={(e) => handleSelectTheme(tKey, e)}
              >
                {THEME_CONFIG[tKey].label}
              </button>
            ))}
          </aside>
        </div>
      </main>

      {/* ==================== 视图 B：全屏无冗余宣纸字帖 ==================== */}
      <main className="view view-desk" ref={viewDeskRef} hidden={view !== "desk"}>
        <div className="desk-stage" ref={deskStageRef}>
          <article className="paper-sheet" ref={paperSheetRef} aria-label="电子字帖纸面">
            <div className="paper-watermark" aria-hidden="true">
              {BRAND.name}
            </div>

            <div className="paper-frame" ref={paperFrameRef}>
              <div className="songke-fishtail songke-fishtail-top" aria-hidden="true">
                <svg viewBox="0 0 120 14" fill="currentColor" preserveAspectRatio="none">
                  <rect x="0" y="0" width="120" height="2" />
                  <path d="M52 2 H68 L60 11 Z" />
                </svg>
              </div>

              <header className="sheet-header" ref={sheetHeaderRef}>
                <div className="sheet-left-rail">
                  <button
                    className="sheet-home-seal"
                    type="button"
                    title="返回首页"
                    onClick={() => {
                      setOpenMenu(null);
                      setView("home");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    {BRAND.sealKanji}
                  </button>
                  <div className="sheet-menu-anchor">
                    <button
                      className="sheet-title-trigger"
                      type="button"
                      aria-haspopup="listbox"
                      aria-expanded={openMenu === "doc"}
                      title="切换文稿"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu((m) => (m === "doc" ? null : "doc"));
                      }}
                    >
                      <span className="sheet-title-text">{activeDoc.title}</span>
                      <span className="trigger-caret" aria-hidden="true">
                        ▾
                      </span>
                    </button>
                    {openMenu === "doc" && (
                      <div className="inline-menu" role="listbox" ref={clampOpenMenuRef}>
                        <div className="inline-menu-head">切换文稿</div>
                        <div className="doc-menu-list">
                          {docs.map((doc) => (
                            <button
                              key={doc.id}
                              type="button"
                              className={`doc-menu-item${doc.id === activeDocId ? " is-active" : ""}`}
                              onClick={() => {
                                setOpenMenu(null);
                                void openDocInDesk(doc.id);
                              }}
                            >
                              <span>
                                <span className="doc-menu-title">{doc.title}</span>
                                <span className="doc-menu-sub tabular-nums">
                                  {doc.category} · {countValidChars(doc.content)} 字
                                </span>
                              </span>
                              {doc.id === activeDocId && (
                                <span style={{ color: "var(--accent)", fontSize: "12px" }}>当前</span>
                              )}
                            </button>
                          ))}
                        </div>
                        <div className="inline-menu-foot">
                          <button
                            className="inline-menu-action"
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              setView("home");
                            }}
                          >
                            + 拍图 / 新建文稿
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="sheet-controls" aria-label="字帖参数调节">
                  {/* 1. 纸墨主题 */}
                  <div className="sheet-menu-anchor">
                    <button
                      className="meta-trigger"
                      type="button"
                      aria-expanded={openMenu === "theme"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu((m) => (m === "theme" ? null : "theme"));
                      }}
                    >
                      <span>{THEME_CONFIG[theme].label}</span>
                    </button>
                    {openMenu === "theme" && (
                      <div className="inline-menu inline-menu-right menu-wide" ref={clampOpenMenuRef}>
                        <div className="inline-menu-head">纸墨主题</div>
                        <div className="theme-five" role="radiogroup" aria-label="中式纸墨主题">
                          {(Object.keys(THEME_CONFIG) as ThemeKey[]).map((tKey) => (
                            <button
                              key={tKey}
                              type="button"
                              className={`theme-tile${theme === tKey ? " is-active" : ""}`}
                              onClick={(e) => handleSelectTheme(tKey, e)}
                            >
                              <span className={`tile-chip chip-${tKey}`} />
                              <span className="tile-name">{THEME_CONFIG[tKey].label}</span>
                            </button>
                          ))}
                        </div>

                        <div className="menu-subblock">
                          <span className="menu-sublabel">格线深浅</span>
                          <div className="flat-seg" role="radiogroup" aria-label="格线深浅">
                            {(
                              [
                                ["soft", "清淡"],
                                ["standard", "标准"],
                                ["bold", "加浓"],
                              ] as const
                            ).map(([k, lbl]) => (
                              <button
                                key={k}
                                type="button"
                                className={`flat-seg-btn${gridStrength === k ? " is-active" : ""}`}
                                onClick={() => setGridStrength(k)}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="menu-subblock">
                          <div className="drawer-label-pair">
                            <span className="menu-sublabel">字迹墨色</span>
                            <span className="tabular-nums muted-text">{opacity}%</span>
                          </div>
                          <input
                            className="flat-slider"
                            type="range"
                            min={18}
                            max={100}
                            value={opacity}
                            onChange={(e) => setOpacity(Number(e.target.value))}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <span className="meta-dot" aria-hidden="true">·</span>

                  {/* 2. 硬笔书体 */}
                  <div className="sheet-menu-anchor">
                    <button
                      className="meta-trigger"
                      type="button"
                      aria-expanded={openMenu === "font"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu((m) => (m === "font" ? null : "font"));
                      }}
                    >
                      <span>{currentFontShortLabel}</span>
                    </button>
                    {openMenu === "font" && (
                      <div className="inline-menu inline-menu-right menu-font" ref={clampOpenMenuRef}>
                        <div className="inline-menu-head">
                          <span>临摹书体</span>
                          <label className="link-btn upload-font-label">
                            <input
                              ref={fontFileInputRef}
                              type="file"
                              accept=".ttf,.otf,.woff2"
                              hidden
                              onChange={(e) => void handleCustomFontUpload(e.target.files?.[0])}
                            />
                            <span>+ 本地字体</span>
                          </label>
                        </div>
                        <div className="inline-option-list" role="radiogroup" aria-label="书体选择">
                          {(Object.keys(FONT_CONFIG) as BuiltinFontKey[]).map((fKey) => (
                            <button
                              key={fKey}
                              type="button"
                              className={`inline-opt${font === fKey ? " is-active" : ""}`}
                              onClick={() => void handleSelectFont(fKey)}
                            >
                              <span>{FONT_CONFIG[fKey].label}</span>
                              <span className={`opt-sample font-${fKey}`}>永</span>
                            </button>
                          ))}
                          {customFontName && (
                            <button
                              type="button"
                              className={`inline-opt${font === "custom" ? " is-active" : ""}`}
                              onClick={() => void handleSelectFont("custom")}
                            >
                              <span>{customFontLabel}</span>
                              <span className="opt-sample">永</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <span className="meta-dot" aria-hidden="true">·</span>

                  {/* 3. 字格制式 */}
                  <div className="sheet-menu-anchor">
                    <button
                      className="meta-trigger"
                      type="button"
                      aria-expanded={openMenu === "grid"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu((m) => (m === "grid" ? null : "grid"));
                      }}
                    >
                      <span>{GRID_LABELS[grid]}</span>
                    </button>
                    {openMenu === "grid" && (
                      <div className="inline-menu inline-menu-right menu-narrow" ref={clampOpenMenuRef}>
                        <div className="inline-menu-head">字格制式</div>
                        <div className="inline-option-list" role="radiogroup" aria-label="字格选择">
                          {(Object.keys(GRID_LABELS) as GridKey[]).map((gKey) => (
                            <button
                              key={gKey}
                              type="button"
                              className={`inline-opt${grid === gKey ? " is-active" : ""}`}
                              onClick={() => handleSelectGrid(gKey)}
                            >
                              <span>{GRID_LABELS[gKey]}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <span className="meta-dot" aria-hidden="true">·</span>

                  {/* 4. 每行格数 */}
                  <div className="sheet-menu-anchor">
                    <button
                      className="meta-trigger tabular-nums"
                      type="button"
                      aria-expanded={openMenu === "cols"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu((m) => (m === "cols" ? null : "cols"));
                      }}
                    >
                      <span>{cols}格/行</span>
                    </button>
                    {openMenu === "cols" && (
                      <div className="inline-menu inline-menu-right menu-narrow" ref={clampOpenMenuRef}>
                        <div className="inline-menu-head">每行格数</div>
                        <div className="inline-option-list" role="radiogroup" aria-label="每行格数">
                          {[10, 12, 15, 20].map((c) => (
                            <button
                              key={c}
                              type="button"
                              className={`inline-opt${cols === c ? " is-active" : ""}`}
                              onClick={() => handleSelectCols(c)}
                            >
                              <span>{c} 格 / 行</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <span className="meta-dot" aria-hidden="true">·</span>

                  {/* 5. 每页行数 */}
                  <div className="sheet-menu-anchor">
                    <button
                      className="meta-trigger tabular-nums"
                      type="button"
                      aria-expanded={openMenu === "rows"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu((m) => (m === "rows" ? null : "rows"));
                      }}
                    >
                      <span>{rowsHeaderLabel}</span>
                    </button>
                    {openMenu === "rows" && (
                      <div className="inline-menu inline-menu-right menu-narrow" ref={clampOpenMenuRef}>
                        <div className="inline-menu-head">每页行数</div>
                        <div className="inline-option-list" role="radiogroup" aria-label="每页行数">
                          <button
                            type="button"
                            className={`inline-opt${rowsPerPage === "auto" ? " is-active" : ""}`}
                            onClick={() => handleSelectRowsPerPage("auto")}
                          >
                            <span>自适应</span>
                            <span className="opt-state tabular-nums">
                              {rowsPerPage === "auto" ? `${autoComputedRows}行` : "满屏"}
                            </span>
                          </button>
                          {[6, 8, 10, 12].map((r) => (
                            <button
                              key={r}
                              type="button"
                              className={`inline-opt${rowsPerPage === r ? " is-active" : ""}`}
                              onClick={() => handleSelectRowsPerPage(r)}
                            >
                              <span>{r} 行 / 页</span>
                            </button>
                          ))}
                          <button
                            type="button"
                            className={`inline-opt${rowsPerPage === 0 ? " is-active" : ""}`}
                            onClick={() => handleSelectRowsPerPage(0)}
                          >
                            <span>连续长卷</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <span className="meta-dot" aria-hidden="true">·</span>

                  {/* 6. 更多 */}
                  <div className="sheet-menu-anchor">
                    <button
                      className="meta-trigger"
                      type="button"
                      aria-expanded={openMenu === "more"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu((m) => (m === "more" ? null : "more"));
                      }}
                    >
                      更多
                    </button>
                    {openMenu === "more" && (
                      <div className="inline-menu inline-menu-right menu-narrow" ref={clampOpenMenuRef}>
                        <div className="inline-option-list">
                          <button
                            className="inline-opt"
                            type="button"
                            onClick={() => {
                              setFocusMode((f) => !f);
                              setOpenMenu(null);
                            }}
                          >
                            <span>聚焦行</span>
                            <span className="opt-state">{focusMode ? "开" : "关"}</span>
                          </button>
                          <button
                            className="inline-opt"
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              setZenMode(true);
                            }}
                          >
                            <span>隐去书眉</span>
                            <span className="opt-state">Z</span>
                          </button>
                          <button
                            className="inline-opt"
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              window.print();
                            }}
                          >
                            <span>打印字帖</span>
                          </button>
                          <button
                            className="inline-opt"
                            type="button"
                            onClick={() => openShareModal("link")}
                          >
                            <span>分享 / 传屏</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </header>

              {/* 分享作业附言轻提示条（仅对方带附言分享时显现） */}
              {activeSharedNote && (
                <div className="shared-note-bar">
                  <span>附言：{activeSharedNote}</span>
                  <button
                    className="plain-link"
                    type="button"
                    onClick={() => setActiveSharedNote(null)}
                  >
                    收起
                  </button>
                </div>
              )}

              {/* 字帖网格主体 */}
              <div className="sheet-body-wrap">
                <div className="focus-brush-bar" ref={focusBrushRef} aria-hidden="true" />
                <div
                  className={`sheet-body${focusMode ? " is-focus-mode" : ""}`}
                  ref={sheetBodyRef}
                  data-grid={grid}
                  role="grid"
                  aria-label="字帖网格"
                >
                  {(() => {
                    let slotCursor = 0;
                    return pageRows.map((rowChars, localRowIdx) => {
                      const globalRowIdx = startRowOffset + localRowIdx;
                      const isFocused = focusMode && localRowIdx === focusedRow;
                      const isAdjacent = focusMode && Math.abs(localRowIdx - focusedRow) === 1;
                      const cumulativeBoxes = (globalRowIdx + 1) * cols;

                      return (
                        <div
                          key={`${safePage}-${localRowIdx}`}
                          className={`copy-row${isFocused ? " is-focused-row" : ""}${isAdjacent ? " is-adjacent-row" : ""}`}
                          data-row={localRowIdx}
                          onClick={() => {
                            if (focusMode && focusedRow !== localRowIdx) {
                              setFocusedRow(localRowIdx);
                            }
                          }}
                        >
                          {rowChars.map((ch, cellIdx) => {
                            const mySlotIdx = ch ? slotCursor++ : -1;
                            const isPunct = ch ? PUNCT_REGEX.test(ch) : false;

                            return (
                              <div
                                key={cellIdx}
                                className={`char-cell${ch ? " has-char" : ""}${isPunct ? " is-punct" : ""}`}
                                onClick={(e) => {
                                  if (!ch) return;
                                  if (focusMode && focusedRow !== localRowIdx) return;
                                  e.stopPropagation();
                                  if (!isPunct && mySlotIdx >= 0) openInspect(mySlotIdx);
                                }}
                              >
                                <GuideSVG gridType={grid} />
                                {ch && <span className="char-glyph">{ch}</span>}
                              </div>
                            );
                          })}
                          {grid === "shenlun" && cumulativeBoxes % 100 === 0 && (
                            <span className="row-count-badge">{cumulativeBoxes}字</span>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>

              <footer className="sheet-footer" ref={sheetFooterRef}>
                <div className="footer-left">
                  <span className="tabular-nums muted-text">共 {countValidChars(activeDoc.content)} 字</span>
                  {focusMode && (
                    <span className="focus-row-pager">
                      <span className="meta-dot">·</span>
                      <button
                        className="pager-btn"
                        type="button"
                        title="上一行（↑）"
                        onClick={() => stepFocusRow(focusedRow - 1)}
                      >
                        ↑ 上行
                      </button>
                      <span className="tabular-nums muted-text">第 {focusedRow + 1} 行</span>
                      <button
                        className="pager-btn"
                        type="button"
                        title="下一行（↓）"
                        onClick={() => stepFocusRow(focusedRow + 1)}
                      >
                        下行 ↓
                      </button>
                    </span>
                  )}
                </div>

                {rowsPerPage !== 0 && (
                  <nav className="page-nav" aria-label="字帖翻页">
                    <button
                      className="pager-btn"
                      type="button"
                      disabled={safePage <= 0}
                      title="上一页（←）"
                      onClick={() => goToPage(safePage - 1)}
                    >
                      ‹ 上一页
                    </button>
                    <span className="page-indicator tabular-nums">
                      第 {safePage + 1} / {totalPages} 页
                    </span>
                    <button
                      className="pager-btn"
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      title="下一页（→）"
                      onClick={() => goToPage(safePage + 1)}
                    >
                      下一页 ›
                    </button>
                  </nav>
                )}
              </footer>

              <div className="songke-fishtail songke-fishtail-bottom" aria-hidden="true">
                <svg viewBox="0 0 120 14" fill="currentColor" preserveAspectRatio="none">
                  <path d="M52 12 H68 L60 3 Z" />
                  <rect x="0" y="12" width="120" height="2" />
                </svg>
              </div>
            </div>
          </article>
        </div>
      </main>

      {/* ==================== 弹层 0：粘贴文稿 / 识字扫描 / 识字校对 ==================== */}
      {inputMode && (
        <div
          className="modal-mask"
          role="dialog"
          aria-modal="true"
          aria-label="文稿录入与识字"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeInputModal();
          }}
        >
          <div className="modal-box input-box">
            {inputMode === "paste" && (() => {
              const detectedUrl = extractSingleUrl(pasteText);
              return (
                <div>
                  <div className="sheet-modal-head">
                    <div className="sheet-modal-title">
                      <span className="modal-dot" aria-hidden="true" />
                      <h2>{detectedUrl ? "提取网页正文" : "粘贴文稿 / 链接"}</h2>
                      <span className="modal-micro">{detectedUrl ? "URL" : "INPUT"}</span>
                    </div>
                    <button className="plain-link" type="button" onClick={closeInputModal}>
                      关闭
                    </button>
                  </div>
                  <div className="sheet-modal-body">
                    <input
                      className="hairline-input"
                      type="text"
                      placeholder="题名（可空，网页将自动读取标题）"
                      value={pasteTitle}
                      onChange={(e) => setPasteTitle(e.target.value)}
                    />
                    <textarea
                      ref={pasteTextareaRef}
                      className="hairline-textarea"
                      rows={6}
                      placeholder="粘贴需要抄写的文字，或直接贴入 https:// 文章链接……"
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                    />
                  </div>
                  <div className="sheet-modal-foot">
                    <span className="tabular-nums muted-text">
                      {detectedUrl ? "检测到网页链接 · 零 AI 费用抽取正文" : `${countValidChars(pasteText)} 字`}
                    </span>
                    {detectedUrl ? (
                      <button
                        className="ink-link-btn"
                        type="button"
                        disabled={fetchingUrl}
                        onClick={() => void handleFetchWebUrl(detectedUrl)}
                      >
                        {fetchingUrl ? "提取中…" : "提取网页正文 →"}
                      </button>
                    ) : (
                      <button
                        className="ink-link-btn"
                        type="button"
                        onClick={() =>
                          void createDocAndLaunch({
                            title: pasteTitle,
                            content: pasteText,
                            category: "摘抄",
                          })
                        }
                      >
                        展卷成帖 →
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {inputMode === "scanned-pdf" && pendingScannedPdf && (
              <div>
                <div className="sheet-modal-head">
                  <div className="sheet-modal-title">
                    <span className="modal-dot" aria-hidden="true" />
                    <h2>扫描版 PDF 选页识字</h2>
                    <span className="modal-micro">PDF OCR</span>
                  </div>
                  <button className="plain-link" type="button" onClick={closeInputModal}>
                    关闭
                  </button>
                </div>
                <div className="sheet-modal-body">
                  <p className="sync-desc" style={{ margin: 0 }}>
                    「{pendingScannedPdf.title}」为纯图片扫描版（共 {pendingScannedPdf.pageCount} 页），为节省识字额度每次可任选 1 页识别。
                  </p>
                  <div className="pdf-page-picker">
                    <span className="muted-text" style={{ fontSize: "13px" }}>
                      识别第
                    </span>
                    <input
                      className="pdf-page-input tabular-nums"
                      type="number"
                      min={1}
                      max={pendingScannedPdf.pageCount}
                      value={scannedPdfPage}
                      onChange={(e) => {
                        const v = Math.max(1, Math.min(pendingScannedPdf.pageCount, Number(e.target.value) || 1));
                        setScannedPdfPage(v);
                      }}
                    />
                    <span className="muted-text tabular-nums" style={{ fontSize: "13px" }}>
                      / {pendingScannedPdf.pageCount} 页
                    </span>
                  </div>
                </div>
                <div className="sheet-modal-foot">
                  <button
                    className="plain-link"
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    换个文件
                  </button>
                  <button
                    className="ink-link-btn"
                    type="button"
                    onClick={() => void handleRunScannedPdfPage()}
                  >
                    识别此页 →
                  </button>
                </div>
              </div>
            )}

            {inputMode === "scanning" && (
              <div>
                <div className="sheet-modal-head">
                  <div className="sheet-modal-title">
                    <span className="modal-dot" aria-hidden="true" />
                    <h2>正在识字</h2>
                    <span className="modal-micro">SCAN</span>
                  </div>
                  <button className="plain-link" type="button" onClick={closeInputModal}>
                    取消
                  </button>
                </div>
                <div className="ocr-scanning-body">
                  <div className="scan-sheet-box">
                    <div className="scan-sheet-head">{scanHeader}</div>
                    <div className="scan-sheet-lines">
                      {scanLines.map((l, i) => (
                        <div key={i}>{l}</div>
                      ))}
                    </div>
                    <div className="scan-beam" aria-hidden="true" />
                  </div>
                  <div className="scan-status-line">
                    <span className="scan-spinner" aria-hidden="true" />
                    <span>{scanStatus}</span>
                  </div>
                </div>
              </div>
            )}

            {inputMode === "result" && pendingOcr && (
              <div>
                <div className="sheet-modal-head">
                  <div className="sheet-modal-title">
                    <span className="modal-dot" aria-hidden="true" />
                    <h2>识字校对</h2>
                    <span className="modal-micro">PROOFREAD</span>
                  </div>
                  <button className="plain-link" type="button" onClick={closeInputModal}>
                    关闭
                  </button>
                </div>
                <div className="sheet-modal-body">
                  <div className="ocr-source-strip">
                    <div className="source-preview-mini">
                      {pendingOcr.uploadedUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={pendingOcr.uploadedUrl} alt="上传文稿预览" />
                      ) : (
                        <>
                          <div className="thumb-mock-title">{pendingOcr.title}</div>
                          <div className="thumb-mock-body">{pendingOcr.rawText}</div>
                        </>
                      )}
                    </div>
                    <div className="ocr-source-meta">
                      <input
                        className="hairline-input"
                        type="text"
                        placeholder="文稿题名"
                        value={ocrTitle}
                        onChange={(e) => setOcrTitle(e.target.value)}
                      />
                      <div className="ocr-hint-row">
                        <span className="muted-text">
                          {GRID_LABELS[pendingOcr.recommendedGrid]} · {FONT_CONFIG[pendingOcr.recommendedFont].label}
                        </span>
                        <span className="tabular-nums muted-text">{countValidChars(ocrText)} 字</span>
                      </div>
                    </div>
                  </div>
                  <textarea
                    className="hairline-textarea"
                    rows={6}
                    spellCheck={false}
                    value={ocrText}
                    onChange={(e) => setOcrText(e.target.value)}
                  />
                  <div className="checkbox-row">
                    <label className="flat-check">
                      <input
                        type="checkbox"
                        checked={ocrIndent}
                        onChange={(e) => setOcrIndent(e.target.checked)}
                      />
                      <span>段首空两格</span>
                    </label>
                    <label className="flat-check">
                      <input
                        type="checkbox"
                        checked={ocrCleanNoise}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setOcrCleanNoise(checked);
                          setOcrText(checked ? cleanNoiseText(pendingOcr.rawText) : pendingOcr.rawText);
                        }}
                      />
                      <span>自动去页码</span>
                    </label>
                  </div>
                  {pendingOcr.notice && <p className="sync-notice">{pendingOcr.notice}</p>}
                </div>
                <div className="sheet-modal-foot">
                  <button
                    className="plain-link"
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    重选文件
                  </button>
                  <button
                    className="ink-link-btn"
                    type="button"
                    onClick={() =>
                      void createDocAndLaunch({
                        title: ocrTitle,
                        content: ocrText,
                        category: pendingOcr.category,
                        grid: pendingOcr.recommendedGrid,
                        cols: pendingOcr.recommendedCols,
                        font: pendingOcr.recommendedFont,
                        indent: ocrIndent,
                      })
                    }
                  >
                    铺纸开抄 →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== 弹层 1：单字精析 + 三款硬笔对照 + 水洗试写板 ==================== */}
      {inspectOpen && (
        <div
          className="modal-mask"
          role="dialog"
          aria-modal="true"
          aria-label="单字精析"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectOpen(false);
          }}
        >
          <div className="modal-box inspect-box">
            <div className="sheet-modal-head">
              <div className="sheet-modal-title">
                <span className="modal-dot" aria-hidden="true" />
                <h2>「{inspectedChar}」字精析</h2>
                <span className="modal-micro">INSPECT</span>
              </div>
              <button className="plain-link" type="button" onClick={() => setInspectOpen(false)}>
                关闭
              </button>
            </div>

            <div className="inspect-layout">
              <div className="inspect-left">
                <div className="big-mi-box">
                  <svg className="big-mi-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                    <line x1="50" y1="0" x2="50" y2="100" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                    <line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                    <line x1="0" y1="0" x2="100" y2="100" stroke="currentColor" strokeWidth="1" strokeDasharray="2.8 3" vectorEffect="non-scaling-stroke" />
                    <line x1="100" y1="0" x2="0" y2="100" stroke="currentColor" strokeWidth="1" strokeDasharray="2.8 3" vectorEffect="non-scaling-stroke" />
                  </svg>
                  <span
                    className="inspect-ghost"
                    style={{ fontFamily: FONT_CONFIG[inspectCompareFont].family }}
                  >
                    {inspectedChar}
                  </span>
                  <canvas
                    ref={practiceCanvasRef}
                    id="practice-canvas"
                    className={`practice-canvas${isWashingCanvas ? " is-washing" : ""}`}
                    width={520}
                    height={520}
                    onPointerDown={(e) => {
                      const canvas = practiceCanvasRef.current;
                      const ctx = canvas?.getContext("2d");
                      if (!canvas || !ctx) return;
                      canvas.setPointerCapture(e.pointerId);
                      const pt = getCanvasPoint(e);
                      drawStateRef.current = { drawing: true, last: pt, time: performance.now() };
                      ctx.fillStyle = getComputedStyle(document.documentElement)
                        .getPropertyValue("--ink-primary")
                        .trim();
                      ctx.beginPath();
                      ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
                      ctx.fill();
                    }}
                    onPointerMove={(e) => {
                      if (!drawStateRef.current.drawing || !drawStateRef.current.last) return;
                      const canvas = practiceCanvasRef.current;
                      const ctx = canvas?.getContext("2d");
                      if (!canvas || !ctx) return;
                      const pt = getCanvasPoint(e);
                      const now = performance.now();
                      const last = drawStateRef.current.last;
                      const velocity =
                        Math.hypot(pt.x - last.x, pt.y - last.y) / Math.max(1, now - drawStateRef.current.time);
                      const width = Math.max(4.5, Math.min(16, 14 - velocity * 3.8 + pt.pressure * 3));
                      ctx.strokeStyle = getComputedStyle(document.documentElement)
                        .getPropertyValue("--ink-primary")
                        .trim();
                      ctx.lineWidth = width;
                      ctx.lineCap = "round";
                      ctx.lineJoin = "round";
                      ctx.beginPath();
                      ctx.moveTo(last.x, last.y);
                      ctx.lineTo(pt.x, pt.y);
                      ctx.stroke();
                      drawStateRef.current.last = pt;
                      drawStateRef.current.time = now;
                    }}
                    onPointerUp={() => {
                      drawStateRef.current.drawing = false;
                      drawStateRef.current.last = null;
                    }}
                    onPointerCancel={() => {
                      drawStateRef.current.drawing = false;
                      drawStateRef.current.last = null;
                    }}
                  />
                </div>
                <div className="canvas-bar">
                  <span className="muted-text">鼠标或 Pencil 试写</span>
                  <button className="plain-link" type="button" onClick={washPracticeCanvas}>
                    水洗清墨
                  </button>
                </div>
              </div>

              <div className="inspect-right">
                <div className="inspect-tags">
                  {inspectedGuide.tags.map((tag, i) => (
                    <React.Fragment key={tag}>
                      {i > 0 && <span className="meta-dot">·</span>}
                      <span>{tag}</span>
                    </React.Fragment>
                  ))}
                </div>
                <p className="inspect-tip">{inspectedGuide.tip}</p>

                <div className="compare-block">
                  <div className="compare-head">硬笔书体对照</div>
                  <div className="compare-three">
                    {(
                      [
                        ["kaishu", "张清平楷"],
                        ["xingkai", "张清平行"],
                        ["maoken", "猫啃硬楷"],
                      ] as const
                    ).map(([fKey, label]) => (
                      <button
                        key={fKey}
                        type="button"
                        className={`compare-cell${inspectCompareFont === fKey ? " is-active" : ""}`}
                        onClick={() => setInspectCompareFont(fKey)}
                      >
                        <span className={`compare-glyph font-${fKey}`}>{inspectedChar}</span>
                        <span className="compare-label">{label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="sheet-modal-foot">
              <button className="pager-btn" type="button" onClick={() => stepInspect(-1)}>
                ← 上一字
              </button>
              <span className="tabular-nums muted-text">
                {inspectIndex + 1} / {charSlots.length}
              </span>
              <button className="pager-btn" type="button" onClick={() => stepInspect(1)}>
                下一字 →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 弹层 2：统一「分享」弹层（发给他人 / 布置作业 + 跨端传屏） ==================== */}
      {syncModalOpen && (() => {
        const currentTargetDoc = view === "desk" ? activeDoc : previewDoc;
        const shareUrl =
          generatedShareCode && typeof window !== "undefined"
            ? `${window.location.origin}/?s=${generatedShareCode}`
            : "";

        return (
          <div
            className="modal-mask"
            role="dialog"
            aria-modal="true"
            aria-label="分享字帖"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSyncModalOpen(false);
            }}
          >
            <div className="modal-box sync-box">
              <div className="sheet-modal-head" style={{ marginBottom: "14px" }}>
                <div className="sheet-modal-title">
                  <span className="modal-dot" aria-hidden="true" />
                  <h2>分享字帖</h2>
                  <span className="modal-micro">SHARE</span>
                </div>
                <button className="plain-link" type="button" onClick={() => setSyncModalOpen(false)}>
                  关闭
                </button>
              </div>

              <div className="share-tabs" role="tablist" aria-label="分享方式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={shareTab === "link"}
                  className={`share-tab${shareTab === "link" ? " is-active" : ""}`}
                  onClick={() => setShareTab("link")}
                >
                  链接分享
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={shareTab === "sync"}
                  className={`share-tab${shareTab === "sync" ? " is-active" : ""}`}
                  onClick={() => setShareTab("sync")}
                >
                  跨端传屏
                </button>
              </div>

              {shareTab === "link" ? (
                <div className="sheet-modal-body">
                  <div className="share-doc-summary">
                    <span className="share-doc-title">{currentTargetDoc.title}</span>
                    <span className="share-doc-meta tabular-nums">
                      {GRID_LABELS[grid]} · {cols}格/行 · {currentFontShortLabel}
                    </span>
                  </div>

                  <input
                    className="hairline-input"
                    type="text"
                    maxLength={80}
                    placeholder="作业附言或练习要求（选填，如：今晚临摹一遍）"
                    value={shareNoteInput}
                    onChange={(e) => {
                      setShareNoteInput(e.target.value);
                      setGeneratedShareCode(null);
                    }}
                  />

                  {generatedShareCode ? (
                    <div className="share-result-box">
                      <div>
                        <div className="share-link-url">{shareUrl}</div>
                        <div className="share-action-row">
                          <button
                            className="plain-link"
                            type="button"
                            onClick={async () => {
                              const ok = await copyTextReliable(shareUrl);
                              showToast(ok ? "已复制分享链接" : "复制失败，请手动选中链接");
                            }}
                          >
                            复制链接
                          </button>
                          <button
                            className="plain-link"
                            type="button"
                            onClick={async () => {
                              const noteLine = shareNoteInput.trim() ? `\n要求：${shareNoteInput.trim()}` : "";
                              const msg = `【随抄帖】《${currentTargetDoc.title}》${noteLine}\n点开即临摹：${shareUrl}`;
                              const ok = await copyTextReliable(msg);
                              showToast(ok ? "已复制微信分享文案" : "复制失败，请重试");
                            }}
                          >
                            复制微信文案
                          </button>
                        </div>
                      </div>
                      <div
                        className="sync-qr"
                        style={{ width: "96px", height: "96px" }}
                        aria-label="分享链接二维码"
                        dangerouslySetInnerHTML={{ __html: shareQrSvg }}
                      />
                    </div>
                  ) : (
                    <p className="sync-desc" style={{ margin: 0 }}>
                      生成专属字帖链接发给学生、家长或朋友，对方打开即还原当前字格与书体（7 天内有效）。
                    </p>
                  )}

                  <div className="sheet-modal-foot" style={{ marginTop: "8px" }}>
                    <span className="muted-text" style={{ fontSize: "12px" }}>
                      {generatedShareCode ? "7 天有效 · 扫码或点链接即开" : `共 ${countValidChars(currentTargetDoc.content)} 字`}
                    </span>
                    <button
                      className="ink-link-btn"
                      type="button"
                      disabled={syncBusy}
                      onClick={() => void handleGenerateShareLink()}
                    >
                      {syncBusy ? "生成中…" : generatedShareCode ? "重新生成并复制 →" : "生成并复制链接 →"}
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="sync-grid">
                    <div className="sync-code-col">
                      <div className="sync-label">本案头传屏码</div>
                      <div className="sync-mi-code tabular-nums" aria-label={`传屏码 ${deskSyncCode}`}>
                        {syncDigits.map((digit, i) => (
                          <span className="sync-mi-cell" key={i}>
                            <GuideSVG gridType="mi" />
                            <span>{digit}</span>
                          </span>
                        ))}
                      </div>
                      <p className="sync-desc">
                        手机拍图后推送至此码，在 iPad / Mac 扫码或输入四位码即可 24 小时内秒开。
                      </p>
                    </div>

                    <div
                      className="sync-qr"
                      aria-label="传屏二维码"
                      dangerouslySetInnerHTML={{ __html: syncQrSvg }}
                    />
                  </div>

                  <div className="sync-pull-row">
                    <span className="muted-text" style={{ fontSize: "12px" }}>
                      输入对方传屏码
                    </span>
                    <input
                      className="sync-code-input tabular-nums"
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="0000"
                      value={pullCodeInput}
                      onChange={(e) => setPullCodeInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handlePullFromSyncCode();
                      }}
                    />
                    <button
                      className="plain-link"
                      type="button"
                      disabled={syncBusy}
                      onClick={() => void handlePullFromSyncCode()}
                    >
                      拉取展卷 →
                    </button>
                  </div>

                  {syncStatusHint && (
                    <p className="sync-notice" style={{ marginTop: "10px" }}>
                      {syncStatusHint}
                    </p>
                  )}

                  <div className="sheet-modal-foot">
                    <div style={{ display: "flex", gap: "14px", alignItems: "center" }}>
                      <button
                        className="plain-link"
                        type="button"
                        onClick={async () => {
                          const url = `${window.location.origin}/?sync=${deskSyncCode}`;
                          const ok = await copyTextReliable(url);
                          showToast(ok ? `已复制传屏链接（${deskSyncCode}）` : "复制失败，请重试");
                        }}
                      >
                        复制链接
                      </button>
                      <button
                        className="plain-link"
                        type="button"
                        onClick={() => void handleDemoPhonePush()}
                      >
                        示例推屏
                      </button>
                    </div>
                    <button
                      className="ink-link-btn"
                      type="button"
                      disabled={syncBusy}
                      onClick={() => void handlePushCurrentToSync()}
                    >
                      {syncBusy ? "同步中…" : "推送当前文稿 →"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* 主题切换诗意轻韵浮现 */}
      {whisper && (
        <div key={whisper.key} className="theme-whisper is-showing" aria-hidden="true">
          <span className="theme-whisper-name">{whisper.name}</span>
          <span className="theme-whisper-sub">{whisper.sub}</span>
        </div>
      )}

      {toastMsg && (
        <div className="toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}
    </>
  );
}
