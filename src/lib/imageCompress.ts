/**
 * Compresses large mobile photos (e.g. 12MP iPhone shots) client-side via Canvas
 * to a crisp max-1600px JPEG (~180-320KB) for fast APAC mobile upload and lower vision token cost.
 */
export async function compressImageForOcr(
  file: File,
  maxEdge = 1600,
  quality = 0.84
): Promise<{ dataUrl: string; mimeType: string }> {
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
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    return { dataUrl, mimeType: "image/jpeg" };
  } catch {
    // Fallback to direct DataURL read if browser cannot rasterize (e.g. exotic format)
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("File read failed"));
      reader.readAsDataURL(file);
    });
    return { dataUrl, mimeType: file.type || "image/jpeg" };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
