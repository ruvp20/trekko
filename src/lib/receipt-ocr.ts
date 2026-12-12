import { toMinorUnits } from "./expense-engine";
import type { CurrencyCode } from "@/types/trip";

export interface ParsedReceiptLine {
  name: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface ExtractedReceiptDraft {
  merchant?: string;
  dateISO?: string;
  taxMinor?: number;
  tipMinor?: number;
  serviceMinor?: number;
  discountMinor?: number;
  totalMinor?: number;
  items: ParsedReceiptLine[];
  rawText: string;
  engineLabel: string;
}

/**
 * Compresses an uploaded/captured receipt image (JPEG/PNG/WebP) to a lightweight data URL
 * so receipts survive both IndexedDB/OPFS storage and Cloudflare D1 sync cleanly.
 */
export async function prepareReceiptAttachment(file: File): Promise<{
  name: string;
  mimeType: string;
  dataUrl: string;
}> {
  if (file.type === "application/pdf") {
    if (file.size > 1_200_000) {
      throw new Error("PDF receipts must be 1.2 MB or smaller.");
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read receipt PDF."));
      reader.readAsDataURL(file);
    });
    return { name: file.name, mimeType: file.type, dataUrl };
  }

  if (!file.type.startsWith("image/")) {
    throw new Error("Attach an image (JPG, PNG, WebP) or PDF receipt.");
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Invalid receipt image."));
      el.src = bitmapUrl;
    });

    const maxEdge = 1280;
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable.");
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
    return {
      name: file.name,
      mimeType: "image/jpeg",
      dataUrl,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

interface TextDetectorInstance {
  detect: (source: ImageBitmapSource) => Promise<{ rawValue: string }[]>;
}

/**
 * Checks whether the browser natively exposes Chromium's Shape Detection TextDetector API
 * for zero-server local receipt text extraction.
 */
export function isLocalReceiptOcrSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "TextDetector" in window
  );
}

/**
 * Parses unstructured receipt text (from on-device OCR or pasted text/SMS receipt)
 * into candidate structured expense fields for manual user review.
 */
export function parseReceiptText(
  rawText: string,
  currency: CurrencyCode,
  engineLabel = "Manual text parser"
): ExtractedReceiptDraft {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let merchant: string | undefined;
  let dateISO: string | undefined;
  let taxMinor: number | undefined;
  let tipMinor: number | undefined;
  let serviceMinor: number | undefined;
  let discountMinor: number | undefined;
  let totalMinor: number | undefined;
  const items: ParsedReceiptLine[] = [];

  for (const line of lines) {
    if (!merchant && !/\d{2,}/.test(line) && line.length >= 3 && line.length <= 48) {
      merchant = line;
    }

    const isoMatch = line.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
    const dmyMatch = line.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
    if (!dateISO) {
      if (isoMatch) {
        dateISO = `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
      } else if (dmyMatch) {
        dateISO = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, "0")}-${dmyMatch[1].padStart(2, "0")}`;
      }
    }
    if (isoMatch || dmyMatch) continue;

    const priceMatch = line.match(/(?:^|\s)(?:₹|\$|€|£|INR|USD|EUR)?\s*(\d{1,7}(?:,\d{3})*(?:\.\d{1,2})?)\s*$/i);
    if (!priceMatch) continue;
    const numeric = Number(priceMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(numeric) || numeric <= 0) continue;
    const minor = toMinorUnits(numeric, currency);
    const label = line.slice(0, priceMatch.index).trim().replace(/[:\-–]+$/, "").trim();
    const lower = label.toLowerCase();

    if (/^(grand\s*)?total|amount\s*due|net\s*payable|balance\s*due/.test(lower)) {
      totalMinor = minor;
    } else if (/tax|gst|cgst|sgst|vat/.test(lower)) {
      taxMinor = (taxMinor ?? 0) + minor;
    } else if (/tip|gratuity/.test(lower)) {
      tipMinor = (tipMinor ?? 0) + minor;
    } else if (/service|packaging|delivery/.test(lower)) {
      serviceMinor = (serviceMinor ?? 0) + minor;
    } else if (/discount|promo|coupon|off\b/.test(lower)) {
      discountMinor = (discountMinor ?? 0) + minor;
    } else if (!/subtotal|change|cash|card|upi/.test(lower) && label.length >= 2) {
      const qtyMatch = label.match(/^(\d+)\s*[x×]\s*(.+)$/i);
      const qty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
      const name = qtyMatch ? qtyMatch[2].trim() : label;
      const unitMinor = Math.round(minor / qty);
      items.push({ name, quantity: qty, unitPriceMinor: unitMinor });
    }
  }

  return {
    merchant,
    dateISO,
    taxMinor,
    tipMinor,
    serviceMinor,
    discountMinor,
    totalMinor,
    items,
    rawText,
    engineLabel,
  };
}

export async function tryScanReceiptImage(
  dataUrl: string,
  currency: CurrencyCode
): Promise<{ supported: boolean; draft: ExtractedReceiptDraft | null }> {
  if (!isLocalReceiptOcrSupported()) {
    return { supported: false, draft: null };
  }
  try {
    const ctor = (window as unknown as { TextDetector: new () => TextDetectorInstance }).TextDetector;
    const detector = new ctor();
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = dataUrl;
    });
    const blocks = await detector.detect(img);
    const rawText = blocks.map((b) => b.rawValue).join("\n");
    return {
      supported: true,
      draft: parseReceiptText(rawText, currency, "Browser TextDetector (unverified)"),
    };
  } catch {
    return { supported: false, draft: null };
  }
}
