// ESC/POS bytes for a thermal receipt printer. The web app draws the receipt and sends a 1-bit raster, so no
// printer code page is involved (Arabic prints as drawn).
// REVIEW: written from the Epson ESC/POS command set and NOT yet verified on a real printer or cash drawer.
const ESC = 0x1b;
const GS = 0x1d;
const MAX_WIDTH_BYTES = 72; // 576 dots, an 80 mm head
const MAX_HEIGHT = 8000;
const BAND = 255;

// Pulse on drawer pin 2: 25 x 2 ms on, 250 x 2 ms off.
export const DRAWER_KICK = Buffer.from([ESC, 0x70, 0x00, 0x19, 0xfa]);

export interface RasterJob {
  readonly widthBytes: number;
  readonly height: number;
  readonly data: string;
  readonly cut: boolean;
  readonly drawer: boolean;
}

export function parseJob(input: unknown): RasterJob | null {
  if (typeof input !== "object" || input === null) return null;
  const { widthBytes, height, data, cut, drawer } = input as Record<string, unknown>;
  if (typeof widthBytes !== "number" || typeof height !== "number" || typeof data !== "string") return null;
  if (!Number.isInteger(widthBytes) || !Number.isInteger(height)) return null;
  if (widthBytes < 1 || widthBytes > MAX_WIDTH_BYTES || height < 1 || height > MAX_HEIGHT) return null;
  if (Buffer.from(data, "base64").length !== widthBytes * height) return null;
  return { widthBytes, height, data, cut: cut === true, drawer: drawer === true };
}

export function encode(job: RasterJob): Buffer {
  const bits = Buffer.from(job.data, "base64");
  const parts: Buffer[] = [Buffer.from([ESC, 0x40])];
  if (job.drawer) parts.push(DRAWER_KICK);
  for (let top = 0; top < job.height; top += BAND) {
    const rows = Math.min(BAND, job.height - top);
    parts.push(Buffer.from([GS, 0x76, 0x30, 0x00, job.widthBytes & 0xff, job.widthBytes >> 8, rows & 0xff, rows >> 8]));
    parts.push(bits.subarray(top * job.widthBytes, (top + rows) * job.widthBytes));
  }
  parts.push(Buffer.from([ESC, 0x64, 0x04]));
  if (job.cut) parts.push(Buffer.from([GS, 0x56, 0x42, 0x00]));
  return Buffer.concat(parts);
}
