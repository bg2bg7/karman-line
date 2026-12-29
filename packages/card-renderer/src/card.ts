import type { CardFull, Primitive } from "@game/cards";
import { renderCardArtInner } from "./art.js";
import {
  renderArenaIconInner,
  renderAspectIconInner,
  renderKeywordBadgeInner,
} from "./icons.js";
import { getPolityPalette } from "./palettes.js";

/** Standard 63mm x 88mm card at 4 SVG units per mm. */
export const CARD_VIEW_WIDTH = 252;
export const CARD_VIEW_HEIGHT = 352;
/** 3mm bleed on each side = 12 SVG units per side (69mm x 94mm total). */
export const CARD_BLEED_UNITS = 12;
export const CARD_BLEED_VIEW_WIDTH = CARD_VIEW_WIDTH + CARD_BLEED_UNITS * 2; // 276
export const CARD_BLEED_VIEW_HEIGHT = CARD_VIEW_HEIGHT + CARD_BLEED_UNITS * 2; // 376

export interface RenderCardSvgOptions {
  width?: number;
  height?: number;
  showBleed?: boolean;
  artBaseUrl?: string;
}

export interface RenderCardHtmlOptions {
  compact?: boolean;
}

const FONT_SANS = "'Inter','Segoe UI',system-ui,-apple-system,sans-serif";
const FONT_MONO = "'JetBrains Mono','Fira Code',ui-monospace,monospace";

/**
 * Escapes characters that have special meaning in XML/SVG/HTML text and attributes.
 */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Deterministic word wrapper for SVG <text>/<tspan> layout.
 */
export function wrapText(text: string, maxCharsPerLine: number, maxLines?: number): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];

  const words = cleaned.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
      if (maxLines !== undefined && lines.length >= maxLines) {
        return lines;
      }
    }
  }
  if (current && (maxLines === undefined || lines.length < maxLines)) {
    lines.push(current);
  }
  return lines;
}

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function renderTopCostBadge(card: CardFull, primary: string, accent: string): string {
  if (card.cardType === "DIRECTOR") {
    return [
      `<g transform="translate(12,10)">`,
      `<rect x="0" y="0" width="58" height="24" rx="4" fill="#1c1917" stroke="${accent}" stroke-width="1.4"/>`,
      `<text x="29" y="9.5" text-anchor="middle" fill="${accent}" font-family="${FONT_MONO}" font-size="6.5" font-weight="700" letter-spacing="0.6">DEPLOY</text>`,
      `<text x="29" y="20" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="11.5" font-weight="800">${card.deployCost}</text>`,
      `</g>`,
    ].join("");
  }

  if (card.cardType === "COLONY") {
    return [
      `<g transform="translate(12,10)">`,
      `<rect x="0" y="0" width="58" height="24" rx="4" fill="#0f241b" stroke="${primary}" stroke-width="1.4"/>`,
      `<text x="29" y="9.5" text-anchor="middle" fill="${accent}" font-family="${FONT_MONO}" font-size="6.5" font-weight="700" letter-spacing="0.6">COLONY</text>`,
      `<text x="29" y="20" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="11" font-weight="800">${card.hp} HP</text>`,
      `</g>`,
    ].join("");
  }

  // UNIT, EVENT, TOKEN numeric cost hexagon
  return [
    `<g transform="translate(12,8)">`,
    `<polygon points="14,0 28,7 28,21 14,28 0,21 0,7" fill="#111318" stroke="${accent}" stroke-width="1.5"/>`,
    `<text x="14" y="18.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="13.5" font-weight="800">${card.cost}</text>`,
    `</g>`,
  ].join("");
}

function renderTopRightBadge(card: CardFull, primary: string, accent: string): string {
  if (card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN") {
    const label = card.arena;
    const isOrbital = card.arena === "ORBITAL";
    const bg = isOrbital ? "#0b1e33" : "#26190d";
    const border = isOrbital ? "#38bdf8" : "#f59e0b";
    return [
      `<g transform="translate(174,11)">`,
      `<rect x="0" y="0" width="66" height="22" rx="4" fill="${bg}" stroke="${border}" stroke-width="1.1"/>`,
      renderArenaIconInner(card.arena, 3, 3, 16),
      `<text x="42" y="14" text-anchor="middle" fill="#f8fafc" font-family="${FONT_MONO}" font-size="7.5" font-weight="700" letter-spacing="0.5">${label}</text>`,
      `</g>`,
    ].join("");
  }

  const typeLabel = card.cardType;
  return [
    `<g transform="translate(182,11)">`,
    `<rect x="0" y="0" width="58" height="22" rx="4" fill="#14171f" stroke="${primary}" stroke-width="1.1"/>`,
    `<text x="29" y="14" text-anchor="middle" fill="${accent}" font-family="${FONT_MONO}" font-size="7.8" font-weight="700" letter-spacing="0.7">${typeLabel}</text>`,
    `</g>`,
  ].join("");
}

