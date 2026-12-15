import type { TFunction } from "i18next";
import type { Receipt } from "./pos-api";

// One drawing of the receipt serves both printers: the browser prints the canvas as an image, and the print
// agent receives the same pixels as an ESC/POS raster. Drawing text in the browser is what makes Arabic
// come out correctly on printers that have no Arabic code page.
const DOTS = { 80: 576, 58: 384 } as const;
const AGENT_KEY = "erp-pos-print-agent";

// A till must never forward receipts to a remote host, including via redirects.
export function validAgentUrl(address: string): boolean {
  if (!address.trim()) return true;
  try {
    const url = new URL(address);
    return ["http:", "https:"].includes(url.protocol) && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      && url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}

export const agentUrl = (): string => localStorage.getItem(AGENT_KEY) ?? "";
export const setAgentUrl = (url: string): void => localStorage.setItem(AGENT_KEY, url.trim().replace(/\/$/, ""));

type Row = { text: string; end?: string; size?: number; bold?: boolean; center?: boolean } | { rule: true };

function rows(receipt: Receipt, t: TFunction, language: string, copy: boolean): Row[] {
  const arabic = language.startsWith("ar");
  const company = (arabic && receipt.company.nameAr) || receipt.company.name;
  const out: Row[] = [{ text: company, size: 30, bold: true, center: true }];
  for (const text of [receipt.company.address, receipt.company.phone, receipt.company.vatNumber ? `${t("receipt.vatNumber")}: ${receipt.company.vatNumber}` : null, receipt.register.header])
    if (text) out.push({ text, center: true, size: 20 });
  out.push({ text: t(receipt.kind === "SALE" ? "receipt.simplifiedInvoice" : "receipt.creditNote"), center: true, bold: true });
  if (copy) out.push({ text: t("receipt.copy"), center: true, bold: true, size: 30 });
  out.push({ text: receipt.number, end: new Date(receipt.issuedAt).toLocaleString("en-GB"), size: 20 }, { rule: true });
  for (const line of receipt.lines) {
    out.push({ text: (arabic && line.descriptionAr) || line.description });
    out.push({ text: `× ${Number(line.quantity)}`, end: line.total, size: 22 });
  }
  out.push({ rule: true });
  if (Number(receipt.discount) !== 0) out.push({ text: t("receipt.discount"), end: receipt.discount });
  out.push({ text: t("receipt.net"), end: receipt.net }, { text: t("receipt.tax"), end: receipt.tax });
  out.push({ text: t("receipt.total"), end: `${receipt.payable} ${receipt.currency}`, size: 30, bold: true });
  for (const payment of receipt.payments) out.push({ text: t(`method.${payment.method}`), end: payment.amount });
  if (receipt.cashReceived) out.push({ text: t("receipt.cashReceived"), end: receipt.cashReceived }, { text: t("receipt.change"), end: receipt.change ?? "0.00" });
  if (receipt.register.footer) out.push({ rule: true }, { text: receipt.register.footer, center: true, size: 20 });
  return out;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("QR image failed to load"));
    image.src = src;
  });
}

export async function renderReceipt(receipt: Receipt, t: TFunction, language: string, copy: boolean): Promise<HTMLCanvasElement> {
  const width = DOTS[receipt.register.width === 58 ? 58 : 80];
  const list = rows(receipt, t, language, copy);
  const qr = receipt.qrImage ? await loadImage(receipt.qrImage) : null;
  const qrSize = qr ? Math.min(width - 80, 300) : 0;
  const heightOf = (row: Row): number => ("rule" in row ? 16 : Math.round((row.size ?? 24) * 1.5));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = list.reduce((h, r) => h + heightOf(r), 40 + qrSize);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const rtl = language.startsWith("ar");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "top";
  ctx.direction = rtl ? "rtl" : "ltr";
  let y = 8;
  for (const row of list) {
    if ("rule" in row) {
      ctx.fillRect(0, y + 7, width, 2);
    } else {
      ctx.font = `${row.bold ? "700" : "400"} ${row.size ?? 24}px "IBM Plex Sans Arabic", sans-serif`;
      if (row.center) {
        ctx.textAlign = "center";
        ctx.fillText(row.text, width / 2, y, width);
      } else {
        ctx.textAlign = rtl ? "right" : "left";
        const endWidth = row.end ? Math.min(width * 0.6, Math.ceil(ctx.measureText(row.end).width) + 2) : 0;
        ctx.fillText(row.text, rtl ? width : 0, y, row.end ? width - endWidth - 12 : width);
        if (row.end) {
          // Amounts and dates always read left to right.
          ctx.direction = "ltr";
          ctx.textAlign = rtl ? "left" : "right";
          ctx.fillText(row.end, rtl ? 0 : width, y, endWidth);
          ctx.direction = rtl ? "rtl" : "ltr";
        }
      }
    }
    y += heightOf(row);
  }
  if (qr) ctx.drawImage(qr, (width - qrSize) / 2, y + 8, qrSize, qrSize);
  return canvas;
}

// 1 bit per dot, rows padded to whole bytes — the layout ESC/POS "GS v 0" expects.
function toRaster(canvas: HTMLCanvasElement): { widthBytes: number; height: number; data: string } {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const widthBytes = Math.ceil(canvas.width / 8);
  const bits = new Uint8Array(widthBytes * canvas.height);
  for (let y = 0; y < canvas.height; y += 1)
    for (let x = 0; x < canvas.width; x += 1) {
      const i = (y * canvas.width + x) * 4;
      if ((data[i] ?? 255) * 0.3 + (data[i + 1] ?? 255) * 0.59 + (data[i + 2] ?? 255) * 0.11 < 160) {
        const at = y * widthBytes + (x >> 3);
        bits[at] = (bits[at] ?? 0) | (0x80 >> (x & 7));
      }
    }
  let binary = "";
  for (let i = 0; i < bits.length; i += 0x8000) binary += String.fromCharCode(...bits.subarray(i, i + 0x8000));
  return { widthBytes, height: canvas.height, data: btoa(binary) };
}

async function sendToAgent(path: "print" | "drawer", body: unknown): Promise<boolean> {
  const base = agentUrl();
  if (!base || !validAgentUrl(base)) return false;
  try {
    const response = await fetch(`${base}/${path}`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return response.ok;
  } catch {
    return false;
  }
}

export const openDrawer = (): Promise<boolean> => sendToAgent("drawer", {});

function browserPrint(canvas: HTMLCanvasElement, widthMm: number): void {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc || !frame.contentWindow) return;
  const style = doc.createElement("style");
  style.textContent = `@page{size:${widthMm}mm auto;margin:0}body{margin:0}img{width:${widthMm - 8}mm;margin:0 4mm}`;
  doc.head.appendChild(style);
  const image = doc.createElement("img");
  image.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    window.setTimeout(() => frame.remove(), 60_000);
  };
  image.src = canvas.toDataURL("image/png");
  doc.body.appendChild(image);
}

// The print agent when one is configured and answering, otherwise the browser's own print dialog.
export async function printReceipt(receipt: Receipt, t: TFunction, language: string, options: { copy?: boolean; kickDrawer?: boolean } = {}): Promise<void> {
  const canvas = await renderReceipt(receipt, t, language, options.copy ?? false);
  const sent = await sendToAgent("print", { ...toRaster(canvas), cut: true, drawer: options.kickDrawer ?? false });
  if (!sent) browserPrint(canvas, receipt.register.width === 58 ? 58 : 80);
}
