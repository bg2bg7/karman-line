import fs from "node:fs";
import path from "node:path";
import type { CardFull } from "@game/cards";
import { renderCardSvg } from "@game/card-renderer";
import { chromium, type LaunchOptions } from "playwright";

export const PRINT_EXPORT_VERSION = "0.1.0";

export type PrintPageSize = "A4" | "Letter";

export interface PrintPdfOptions {
  /** Paper format for 9-up sheets. Defaults to "A4" (fits full 63x88mm + 3mm bleed). */
  pageSize?: PrintPageSize;
  /** Optional explicit Chromium/Chrome binary path. Auto-detects /usr/bin/google-chrome if omitted. */
  executablePath?: string;
}

export interface TtsSpriteOptions {
  /** Columns per Tabletop Simulator sprite sheet. Defaults to 10. */
  columns?: number;
  /** Rows per Tabletop Simulator sprite sheet. Defaults to 7. */
  rows?: number;
  /** Card cell width in pixels (63:88 aspect ratio). Defaults to 409 (10 cols = 4090px <= 4096px). */
  cellWidth?: number;
  /** Card cell height in pixels. Defaults to 572 (7 rows = 4004px <= 4096px). */
  cellHeight?: number;
  /** Optional explicit Chromium/Chrome binary path. Auto-detects /usr/bin/google-chrome if omitted. */
  executablePath?: string;
}

const SYSTEM_CHROME_PATH = "/usr/bin/google-chrome";

/**
 * Returns /usr/bin/google-chrome if present on the system, otherwise undefined
 * so Playwright falls back to its bundled Chromium binary.
 */
export function detectChromiumExecutablePath(): string | undefined {
  return fs.existsSync(SYSTEM_CHROME_PATH) ? SYSTEM_CHROME_PATH : undefined;
}

