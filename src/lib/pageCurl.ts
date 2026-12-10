import type { ThemeKey } from "./types";

interface Point {
  x: number;
  y: number;
}

function clipPolygonHalfPlane(
  poly: Point[],
  mx: number,
  my: number,
  nx: number,
  ny: number,
  keepNegative: boolean
): Point[] {
  const out: Point[] = [];
  const n = poly.length;
  if (n === 0) return out;
  const evalSide = (p: Point) => (p.x - mx) * nx + (p.y - my) * ny;
  const isInside = (d: number) => (keepNegative ? d <= 1e-4 : d >= -1e-4);

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = evalSide(a);
    const db = evalSide(b);
    const inA = isInside(da);
    const inB = isInside(db);

    if (inA && inB) {
      out.push(b);
    } else if (inA && !inB) {
      const t = da / (da - db);
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    } else if (!inA && inB) {
      const t = da / (da - db);
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
      out.push(b);
    }
  }
  return out;
}

function createCleanSheetClone(sourceSheet: HTMLElement): HTMLElement {
  const clone = sourceSheet.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  clone.querySelectorAll(".inline-menu").forEach((el) => el.remove());
  clone.classList.remove("is-unrolling");
  clone.classList.add("paper-curl-clone");
  const currentFont = getComputedStyle(document.documentElement).getPropertyValue("--char-font");
  clone.style.setProperty("--char-font", currentFont);
  return clone;
}

export interface PageCurlController {
  run: (opts: {
    stage: HTMLElement;
    sheet: HTMLElement;
    theme: ThemeKey;
    direction?: "next" | "prev";
    beforeReveal?: () => Promise<void>;
    onCommit: () => void;
  }) => Promise<void>;
  cancel: () => void;
}

