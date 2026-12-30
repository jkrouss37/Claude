/**
 * Screenshot reading. Tesseract runs in a worker inside this browser, so the
 * picture never leaves the device. A saved single-file copy has no reader and
 * the caller falls back to typing, and says so.
 */
export const MAX_IMAGE_BYTES = 12_000_000;

/** Is the reader deployed next to this page? */
export async function canRead(): Promise<boolean> {
  if (!location.protocol.startsWith("http") || typeof WebAssembly === "undefined" || typeof DecompressionStream === "undefined") return false;
  try { return (await fetch("./ocr/reader.js", { method: "HEAD" })).ok; } catch { return false; }
}

/** Trust the bytes, not the file name. */
export async function checkImage(f: File): Promise<string | null> {
  if (f.size === 0) return "That file is empty.";
  if (f.size > MAX_IMAGE_BYTES) return "That image is over 12 MB. Crop it or take a new screenshot.";
  const b = new Uint8Array(await f.slice(0, 12).arrayBuffer());
  const text = String.fromCharCode(...b);
  const ok = (b[0] === 0x89 && text.slice(1, 4) === "PNG") || (b[0] === 0xff && b[1] === 0xd8) || (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP");
  return ok ? null : "Use a PNG, JPG or WEBP image.";
}

/** Grayscale, dark-on-light, and big enough to read. */
async function prepare(f: File): Promise<Blob> {
  const bmp = await createImageBitmap(f);
  if (bmp.width * bmp.height > 40_000_000) throw new Error("That image has too many pixels. Crop it first.");
  const k = Math.min(3, Math.max(1, 1800 / bmp.width), 5000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const d = g.getImageData(0, 0, c.width, c.height);
  let sum = 0;
  for (let i = 0; i < d.data.length; i += 4) { const y = 0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2]; d.data[i] = y; sum += y; }
  const dark = sum / (d.data.length / 4) < 118;
  for (let i = 0; i < d.data.length; i += 4) { const v = dark ? 255 - d.data[i] : d.data[i]; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The image couldn't be prepared."))), "image/png"));
}

let worker: Worker | null = null;
type Reply = { type: "progress"; p: number; label: string } | { type: "percent"; n: number } | { type: "done"; texts: string[] } | { type: "error"; message: string };

/** Tesseract layout modes: 6 reads the page as rows, 11 hunts for scattered text. */
export async function readImage(f: File, progress: (p: number, label: string) => void, modes: number[] = [6, 11]): Promise<string[]> {
  progress(0.02, "Preparing the image");
  const png = await (await prepare(f)).arrayBuffer();
  worker ??= new Worker("./ocr/reader.js");
  const w = worker;
  try {
    return await new Promise<string[]>((ok, no) => {
      const stop = setTimeout(() => no(new Error("Reading took too long.")), 120_000);
      w.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (data.type === "progress") progress(data.p, data.label);
        else if (data.type === "done") { clearTimeout(stop); ok(data.texts); } else if (data.type === "error") { clearTimeout(stop); no(new Error(data.message)); }
      };
      w.onerror = () => { clearTimeout(stop); no(new Error("The reader couldn't start.")); };
      w.postMessage({ png, modes }, [png]);
    });
  } catch (e) { w.terminate(); worker = null; throw e; }
}
