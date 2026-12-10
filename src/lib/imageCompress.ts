/**
 * Client-side document photo preprocessor for cost-efficient & high-accuracy Chinese OCR:
 * 1. Downscales to max 1280px longest edge (minimizes Vision LLM image tiles & tokens).
 * 2. Converts to perceptual grayscale + percentile contrast stretch (whitens uneven shadows, sharpens ink strokes).
 * 3. Encodes compact JPEG (~70-180 KB vs 4-8 MB raw phone photo), dramatically cutting upload latency and API cost.
 */
export async function compressImageForOcr(
  file: File,
  maxEdge = 1280,
  quality = 0.74
): Promise<{ dataUrl: string; mimeType: string; bytes: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas context unavailable");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    // Document enhancement pass: perceptual grayscale + auto paper-whitening contrast stretch
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    const hist = new Uint32Array(256);
    const pixelCount = width * height;

    // Sample stride to compute luminance histogram quickly even on large canvases
    const stride = pixelCount > 250000 ? 4 : 1;
    let sampled = 0;
    for (let i = 0; i < data.length; i += 4 * stride) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      hist[lum] += 1;
      sampled += 1;
    }

    // Find 2% ink floor and 90% paper background ceiling for clean shadow removal
    const lowTarget = Math.floor(sampled * 0.02);
    const highTarget = Math.floor(sampled * 0.90);
    let acc = 0;
    let low = 12;
    let high = 240;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= lowTarget) {
        low = v;
        break;
      }
    }
    acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= highTarget) {
        high = v;
        break;
      }
    }

    const span = Math.max(48, high - low);
    // Build 256-entry LUT for ultra-fast single-pass transform
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      // Gently darken text ink and lift shadowed paper toward crisp white
      const norm = Math.max(0, Math.min(1, (v - low) / span));
      const gamma = Math.pow(norm, 0.92);
      lut[v] = Math.round(gamma * 255);
    }

    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      const out = lut[lum];
      data[i] = out;
      data[i + 1] = out;
      data[i + 2] = out;
      data[i + 3] = 255;
    }
    ctx.putImageData(imageData, 0, 0);

    // Encode JPEG; if still > 380KB (rare dense textured photo), re-encode once at quality 0.62
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length > 520_000) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.62);
    }

    return {
      dataUrl,
      mimeType: "image/jpeg",
      bytes: Math.round((dataUrl.length * 3) / 4),
    };
  } catch {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("File read failed"));
      reader.readAsDataURL(file);
    });
    return {
      dataUrl,
      mimeType: file.type || "image/jpeg",
      bytes: Math.round((dataUrl.length * 3) / 4),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
