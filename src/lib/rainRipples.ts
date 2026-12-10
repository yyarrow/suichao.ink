interface Ripple {
  x: number;
  y: number;
  born: number;
  duration: number;
  maxRadius: number;
  rings: number;
  alpha: number;
}

function parseCssColorToRGB(colorStr: string): string {
  const s = (colorStr || "").trim();
  if (s.startsWith("#")) {
    const hex =
      s.length === 4
        ? s
            .slice(1)
            .split("")
            .map((c) => c + c)
            .join("")
        : s.slice(1);
    const num = parseInt(hex, 16);
    if (!Number.isNaN(num)) {
      return `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`;
    }
  }
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) return `${m[1]}, ${m[2]}, ${m[3]}`;
  return "27, 27, 25";
}

/**
 * Lightweight full-viewport raindrop ripple canvas for the Home gallery whitespace only.
 * Auto-sleeps (0% CPU) when no ripples are active.
 */
export function mountRainRipples(
  canvas: HTMLCanvasElement,
  isHomeView: () => boolean
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return { refreshColor: () => {}, clear: () => {}, destroy: () => {} };

  let colorRGB = "27, 27, 25";
  const ripples: Ripple[] = [];
  let rafId: number | null = null;
  let lastX = -999;
  let lastY = -999;
  let lastSpawn = 0;
  let pauseTimer: ReturnType<typeof setTimeout> | null = null;

  const prefersReduced = () =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const refreshColor = () => {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent");
    colorRGB = parseCssColorToRGB(accent);
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const drawFrame = (now: number) => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      const age = now - rp.born;
      if (age >= rp.duration) {
        ripples.splice(i, 1);
        continue;
      }
      const t = age / rp.duration;

      if (t < 0.24) {
        const ct = t / 0.24;
        const coreR = 2 + ct * 7;
        const coreAlpha = (1 - ct) * rp.alpha * 0.45;
        const grad = ctx.createRadialGradient(rp.x, rp.y, 0, rp.x, rp.y, coreR);
        grad.addColorStop(0, `rgba(${colorRGB}, ${coreAlpha})`);
        grad.addColorStop(1, `rgba(${colorRGB}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, coreR, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let ringIdx = 0; ringIdx < rp.rings; ringIdx++) {
        const delay = ringIdx * 0.16;
        if (t <= delay) continue;
        const rt = Math.min(1, (t - delay) / (1 - delay));
        const eased = 1 - Math.pow(1 - rt, 2.35);
        const radius = 2.5 + eased * (rp.maxRadius * (1 - ringIdx * 0.18));
        const fade = Math.pow(1 - rt, 1.85);
        const alpha = rp.alpha * fade * (ringIdx === 0 ? 1 : ringIdx === 1 ? 0.56 : 0.32);

        if (alpha < 0.004) continue;
        ctx.strokeStyle = `rgba(${colorRGB}, ${alpha.toFixed(4)})`;
        ctx.lineWidth = ringIdx === 0 ? 0.95 : 0.65;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (ripples.length > 0) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      rafId = null;
    }
  };

  const spawnRipple = (
    x: number,
    y: number,
    opts: { maxRadius?: number; rings?: number; alpha?: number; duration?: number } = {}
  ) => {
    if (!isHomeView() || prefersReduced()) return;
    if (ripples.length >= 14) ripples.shift();
    ripples.push({
      x,
      y,
      born: performance.now(),
      duration: (opts.duration || 1280) + Math.random() * 220,
      maxRadius: opts.maxRadius || 34 + Math.random() * 18,
      rings: opts.rings || 2,
      alpha: opts.alpha || 0.2,
    });
    if (rafId === null) {
      rafId = requestAnimationFrame(drawFrame);
    }
  };

  const isQuietOpenArea = (target: EventTarget | null): boolean => {
    if (!isHomeView() || !(target instanceof Element)) return false;
    return !target.closest(
      "button, a, input, textarea, label, .inline-menu, .modal-box, .specimen-ribbon, #practice-canvas"
    );
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || prefersReduced()) return;
    if (pauseTimer) clearTimeout(pauseTimer);
    if (!isQuietOpenArea(e.target)) return;

    const x = e.clientX;
    const y = e.clientY;
    const now = performance.now();
    if (Math.hypot(x - lastX, y - lastY) >= 46 && now - lastSpawn >= 115) {
      lastX = x;
      lastY = y;
      lastSpawn = now;
      spawnRipple(x, y, {
        maxRadius: 30 + Math.random() * 18,
        rings: 2,
        alpha: 0.19,
        duration: 1220,
      });
    }

    pauseTimer = setTimeout(() => {
      const el = document.elementFromPoint(x, y);
      if (isQuietOpenArea(el)) {
        spawnRipple(x, y, { maxRadius: 46, rings: 3, alpha: 0.17, duration: 1480 });
      }
    }, 480);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (!isQuietOpenArea(e.target)) return;
    spawnRipple(e.clientX, e.clientY, {
      maxRadius: 56,
      rings: 3,
      alpha: 0.24,
      duration: 1420,
    });
  };

  const clear = () => {
    if (pauseTimer) clearTimeout(pauseTimer);
    ripples.length = 0;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  };

  resize();
  refreshColor();
  window.addEventListener("resize", resize);
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerdown", onPointerDown);

  return {
    refreshColor,
    clear,
    destroy: () => {
      clear();
      window.removeEventListener("resize", resize);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerdown", onPointerDown);
    },
  };
}