export function createPageCurlController(): PageCurlController {
  let tokenCounter = 0;
  let activeCleanup: (() => void) | null = null;

  const cancel = () => {
    tokenCounter += 1;
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
  };

  const run: PageCurlController["run"] = async ({
    stage,
    sheet,
    theme,
    direction = "next",
    beforeReveal,
    onCommit,
  }) => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      if (beforeReveal) await beforeReveal();
      onCommit();
      return;
    }

    const token = ++tokenCounter;
    if (beforeReveal) {
      await beforeReveal();
      if (token !== tokenCounter) return;
    }

    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    const W = sheet.offsetWidth;
    const H = sheet.offsetHeight;
    if (!W || !H) {
      onCommit();
      return;
    }

    const isPrev = direction === "prev";
    let topClone: HTMLElement;
    let extraUnderlay: HTMLElement | null = null;

    if (!isPrev) {
      topClone = createCleanSheetClone(sheet);
      onCommit();
    } else {
      extraUnderlay = createCleanSheetClone(sheet);
      extraUnderlay.style.zIndex = "4";
      onCommit();
      // Wait 1 micro-frame so React commits the new DOM before cloning it for reverse curl
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      if (token !== tokenCounter) {
        extraUnderlay.remove();
        return;
      }
      topClone = createCleanSheetClone(sheet);
      topClone.style.zIndex = "5";
      stage.appendChild(extraUnderlay);
    }

    stage.appendChild(topClone);

    const pad = 48;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement("canvas");
    canvas.className = "page-curl-canvas";
    canvas.style.left = `${-pad}px`;
    canvas.style.top = `${-pad}px`;
    canvas.style.width = `${W + pad * 2}px`;
    canvas.style.height = `${H + pad * 2}px`;
    canvas.width = Math.round((W + pad * 2) * dpr);
    canvas.height = Math.round((H + pad * 2) * dpr);
    stage.appendChild(canvas);

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      extraUnderlay?.remove();
      topClone.remove();
      canvas.remove();
      return;
    }

    const rootCS = getComputedStyle(document.documentElement);
    const paperBg = rootCS.getPropertyValue("--paper-bg").trim() || "#f8f8f6";
    const gridFrame = rootCS.getPropertyValue("--grid-frame").trim() || "rgba(0,0,0,0.22)";
    const isDark = theme === "songyan";

    const rectPoly: Point[] = [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: H },
      { x: 0, y: H },
    ];

    const diag = Math.hypot(W, H);
    const P0 = { x: W - 2, y: H - 2 };
    const P1 = { x: W * 0.22, y: H * 0.48 };
    const P2 = { x: -diag * 1.06, y: H * 0.24 };

    // Strong quartic ease-in-out for slow delicate corner lift and soft settle
    const easeInOutCurl = (t: number) =>
      t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;

    const DURATION = 940;
    const startTime = performance.now();
    let rafId: number | null = null;

    const cleanup = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      extraUnderlay?.remove();
      topClone.remove();
      canvas.remove();
    };
    activeCleanup = cleanup;

    const drawCurlAt = (u: number) => {
      const inv = 1 - u;
      const px = inv * inv * P0.x + 2 * inv * u * P1.x + u * u * P2.x;
      const py = inv * inv * P0.y + 2 * inv * u * P1.y + u * u * P2.y;

      const dx = W - px;
      const dy = H - py;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;
      const mx = (W + px) * 0.5;
      const my = (H + py) * 0.5;

      const keepPoly = clipPolygonHalfPlane(rectPoly, mx, my, nx, ny, true);
      const peelPoly = clipPolygonHalfPlane(rectPoly, mx, my, nx, ny, false);

      if (keepPoly.length >= 3) {
        topClone.style.clipPath = `polygon(${keepPoly.map((p) => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join(", ")})`;
        topClone.style.opacity = "1";
      } else {
        topClone.style.clipPath = "polygon(0 0, 0 0, 0 0)";
        topClone.style.opacity = "0";
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W + pad * 2, H + pad * 2);

      if (peelPoly.length < 3) return;

      let maxPeelDepth = 0;
      const backPoly = peelPoly.map((v) => {
        const s = (v.x - mx) * nx + (v.y - my) * ny;
        if (s > maxPeelDepth) maxPeelDepth = s;
        return { x: v.x - 2 * s * nx, y: v.y - 2 * s * ny };
      });
      if (maxPeelDepth < 1.5) return;

      const edgeFade = u > 0.84 ? Math.max(0, 1 - (u - 0.84) / 0.16) : 1;
      const startFade = u < 0.08 ? u / 0.08 : 1;
      const globalFade = Math.min(edgeFade, startFade);
      if (globalFade <= 0.005) return;

      ctx.save();
      ctx.translate(pad, pad);
      ctx.globalAlpha = globalFade;

      // Cast shadow onto revealed new page
      const underShadowDepth = Math.min(115, 22 + maxPeelDepth * 0.34);
      ctx.save();
      ctx.beginPath();
      peelPoly.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.clip();

      const underGrad = ctx.createLinearGradient(
        mx,
        my,
        mx + nx * underShadowDepth,
        my + ny * underShadowDepth
      );
      underGrad.addColorStop(0, isDark ? "rgba(0, 0, 0, 0.56)" : "rgba(26, 20, 12, 0.24)");
      underGrad.addColorStop(0.28, isDark ? "rgba(0, 0, 0, 0.26)" : "rgba(26, 20, 12, 0.10)");
      underGrad.addColorStop(0.65, isDark ? "rgba(0, 0, 0, 0.07)" : "rgba(26, 20, 12, 0.025)");
      underGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = underGrad;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();

      // Curled Xuan paper backside body + soft lifted drop shadow
      ctx.save();
      ctx.shadowColor = isDark ? "rgba(0, 0, 0, 0.55)" : "rgba(28, 22, 14, 0.22)";
      ctx.shadowBlur = Math.min(34, 10 + maxPeelDepth * 0.09);
      ctx.shadowOffsetX = -nx * 7;
      ctx.shadowOffsetY = -ny * 7;

      ctx.beginPath();
      backPoly.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = paperBg;
      ctx.fill();
      ctx.restore();

      // Smooth single cylindrical illumination across the full curled flap
      ctx.save();
      ctx.beginPath();
      backPoly.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.clip();

      const curlGradLen = Math.max(64, maxPeelDepth * 1.02);
      const curlGrad = ctx.createLinearGradient(
        mx,
        my,
        mx - nx * curlGradLen,
        my - ny * curlGradLen
      );
      if (isDark) {
        curlGrad.addColorStop(0, "rgba(0, 0, 0, 0.48)");
        curlGrad.addColorStop(0.12, "rgba(220, 204, 165, 0.08)");
        curlGrad.addColorStop(0.28, "rgba(240, 228, 198, 0.15)");
        curlGrad.addColorStop(0.65, "rgba(18, 28, 38, 0.10)");
        curlGrad.addColorStop(1, "rgba(0, 0, 0, 0.24)");
      } else {
        curlGrad.addColorStop(0, "rgba(30, 24, 16, 0.23)");
        curlGrad.addColorStop(0.08, "rgba(30, 24, 16, 0.05)");
        curlGrad.addColorStop(0.22, "rgba(255, 254, 250, 0.76)");
        curlGrad.addColorStop(0.46, "rgba(255, 253, 248, 0.18)");
        curlGrad.addColorStop(0.84, "rgba(30, 24, 16, 0.04)");
        curlGrad.addColorStop(1, "rgba(30, 24, 16, 0.09)");
      }
      ctx.fillStyle = curlGrad;
      ctx.fillRect(-pad, -pad, W + pad * 2, H + pad * 2);

      ctx.strokeStyle = gridFrame;
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    };

    return new Promise<void>((resolve) => {
      const tick = (now: number) => {
        if (token !== tokenCounter) {
          resolve();
          return;
        }
        const raw = Math.min(1, (now - startTime) / DURATION);
        const eased = easeInOutCurl(raw);
        const u = isPrev ? 1 - eased : eased;
        drawCurlAt(u);

        if (raw < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          cleanup();
          if (activeCleanup === cleanup) activeCleanup = null;
          resolve();
        }
      };
      drawCurlAt(isPrev ? 1 : 0);
      rafId = requestAnimationFrame(tick);
    });
  };

  return { run, cancel };
}