function renderKeywordPills(primitives: readonly Primitive[], startX: number, startY: number, maxWidth: number): { svg: string; nextY: number } {
  if (primitives.length === 0) {
    return { svg: "", nextY: startY };
  }

  const pillHeight = 13;
  const gapX = 4;
  const gapY = 4;
  let cx = startX;
  let cy = startY;
  const parts: string[] = [];

  for (const kw of primitives) {
    const { svg, width } = renderKeywordBadgeInner(kw, 0, 0, pillHeight);
    if (cx > startX && cx + width > startX + maxWidth) {
      cx = startX;
      cy += pillHeight + gapY;
    }
    parts.push(`<g transform="translate(${cx},${cy})">${svg}</g>`);
    cx += width + gapX;
  }

  return { svg: parts.join(""), nextY: cy + pillHeight + 5 };
}

function renderBottomBar(card: CardFull, primary: string, accent: string, mutedText: string): string {
  const parts: string[] = [];

  // Center card ID footer
  parts.push(
    `<text x="126" y="337" text-anchor="middle" fill="${mutedText}" font-family="${FONT_MONO}" font-size="7.5" font-weight="600" letter-spacing="0.8">${escapeXml(card.id)}</text>`,
  );

  if (card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN") {
    // ATK badge (left)
    parts.push(
      [
        `<g transform="translate(12,320)">`,
        `<rect x="0" y="0" width="52" height="22" rx="4" fill="#2b1214" stroke="#ef4444" stroke-width="1.2"/>`,
        `<text x="16" y="14" text-anchor="middle" fill="#fca5a5" font-family="${FONT_MONO}" font-size="7" font-weight="700">ATK</text>`,
        `<text x="39" y="15.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="12" font-weight="800">${card.atk}</text>`,
        `</g>`,
      ].join(""),
    );

    // HP badge (right)
    parts.push(
      [
        `<g transform="translate(188,320)">`,
        `<rect x="0" y="0" width="52" height="22" rx="4" fill="#0d2620" stroke="#22c55e" stroke-width="1.2"/>`,
        `<text x="15" y="14" text-anchor="middle" fill="#86efac" font-family="${FONT_MONO}" font-size="7" font-weight="700">HP</text>`,
        `<text x="38" y="15.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="12" font-weight="800">${card.hp}</text>`,
        `</g>`,
      ].join(""),
    );
  } else if (card.cardType === "COLONY") {
    parts.push(
      [
        `<g transform="translate(182,320)">`,
        `<rect x="0" y="0" width="58" height="22" rx="4" fill="#0d2620" stroke="${primary}" stroke-width="1.2"/>`,
        `<text x="29" y="15" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="11" font-weight="800">${card.hp} HP</text>`,
        `</g>`,
      ].join(""),
    );
  } else {
    // EVENT tactical tag
    parts.push(
      `<text x="236" y="337" text-anchor="end" fill="${accent}" font-family="${FONT_MONO}" font-size="7" font-weight="700" letter-spacing="0.6">EVENT</text>`,
    );
  }

  return parts.join("");
}

/**
 * Renders a self-contained SVG card at standard 63:88 aspect ratio (252x352, or 276x376 with 3mm bleed).
 */
