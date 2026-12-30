import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TOKEN_CARDS, type CardFull } from "@game/cards";
import {
  getCardOrientation,
  renderCardSvg,
  type DirectorFace,
  type RenderCardSvgOptions,
} from "@game/card-renderer";
import { chromium, type LaunchOptions } from "playwright";

export const PRINT_EXPORT_VERSION = "0.2.0";

export type PrintPageSize = "A4" | "Letter";
export type DirectorExportMode = "both" | "command" | "deployed";
export type PrintPreset = "singles" | "playset" | "sample";

export interface PrintPdfOptions {
  /** Paper format for 9-up sheets. Defaults to "A4" (fits full 63x88mm + 3mm bleed). */
  pageSize?: PrintPageSize;
  /** Whether to include both Command front and Deployed back for Directors. Defaults to "both". */
  directorMode?: DirectorExportMode;
  /** Base URL (e.g. file:///repo/root/) used to resolve relative artAsset paths. Auto-detected if omitted. */
  artBaseUrl?: string;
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
  /** Whether to include both Command front and Deployed back for Directors. Defaults to "both". */
  directorMode?: DirectorExportMode;
  /** Base URL used to resolve relative artAsset paths. Auto-detected if omitted. */
  artBaseUrl?: string;
  /** Optional explicit Chromium/Chrome binary path. Auto-detects /usr/bin/google-chrome if omitted. */
  executablePath?: string;
}

/** Printable Token cards with full presentation metadata matching @game/cards TOKEN_CARDS. */
export const TOKEN_CARDS_FULL: readonly CardFull[] = TOKEN_CARDS.map((tok) =>
  tok.id === "TOK-DRONE"
    ? {
        ...tok,
        name: "Utility Drone",
        polity: "COLONIAL_BASELINE",
        rulesText: "Surface Token Unit.",
        flavorText:
          "Printed in ten minutes from recycled basalt-fiber filament and a salvage stepper motor.",
        artAsset: "assets/generated/TOK-DRONE.webp",
      }
    : {
        ...tok,
        name: "Orbital Microsat",
        polity: "COLONIAL_BASELINE",
        rulesText: "Orbital Token Unit.",
        flavorText:
          "Cube-frame relay bus kicked off an upper-stage rail with forty watts of solar foil.",
        artAsset: "assets/generated/TOK-MICROSAT.webp",
      },
);

/**
 * Expands a full set into a 1x complete tabletop playset aligned to full 9-up pages:
 * - 1x of every Colony (4 faces)
 * - 1x of every Director (8 cards -> 16 faces when both Command + Deployed are printed)
 * - 3x of every Unit and Event (108 x 3 = 324 cards, grouped in playset triplets)
 * - 10x Utility Drone + 6x Orbital Microsat tokens (16 tokens)
 * Total for Zero Margin = 360 rendered faces = exactly 40 full 9-up Letter sheets (0 blank slots).
 */
export function buildPlaysetCards(
  cards: readonly CardFull[],
  options?: { copiesPerDeckable?: number; droneTokens?: number; microsatTokens?: number },
): CardFull[] {
  const copies = options?.copiesPerDeckable ?? 3;
  const droneCount = options?.droneTokens ?? 10;
  const microsatCount = options?.microsatTokens ?? 6;

  const colonies = cards.filter((c) => c.cardType === "COLONY");
  const directors = cards.filter((c) => c.cardType === "DIRECTOR");
  const deckables = cards.filter((c) => c.cardType === "UNIT" || c.cardType === "EVENT");

  const out: CardFull[] = [...colonies, ...directors];
  for (const card of deckables) {
    for (let i = 0; i < copies; i++) {
      out.push(card);
    }
  }

  const droneTok = TOKEN_CARDS_FULL.find((t) => t.id === "TOK-DRONE");
  const microsatTok = TOKEN_CARDS_FULL.find((t) => t.id === "TOK-MICROSAT");
  if (droneTok) {
    for (let i = 0; i < droneCount; i++) out.push(droneTok);
  }
  if (microsatTok) {
    for (let i = 0; i < microsatCount; i++) out.push(microsatTok);
  }
  return out;
}