function buildLaunchOptions(explicitPath?: string): LaunchOptions {
  const executablePath = explicitPath ?? detectChromiumExecutablePath();
  const options: LaunchOptions = {
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  };
  if (executablePath !== undefined) {
    options.executablePath = executablePath;
  }
  return options;
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function renderCropMarksOverlay(bleedMm: number): string {
  // Hairline crop marks positioned exactly at the 63mm x 88mm trim corners
  const b = `${bleedMm}mm`;
  return [
    `<div class="crop-marks" aria-hidden="true">`,
    `<span class="cm cm-tl-h" style="top:${b};left:0;width:${b};"></span>`,
    `<span class="cm cm-tl-v" style="top:0;left:${b};height:${b};"></span>`,
    `<span class="cm cm-tr-h" style="top:${b};right:0;width:${b};"></span>`,
    `<span class="cm cm-tr-v" style="top:0;right:${b};height:${b};"></span>`,
    `<span class="cm cm-bl-h" style="bottom:${b};left:0;width:${b};"></span>`,
    `<span class="cm cm-bl-v" style="bottom:0;left:${b};height:${b};"></span>`,
    `<span class="cm cm-br-h" style="bottom:${b};right:0;width:${b};"></span>`,
    `<span class="cm cm-br-v" style="bottom:0;right:${b};height:${b};"></span>`,
    `</div>`,
  ].join("");
}

/**
 * Builds self-contained HTML for 9-up (3x3) 300-DPI 63mm x 88mm (+ bleed) printable sheets with crop marks.
 */
export function buildPrintSheetHtml(
  cards: readonly CardFull[],
  pageSize: PrintPageSize = "A4",
): string {
  const pages = chunkArray(cards, 9);
  const sheetWidthMm = pageSize === "Letter" ? 215.9 : 210;
  const sheetHeightMm = pageSize === "Letter" ? 279.4 : 297;
  // A4 comfortably fits 3x(88+6)=282mm; Letter (279.4mm) uses 2mm bleed (3x92=276mm)
  const bleedMm = pageSize === "Letter" ? 2 : 3;
  const cellWidthMm = 63 + bleedMm * 2;
  const cellHeightMm = 88 + bleedMm * 2;

  const pagesHtml = pages
    .map((pageCards) => {
      const cells = pageCards
        .map((card) => {
          const svg = renderCardSvg(card, { showBleed: true });
          return [
            `<div class="card-cell">`,
            svg,
            renderCropMarksOverlay(bleedMm),
            `</div>`,
          ].join("");
        })
        .join("");
      return `<section class="sheet"><div class="grid">${cells}</div></section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>Karman Line — Print Sheet (${pageSize})</title>
<style>
  @page {
    size: ${pageSize};
    margin: 0;
  }
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  html, body {
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    width: ${sheetWidthMm}mm;
    height: ${sheetHeightMm}mm;
    display: flex;
    align-items: center;
    justify-content: center;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
  }
  .sheet:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, ${cellWidthMm}mm);
    grid-template-rows: repeat(3, ${cellHeightMm}mm);
    gap: 0;
  }
  .card-cell {
    position: relative;
    width: ${cellWidthMm}mm;
    height: ${cellHeightMm}mm;
    overflow: hidden;
  }
  .card-cell > svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .crop-marks {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .cm {
    position: absolute;
    background: rgba(255, 255, 255, 0.85);
    box-shadow: 0 0 0 0.12mm rgba(0, 0, 0, 0.9);
  }
  .cm-tl-h, .cm-tr-h, .cm-bl-h, .cm-br-h {
    height: 0.2mm;
  }
  .cm-tl-v, .cm-tr-v, .cm-bl-v, .cm-br-v {
    width: 0.2mm;
  }
</style>
</head>
<body>
${pagesHtml}
</body>
</html>`;
}

/**
 * Builds self-contained HTML for a Tabletop Simulator 10x7 sprite sheet grid.
 */
export function buildTtsSheetHtml(
  cards: readonly CardFull[],
  columns: number,
  rows: number,
  cellWidth: number,
  cellHeight: number,
): string {
  const totalSlots = columns * rows;
  const totalWidth = columns * cellWidth;
  const totalHeight = rows * cellHeight;

  const cells: string[] = [];
  for (let i = 0; i < totalSlots; i++) {
    const card = cards[i];
    if (card) {
      const svg = renderCardSvg(card, {
        width: cellWidth,
        height: cellHeight,
        showBleed: false,
      });
      cells.push(`<div class="slot">${svg}</div>`);
    } else {
      cells.push(`<div class="slot slot--empty"></div>`);
    }
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>Karman Line — TTS Sprite Sheet</title>
<style>
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  html, body {
    width: ${totalWidth}px;
    height: ${totalHeight}px;
    background: #0b0d12;
    overflow: hidden;
  }
  .tts-grid {
    display: grid;
    width: ${totalWidth}px;
    height: ${totalHeight}px;
    grid-template-columns: repeat(${columns}, ${cellWidth}px);
    grid-template-rows: repeat(${rows}, ${cellHeight}px);
    gap: 0;
  }
  .slot {
    width: ${cellWidth}px;
    height: ${cellHeight}px;
    overflow: hidden;
  }
  .slot > svg {
    display: block;
    width: ${cellWidth}px;
    height: ${cellHeight}px;
  }
  .slot--empty {
    background: #0b0d12;
  }
</style>
</head>
<body>
<div class="tts-grid">${cells.join("")}</div>
</body>
</html>`;
}

/**
 * Renders 300-DPI 63mm x 88mm (+ 3mm bleed) printable 9-up PDF sheets with crop marks using Playwright.
 */
export async function exportPrintPdf(
  cards: readonly CardFull[],
  outputPath: string,
  options?: PrintPdfOptions,
): Promise<void> {
  if (cards.length === 0) {
    throw new Error("exportPrintPdf requires at least one card.");
  }

  const pageSize = options?.pageSize ?? "A4";
  const resolvedOut = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

  const html = buildPrintSheetHtml(cards, pageSize);
  const browser = await chromium.launch(buildLaunchOptions(options?.executablePath));
  try {
    const page = await browser.newPage({
      // 300 DPI relative to CSS 96 DPI (~3.125x) for crisp vector/pixel rasterization
      deviceScaleFactor: 3.125,
    });
    await page.setContent(html, { waitUntil: "load" });
    await page.pdf({
      path: resolvedOut,
      format: pageSize,
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: "0mm", right: "0mm", bottom: "0mm", left: "0mm" },
    });
  } finally {
    await browser.close();
  }
}

/**
 * Renders Tabletop Simulator 10x7 card grid PNG sheets using Playwright.
 * If more than 70 cards are provided, sheet 1 writes to outputPath and additional
 * sheets write to <stem>-sheet2<ext>, <stem>-sheet3<ext>, etc.
 */
export async function exportTtsSpriteSheet(
  cards: readonly CardFull[],
  outputPath: string,
  options?: TtsSpriteOptions,
): Promise<void> {
  if (cards.length === 0) {
    throw new Error("exportTtsSpriteSheet requires at least one card.");
  }

  const columns = options?.columns ?? 10;
  const rows = options?.rows ?? 7;
  const cellWidth = options?.cellWidth ?? 409;
  const cellHeight = options?.cellHeight ?? 572;
  const sheetWidth = columns * cellWidth;
  const sheetHeight = rows * cellHeight;

  const resolvedOut = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  const parsed = path.parse(resolvedOut);
  const ext = parsed.ext || ".png";

  const sheets = chunkArray(cards, columns * rows);
  const browser = await chromium.launch(buildLaunchOptions(options?.executablePath));
  try {
    const page = await browser.newPage({
      viewport: { width: sheetWidth, height: sheetHeight },
      deviceScaleFactor: 1,
    });

    for (let idx = 0; idx < sheets.length; idx++) {
      const sheetCards = sheets[idx] ?? [];
      const targetPath =
        idx === 0
          ? resolvedOut
          : path.join(parsed.dir, `${parsed.name}-sheet${idx + 1}${ext}`);

      const html = buildTtsSheetHtml(sheetCards, columns, rows, cellWidth, cellHeight);
      await page.setContent(html, { waitUntil: "load" });
      await page.screenshot({
        path: targetPath,
        type: "png",
        fullPage: false,
      });
    }
  } finally {
    await browser.close();
  }
}