export function renderCardSvg(card: CardFull, options?: RenderCardSvgOptions): string {
  const showBleed = options?.showBleed ?? false;
  const vbWidth = showBleed ? CARD_BLEED_VIEW_WIDTH : CARD_VIEW_WIDTH;
  const vbHeight = showBleed ? CARD_BLEED_VIEW_HEIGHT : CARD_VIEW_HEIGHT;
  const width = options?.width ?? vbWidth;
  const height = options?.height ?? vbHeight;
  const offset = showBleed ? CARD_BLEED_UNITS : 0;

  const palette = getPolityPalette(card.polity);
  const safeId = sanitizeId(card.id);
  const clipArtId = `kl-art-${safeId}`;

  // Aspect icons positioned next to top-left cost badge
  const aspectStartX = card.cardType === "DIRECTOR" || card.cardType === "COLONY" ? 76 : 46;
  const aspectIcons = card.aspects
    .map((aspect, idx) => renderAspectIconInner(aspect, aspectStartX + idx * 22, 12, 20))
    .join("");

  // Card title auto-sizing for long names
  const nameFontSize = card.name.length > 26 ? 11.4 : card.name.length > 20 ? 12.4 : 13.6;
  const tierSuffix = card.draftTier ? ` · ${card.draftTier}` : "";
  const subtitle = `${palette.label.toUpperCase()} · ${card.cardType}${tierSuffix}`;

  // Rules & keyword layout inside expanded text box (x: 12..240, y: 196..316)
  const primitives: readonly Primitive[] =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.primitives
      : [];
  const { svg: keywordSvg, nextY: textStartY } = renderKeywordPills(primitives, 19, 202, 215);

  // Adaptive larger main rules text sizing so every card is crisp and legible without overflow
  const combinedLen =
    (card.cardType === "DIRECTOR" && card.commandText ? card.commandText.length + 9 : 0) +
    (card.rulesText ? card.rulesText.length : 0);
  const hasKeywords = primitives.length > 0;
  let rulesFontSize = 11.4;
  let lineStep = 14.0;
  let wrapChars = 29;
  let maxTotalLines = 6;
  if (combinedLen > 135 || (card.cardType === "DIRECTOR" && combinedLen > 105)) {
    rulesFontSize = 9.6;
    lineStep = 11.6;
    wrapChars = 36;
    maxTotalLines = 7;
  } else if (combinedLen > 78 || (hasKeywords && combinedLen > 55)) {
    rulesFontSize = 10.4;
    lineStep = 12.8;
    wrapChars = 33;
    maxTotalLines = 6;
  }

  const rulesLines: string[] = [];
  if (card.cardType === "DIRECTOR" && card.commandText) {
    const cmdWrapped = wrapText(`COMMAND: ${card.commandText}`, wrapChars, 4);
    rulesLines.push(...cmdWrapped);
  }
  if (card.rulesText) {
    const remaining = Math.max(1, maxTotalLines - rulesLines.length);
    rulesLines.push(...wrapText(card.rulesText, wrapChars, remaining));
  }

  const LABEL_PREFIX_RE = /^(COMMAND:|On Play:|On Attack:|On Defeat:)\s*(.*)$/;
  let cursorY = textStartY + rulesFontSize * 0.92;
  const rulesTextSvg = rulesLines
    .map((line) => {
      const y = cursorY;
      cursorY += lineStep;
      const m = LABEL_PREFIX_RE.exec(line);
      if (m) {
        const prefix = m[1] ?? "";
        const rest = m[2] ?? "";
        return `<text x="19" y="${y.toFixed(1)}" fill="${palette.text}" font-family="${FONT_SANS}" font-size="${rulesFontSize.toFixed(1)}" font-weight="400"><tspan fill="${palette.accent}" font-weight="700">${escapeXml(prefix)}</tspan>${rest ? ` ${escapeXml(rest)}` : ""}</text>`;
      }
      return `<text x="19" y="${y.toFixed(1)}" fill="${palette.text}" font-family="${FONT_SANS}" font-size="${rulesFontSize.toFixed(1)}" font-weight="400">${escapeXml(line)}</text>`;
    })
    .join("");

  // Flavor text if vertical room remains inside text box (y <= 313)
  let flavorSvg = "";
  const availableFlavorSpace = 313 - cursorY;
  if (card.flavorText && availableFlavorSpace >= 13) {
    const maxFlavorLines = availableFlavorSpace >= 24 ? 2 : 1;
    const flavorLines = wrapText(card.flavorText, 38, maxFlavorLines);
    const dividerY = cursorY - 4;
    const flavorNodes = flavorLines
      .map((line, idx) => {
        const fy = dividerY + 10.5 + idx * 10;
        return `<text x="19" y="${fy.toFixed(1)}" fill="${palette.mutedText}" font-family="${FONT_SANS}" font-size="8.2" font-style="italic" opacity="0.9">${escapeXml(line)}</text>`;
      })
      .join("");
    flavorSvg = `<line x1="19" y1="${dividerY.toFixed(1)}" x2="233" y2="${dividerY.toFixed(1)}" stroke="${palette.border}" stroke-width="0.6" opacity="0.6"/>${flavorNodes}`;
  }

  // Art window: x=12, y=40, w=228, h=118; art coordinate space is 256x192
  const artScaleX = (228 / 256).toFixed(5);
  const artScaleY = (118 / 192).toFixed(5);

  const artBaseUrl = options?.artBaseUrl ?? "./";
  let artImageOverlay = "";
  if (card.artAsset) {
    const isAbsolute =
      card.artAsset.startsWith("http://") ||
      card.artAsset.startsWith("https://") ||
      card.artAsset.startsWith("data:") ||
      card.artAsset.startsWith("/");
    const href = isAbsolute
      ? card.artAsset
      : `${artBaseUrl.endsWith("/") ? artBaseUrl : `${artBaseUrl}/`}${card.artAsset.replace(/^\.?\//, "")}`;
    artImageOverlay = `<image href="${escapeXml(href)}" x="12" y="40" width="228" height="118" preserveAspectRatio="xMidYMid slice"/>`;
  }

  const bleedBackground = showBleed
    ? `<rect x="0" y="0" width="${vbWidth}" height="${vbHeight}" fill="${palette.bg}"/>`
    : "";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${vbWidth} ${vbHeight}" role="img" aria-label="${escapeXml(card.name)} (${escapeXml(card.id)})">`,
    `<defs>`,
    `<clipPath id="${clipArtId}"><rect x="12" y="40" width="228" height="118" rx="4"/></clipPath>`,
    `</defs>`,
    bleedBackground,
    `<g transform="translate(${offset},${offset})">`,
    // Card chassis background & outer frame
    `<rect x="0" y="0" width="${CARD_VIEW_WIDTH}" height="${CARD_VIEW_HEIGHT}" rx="${showBleed ? 0 : 10}" fill="${palette.bg}"/>`,
    `<rect x="4" y="4" width="244" height="344" rx="7" fill="none" stroke="${palette.border}" stroke-width="1.5"/>`,
    `<path d="M4,20 L4,11 Q4,4 11,4 L24,4 M228,4 L241,4 Q248,4 248,11 L248,20" fill="none" stroke="${palette.accent}" stroke-width="2" opacity="0.85"/>`,
    `<path d="M4,332 L4,341 Q4,348 11,348 L24,348 M228,348 L241,348 Q248,348 248,341 L248,332" fill="none" stroke="${palette.primary}" stroke-width="2" opacity="0.85"/>`,
    // Top bar
    renderTopCostBadge(card, palette.primary, palette.accent),
    aspectIcons,
    renderTopRightBadge(card, palette.primary, palette.accent),
    // Procedural Art box (with optional generated WebP/PNG image overlay)
    `<g clip-path="url(#${clipArtId})">`,
    `<g transform="translate(12,40) scale(${artScaleX},${artScaleY})">`,
    renderCardArtInner(card),
    `</g>`,
    artImageOverlay,
    `</g>`,
    `<rect x="12" y="40" width="228" height="118" rx="4" fill="none" stroke="${palette.primary}" stroke-width="1.3"/>`,
    // Title & Polity banner
    `<rect x="12" y="162" width="228" height="30" rx="3" fill="${palette.panel}" stroke="${palette.border}" stroke-width="0.9"/>`,
    `<rect x="12" y="162" width="3.5" height="30" rx="1.5" fill="${palette.primary}"/>`,
    `<text x="21" y="177" fill="${palette.text}" font-family="${FONT_SANS}" font-size="${nameFontSize}" font-weight="800" letter-spacing="0.1">${escapeXml(card.name)}</text>`,
    `<text x="21" y="187.5" fill="${palette.mutedText}" font-family="${FONT_MONO}" font-size="7.2" font-weight="600" letter-spacing="0.5">${escapeXml(subtitle)}</text>`,
    // Rules & Flavor text box
    `<rect x="12" y="196" width="228" height="120" rx="4" fill="${palette.panel}" stroke="${palette.border}" stroke-width="0.9"/>`,
    `<rect x="12" y="196" width="3" height="120" rx="1.5" fill="${palette.accent}" opacity="0.75"/>`,
    keywordSvg,
    rulesTextSvg,
    flavorSvg,
    // Bottom stat & ID bar
    renderBottomBar(card, palette.primary, palette.accent, palette.mutedText),
    `</g>`,
    `</svg>`,
  ].join("");
}

/**
 * Renders a semantic HTML wrapper embedding the SVG card for web galleries and tooltips.
 */
export function renderCardHtml(card: CardFull, options?: RenderCardHtmlOptions): string {
  const compact = options?.compact ?? false;
  const width = compact ? 189 : CARD_VIEW_WIDTH;
  const height = compact ? 264 : CARD_VIEW_HEIGHT;
  const svg = renderCardSvg(card, { width, height });
  const classes = compact ? "kl-card kl-card--compact" : "kl-card";

  return [
    `<article class="${classes}" data-card-id="${escapeXml(card.id)}" data-card-type="${escapeXml(card.cardType)}" data-polity="${escapeXml(card.polity)}" role="figure" aria-label="${escapeXml(card.name)}">`,
    svg,
    `</article>`,
  ].join("");
}