/**
 * Builds an 18-face (2-page) proof-of-concept sample covering every card layout and frame type:
 * all 4 horizontal Colonies, 3 double-sided Directors (6 faces), 6 Units/Events across Doctrines/Stances,
 * and both Token types — ideal for a cheap 2-sheet print & sleeve-fit test before printing a full playset.
 */
export function buildSampleProofCards(cards: readonly CardFull[]): CardFull[] {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const ids = [
    // 4 horizontal full-bleed Colonies (4 faces)
    "COL-01",
    "COL-02",
    "COL-03",
    "COL-04",
    // 3 double-sided Directors (6 faces when directorMode="both")
    "DIR-01",
    "DIR-04",
    "DIR-05",
    // 6 representative Units & Events across Doctrines, Stances & Neutral (6 faces)
    "KIN-01",
    "LOG-04",
    "CYB-13",
    "SUB-07",
    "STN-01",
    "NEU-01",
  ];
  const out: CardFull[] = [];
  for (const id of ids) {
    const found = byId.get(id);
    if (found) out.push(found);
  }
  // +2 Tokens = 18 total rendered faces (exact 2 Letter sheets)
  for (const tok of TOKEN_CARDS_FULL) {
    out.push(tok);
  }
  return out;
}

interface PrintableFaceEntry {
  card: CardFull;
  face?: DirectorFace;
}

function expandCardFaces(
  cards: readonly CardFull[],
  directorMode: DirectorExportMode = "both",
): PrintableFaceEntry[] {
  const entries: PrintableFaceEntry[] = [];
  for (const card of cards) {
    if (card.cardType === "DIRECTOR") {
      if (directorMode === "both") {
        entries.push({ card, face: "COMMAND" });
        entries.push({ card, face: "DEPLOYED" });
      } else if (directorMode === "deployed") {
        entries.push({ card, face: "DEPLOYED" });
      } else {
        entries.push({ card, face: "COMMAND" });
      }
    } else {
      entries.push({ card });
    }
  }
  return entries;
}

const SYSTEM_CHROME_PATH = "/usr/bin/google-chrome";

/**
 * Returns /usr/bin/google-chrome if present on the system, otherwise undefined
 * so Playwright falls back to its bundled Chromium binary.
 */
export function detectChromiumExecutablePath(): string | undefined {
  return fs.existsSync(SYSTEM_CHROME_PATH) ? SYSTEM_CHROME_PATH : undefined;
}

/**
 * Locates the workspace root containing `assets/generated/` and returns its file:// base URL.
 */
export function detectArtBaseUrl(): string | undefined {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.cwd(),
    path.resolve(process.cwd(), ".."),
    path.resolve(process.cwd(), "../.."),
    path.resolve(moduleDir, "../../.."),
    path.resolve(moduleDir, "../../../.."),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "assets", "generated"))) {
      const url = pathToFileURL(dir).href;
      return url.endsWith("/") ? url : `${url}/`;
    }
  }
  return undefined;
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
 * Landscape faces (Colonies and Director Command fronts) rotate 90deg onto the exact 63x88mm cut grid.
 * Double-sided Directors emit both Command front and Deployed unit back by default for clear-sleeved play.
 */
export function buildPrintSheetHtml(
  cards: readonly CardFull[],
  pageSize: PrintPageSize = "A4",
  directorMode: DirectorExportMode = "both",
  artBaseUrl?: string,
): string {
  const entries = expandCardFaces(cards, directorMode);
  const pages = chunkArray(entries, 9);
  const sheetWidthMm = pageSize === "Letter" ? 215.9 : 210;
  const sheetHeightMm = pageSize === "Letter" ? 279.4 : 297;
  // A4 comfortably fits 3x(88+6)=282mm; Letter (279.4mm) uses 2mm bleed (3x92=276mm)
  const bleedMm = pageSize === "Letter" ? 2 : 3;
  const cellWidthMm = 63 + bleedMm * 2;
  const cellHeightMm = 88 + bleedMm * 2;

  const pagesHtml = pages
    .map((pageEntries) => {
      const cells = pageEntries
        .map(({ card, face }) => {
          const isLandscape = getCardOrientation(card, face) === "LANDSCAPE";
          const svgOpts: RenderCardSvgOptions = { showBleed: true };
          if (face !== undefined) svgOpts.face = face;
          if (artBaseUrl !== undefined) svgOpts.artBaseUrl = artBaseUrl;
          const svg = renderCardSvg(card, svgOpts);
          const inner = isLandscape
            ? `<div class="landscape-rotator">${svg}</div>`
            : svg;
          return [
            `<div class="card-cell${isLandscape ? " card-cell--landscape" : ""}">`,
            inner,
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
  .landscape-rotator {
    position: absolute;
    top: 50%;
    left: 50%;
    width: ${cellHeightMm}mm;
    height: ${cellWidthMm}mm;
    transform: translate(-50%, -50%) rotate(90deg);
  }
  .landscape-rotator > svg {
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

function buildTtsEntriesHtml(
  entries: readonly PrintableFaceEntry[],
  columns: number,
  rows: number,
  cellWidth: number,
  cellHeight: number,
  artBaseUrl?: string,
): string {
  const totalSlots = columns * rows;
  const totalWidth = columns * cellWidth;
  const totalHeight = rows * cellHeight;

  const cells: string[] = [];
  for (let i = 0; i < totalSlots; i++) {
    const entry = entries[i];
    if (entry) {
      const { card, face } = entry;
      const isLandscape = getCardOrientation(card, face) === "LANDSCAPE";
      const svgOpts: RenderCardSvgOptions = {
        width: isLandscape ? cellHeight : cellWidth,
        height: isLandscape ? cellWidth : cellHeight,
        showBleed: false,
      };
      if (face !== undefined) svgOpts.face = face;
      if (artBaseUrl !== undefined) svgOpts.artBaseUrl = artBaseUrl;
      const svg = renderCardSvg(card, svgOpts);
      if (isLandscape) {
        cells.push(`<div class="slot"><div class="tts-landscape-rotator">${svg}</div></div>`);
      } else {
        cells.push(`<div class="slot">${svg}</div>`);
      }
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
    position: relative;
    width: ${cellWidth}px;
    height: ${cellHeight}px;
    overflow: hidden;
  }
  .slot > svg {
    display: block;
    width: ${cellWidth}px;
    height: ${cellHeight}px;
  }
  .tts-landscape-rotator {
    position: absolute;
    top: 50%;
    left: 50%;
    width: ${cellHeight}px;
    height: ${cellWidth}px;
    transform: translate(-50%, -50%) rotate(90deg);
  }
  .tts-landscape-rotator > svg {
    display: block;
    width: 100%;
    height: 100%;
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
 * Builds self-contained HTML for a Tabletop Simulator 10x7 sprite sheet grid.
 */
export function buildTtsSheetHtml(
  cards: readonly CardFull[],
  columns: number,
  rows: number,
  cellWidth: number,
  cellHeight: number,
  directorMode: DirectorExportMode = "both",
  artBaseUrl?: string,
): string {
  const entries = expandCardFaces(cards, directorMode);
  return buildTtsEntriesHtml(entries, columns, rows, cellWidth, cellHeight, artBaseUrl);
}

/**
 * Loads HTML into Playwright via a temporary local file so Chromium can resolve
 * local `file://` `.webp` card art assets cleanly without origin blocking.
 */
async function withTempHtmlPage<T>(
  html: string,
  fn: (fileUrl: string) => Promise<T>,
): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "karman-print-"));
  const tmpFile = path.join(tmpDir, "sheet.html");
  try {
    fs.writeFileSync(tmpFile, html, "utf8");
    return await fn(pathToFileURL(tmpFile).href);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function tryOptimizePdfPrepress(pdfPath: string): void {
  const tmpOpt = `${pdfPath}.opt.pdf`;
  try {
    execFileSync(
      "gs",
      [
        "-sDEVICE=pdfwrite",
        "-dCompatibilityLevel=1.5",
        "-dPDFSETTINGS=/prepress",
        "-dColorImageResolution=300",
        "-dGrayImageResolution=300",
        "-dMonoImageResolution=600",
        "-dNOPAUSE",
        "-dQUIET",
        "-dBATCH",
        `-sOutputFile=${tmpOpt}`,
        pdfPath,
      ],
      { stdio: "ignore" },
    );
    if (fs.existsSync(tmpOpt) && fs.statSync(tmpOpt).size > 0) {
      fs.renameSync(tmpOpt, pdfPath);
    }
  } catch {
    // Ghostscript not installed or failed; keep original Chromium PDF intact
    if (fs.existsSync(tmpOpt)) {
      fs.rmSync(tmpOpt, { force: true });
    }
  }
}

/**
 * Renders 300-DPI 63mm x 88mm (+ bleed) printable 9-up PDF sheets with crop marks using Playwright.
 */
export async function exportPrintPdf(
  cards: readonly CardFull[],
  outputPath: string,
  options?: PrintPdfOptions,
): Promise<{ pages: number; faces: number }> {
  if (cards.length === 0) {
    throw new Error("exportPrintPdf requires at least one card.");
  }

  const pageSize = options?.pageSize ?? "A4";
  const directorMode = options?.directorMode ?? "both";
  const artBaseUrl = options?.artBaseUrl ?? detectArtBaseUrl();
  const resolvedOut = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

  const faces = expandCardFaces(cards, directorMode).length;
  const pages = Math.ceil(faces / 9);
  const html = buildPrintSheetHtml(cards, pageSize, directorMode, artBaseUrl);
  const browser = await chromium.launch(buildLaunchOptions(options?.executablePath));
  try {
    const page = await browser.newPage({
      // 300 DPI relative to CSS 96 DPI (~3.125x) for crisp vector/pixel rasterization
      deviceScaleFactor: 3.125,
    });
    await withTempHtmlPage(html, async (fileUrl) => {
      await page.goto(fileUrl, { waitUntil: "networkidle" });
      await page.pdf({
        path: resolvedOut,
        format: pageSize,
        printBackground: true,
        preferCSSPageSize: true,
        margin: { top: "0mm", right: "0mm", bottom: "0mm", left: "0mm" },
      });
    });
  } finally {
    await browser.close();
  }
  tryOptimizePdfPrepress(resolvedOut);
  return { pages, faces };
}

/**
 * Renders Tabletop Simulator 10x7 card grid PNG sheets using Playwright.
 * If more than 70 rendered faces are provided, sheet 1 writes to outputPath and additional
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
  const directorMode = options?.directorMode ?? "both";
  const artBaseUrl = options?.artBaseUrl ?? detectArtBaseUrl();
  const sheetWidth = columns * cellWidth;
  const sheetHeight = rows * cellHeight;

  const resolvedOut = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  const parsed = path.parse(resolvedOut);
  const ext = parsed.ext || ".png";

  const entries = expandCardFaces(cards, directorMode);
  const sheets = chunkArray(entries, columns * rows);
  const browser = await chromium.launch(buildLaunchOptions(options?.executablePath));
  try {
    const page = await browser.newPage({
      viewport: { width: sheetWidth, height: sheetHeight },
      deviceScaleFactor: 1,
    });

    for (let idx = 0; idx < sheets.length; idx++) {
      const sheetEntries = sheets[idx] ?? [];
      const targetPath =
        idx === 0
          ? resolvedOut
          : path.join(parsed.dir, `${parsed.name}-sheet${idx + 1}${ext}`);

      const html = buildTtsEntriesHtml(
        sheetEntries,
        columns,
        rows,
        cellWidth,
        cellHeight,
        artBaseUrl,
      );
      await withTempHtmlPage(html, async (fileUrl) => {
        await page.goto(fileUrl, { waitUntil: "networkidle" });
        await page.screenshot({
          path: targetPath,
          type: "png",
          fullPage: false,
        });
      });
    }
  } finally {
    await browser.close();
  }
}
