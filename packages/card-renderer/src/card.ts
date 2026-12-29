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

/** Compact battlefield tile dimensions (for /play dual-arena lanes). */
export const BOARD_TILE_WIDTH = 164;
export const BOARD_TILE_HEIGHT = 148;

export interface LiveUnitStats {
  atk: number;
  maxHp: number;
  damage: number;
  hasShield?: boolean;
  armor?: number;
  exhausted?: boolean;
  extraKeywords?: readonly Primitive[];
}

export interface RenderCardSvgOptions {
  width?: number;
  height?: number;
  showBleed?: boolean;
  artBaseUrl?: string;
  liveStats?: LiveUnitStats;
}

export interface RenderCardHtmlOptions {
  compact?: boolean;
}

const FONT_SANS = "'Inter','Segoe UI',system-ui,-apple-system,sans-serif";
const FONT_MONO = "'JetBrains Mono','Fira Code',ui-monospace,monospace";
const TABULAR_STYLE = "font-variant-numeric:tabular-nums";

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
 * Strips leading static keyword sentences (e.g. "Sentinel, Shielded, Armor 1.")
 * from rulesText because those keywords are already rendered as header pills.
 */
export function stripStaticKeywordsFromRulesText(rulesText: string): string {
  const trimmed = rulesText.trim();
  if (!trimmed || trimmed === "—" || trimmed === "-") return "";
  const staticKwPrefixRe =
    /^(?:(?:Sentinel|Shielded|Overwhelm|Ambush|Saboteur|Elusive|Armor\s+\d+|Raid\s+\d+|Restore\s+\d+)(?:\s*,\s*)?)+\.\s*/i;
  return trimmed.replace(staticKwPrefixRe, "").trim();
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

function resolveArtHref(artAsset: string | undefined, artBaseUrl: string): string | null {
  if (!artAsset) return null;
  const isAbsolute =
    artAsset.startsWith("http://") ||
    artAsset.startsWith("https://") ||
    artAsset.startsWith("data:") ||
    artAsset.startsWith("/");
  if (isAbsolute) return artAsset;
  const base = artBaseUrl.endsWith("/") ? artBaseUrl : `${artBaseUrl}/`;
  return `${base}${artAsset.replace(/^\.?\//, "")}`;
}

/**
 * Top-left Cost / Deploy / Colony HP badge — enlarged solid dark-steel fill with crisp white numeral.
 */
function renderTopCostBadge(card: CardFull, primary: string, accent: string): string {
  if (card.cardType === "DIRECTOR") {
    return [
      `<g transform="translate(10,6)">`,
      `<polygon points="4,0 58,0 64,6 64,26 58,32 4,32 0,28 0,4" fill="#1e293b" stroke="${accent}" stroke-width="1.8"/>`,
      `<line x1="5" y1="2" x2="57" y2="2" stroke="#64748b" stroke-width="0.9" opacity="0.7"/>`,
      `<text x="32" y="10.5" text-anchor="middle" fill="${accent}" font-family="${FONT_MONO}" font-size="6.8" font-weight="800" letter-spacing="0.7">DEPLOY</text>`,
      `<text x="32" y="27" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="17" font-weight="800" style="${TABULAR_STYLE}">${card.deployCost}</text>`,
      `</g>`,
    ].join("");
  }

  if (card.cardType === "COLONY") {
    return [
      `<g transform="translate(10,6)">`,
      `<polygon points="4,0 60,0 66,6 66,26 60,32 4,32 0,28 0,4" fill="#14532d" stroke="#4ade80" stroke-width="1.8"/>`,
      `<line x1="5" y1="2" x2="59" y2="2" stroke="#86efac" stroke-width="0.9" opacity="0.6"/>`,
      `<text x="33" y="10.5" text-anchor="middle" fill="#bbf7d0" font-family="${FONT_MONO}" font-size="6.8" font-weight="800" letter-spacing="0.6">COLONY</text>`,
      `<text x="33" y="26.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="15.5" font-weight="800" style="${TABULAR_STYLE}">${card.hp}</text>`,
      `</g>`,
    ].join("");
  }

  // UNIT, EVENT, TOKEN: enlarged heavy dark-steel hexagon with bright white numeral
  return [
    `<g transform="translate(9,4)">`,
    `<polygon points="17,0 34,8.5 34,26.5 17,35 0,26.5 0,8.5" fill="#1e293b" stroke="${accent}" stroke-width="2"/>`,
    `<polygon points="17,2.6 31.4,9.8 31.4,25.2 17,32.4 2.6,25.2 2.6,9.8" fill="none" stroke="#94a3b8" stroke-width="0.8" opacity="0.45"/>`,
    `<text x="17" y="24" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="18.5" font-weight="800" style="${TABULAR_STYLE}">${card.cost}</text>`,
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
      `<g transform="translate(174,10)">`,
      `<rect x="0" y="0" width="66" height="22" rx="4" fill="${bg}" stroke="${border}" stroke-width="1.2"/>`,
      renderArenaIconInner(card.arena, 3, 3, 16),
      `<text x="42" y="14.2" text-anchor="middle" fill="#f8fafc" font-family="${FONT_MONO}" font-size="7.5" font-weight="700" letter-spacing="0.5">${label}</text>`,
      `</g>`,
    ].join("");
  }

  const typeLabel = card.cardType;
  return [
    `<g transform="translate(182,10)">`,
    `<rect x="0" y="0" width="58" height="22" rx="4" fill="#14171f" stroke="${primary}" stroke-width="1.2"/>`,
    `<text x="29" y="14.2" text-anchor="middle" fill="${accent}" font-family="${FONT_MONO}" font-size="7.8" font-weight="700" letter-spacing="0.7">${typeLabel}</text>`,
    `</g>`,
  ].join("");
}

function renderKeywordPills(
  primitives: readonly Primitive[],
  startX: number,
  startY: number,
  maxWidth: number,
): { svg: string; nextY: number } {
  if (primitives.length === 0) {
    return { svg: "", nextY: startY };
  }

  const pillHeight = 13.5;
  const gapX = 4;
  const gapY = 3.5;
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

  return { svg: parts.join(""), nextY: cy + pillHeight + 4 };
}

/**
 * Oversized high-contrast solid-fill beveled Attack chevron/trapezoid (no "ATK" text label).
 */
function renderAttackBadge(atk: number, x: number, y: number, scale = 1): string {
  return [
    `<g transform="translate(${x},${y}) scale(${scale})">`,
    `<polygon points="0,4 6,0 44,0 52,16 44,32 6,32 0,28" fill="#dc2626" stroke="#fecaca" stroke-width="1.6"/>`,
    `<polygon points="2,5.5 7,2 42.5,2 49.4,16 42.5,30 7,30 2,26.5" fill="none" stroke="#7f1d1d" stroke-width="1"/>`,
    `<line x1="7" y1="2.8" x2="41" y2="2.8" stroke="#ffffff" stroke-width="1.2" opacity="0.45"/>`,
    `<text x="25" y="23.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="22" font-weight="800" style="${TABULAR_STYLE}">${atk}</text>`,
    `</g>`,
  ].join("");
}

/**
 * Oversized high-contrast solid-fill beveled HP flat-top hexagon (no "HP" text label).
 * Displays remaining HP directly in warning-amber/red when damaged, with optional -X damage pip.
 */
function renderHpBadge(
  displayHp: number,
  damage: number,
  maxHp: number,
  x: number,
  y: number,
  scale = 1,
): string {
  const isDamaged = damage > 0;
  const isCritical = isDamaged && (displayHp <= 1 || displayHp <= Math.floor(maxHp / 2));
  const fill = isCritical ? "#b91c1c" : isDamaged ? "#d97706" : "#15803d";
  const stroke = isCritical ? "#fecaca" : isDamaged ? "#fef08a" : "#bbf7d0";
  const innerStroke = isCritical ? "#450a0a" : isDamaged ? "#78350f" : "#052e16";

  const damagePip = isDamaged
    ? [
        `<g transform="translate(-22,7)">`,
        `<rect x="0" y="0" width="22" height="16" rx="4" fill="#111827" stroke="#f59e0b" stroke-width="1.2"/>`,
        `<text x="11" y="11.5" text-anchor="middle" fill="#fde047" font-family="${FONT_MONO}" font-size="9.5" font-weight="800" style="${TABULAR_STYLE}">-${damage}</text>`,
        `</g>`,
      ].join("")
    : "";

  return [
    `<g transform="translate(${x},${y}) scale(${scale})">`,
    damagePip,
    `<polygon points="10,0 42,0 52,16 42,32 10,32 0,16" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`,
    `<polygon points="11.2,2.2 40.8,2.2 49.4,16 40.8,29.8 11.2,29.8 2.6,16" fill="none" stroke="${innerStroke}" stroke-width="1"/>`,
    `<line x1="12" y1="3" x2="40" y2="3" stroke="#ffffff" stroke-width="1.2" opacity="0.4"/>`,
    `<text x="26" y="23.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="22" font-weight="800" style="${TABULAR_STYLE}">${displayHp}</text>`,
    `</g>`,
  ].join("");
}

function renderBottomBar(
  card: CardFull,
  accent: string,
  mutedText: string,
  liveStats?: LiveUnitStats,
): string {
  const parts: string[] = [];

  // Center card ID footer
  parts.push(
    `<text x="126" y="338" text-anchor="middle" fill="${mutedText}" font-family="${FONT_MONO}" font-size="7.5" font-weight="600" letter-spacing="0.8">${escapeXml(card.id)}</text>`,
  );

  if (card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN") {
    const atk = liveStats ? liveStats.atk : card.atk;
    const maxHp = liveStats ? liveStats.maxHp : card.hp;
    const damage = liveStats ? liveStats.damage : 0;
    const remHp = Math.max(0, maxHp - damage);

    parts.push(renderAttackBadge(atk, 8, 315, 1));
    parts.push(renderHpBadge(remHp, damage, maxHp, 192, 315, 1));
  } else if (card.cardType === "COLONY") {
    const maxHp = liveStats ? liveStats.maxHp : card.hp;
    const damage = liveStats ? liveStats.damage : 0;
    const remHp = Math.max(0, maxHp - damage);
    parts.push(renderHpBadge(remHp, damage, maxHp, 192, 315, 1));
  } else {
    parts.push(
      `<text x="236" y="338" text-anchor="end" fill="${accent}" font-family="${FONT_MONO}" font-size="7.5" font-weight="700" letter-spacing="0.7">EVENT</text>`,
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

  // Aspect icons positioned next to top-left cost/deploy badge
  const aspectStartX = card.cardType === "DIRECTOR" || card.cardType === "COLONY" ? 80 : 50;
  const aspectIcons = card.aspects
    .map((aspect, idx) => renderAspectIconInner(aspect, aspectStartX + idx * 22, 11, 20))
    .join("");

  // Card title auto-sizing for long names
  const nameFontSize =
    card.name.length > 31 ? 10.2 : card.name.length > 26 ? 11.0 : card.name.length > 20 ? 12.2 : 13.4;
  const tierSuffix = card.draftTier ? ` · ${card.draftTier}` : "";
  const subtitle = `${palette.label.toUpperCase()} · ${card.cardType}${tierSuffix}`;

  // Rules & keyword layout inside text box (x: 12..240, y: 198..312)
  const primitives: readonly Primitive[] =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.primitives
      : [];
  const { svg: keywordSvg, nextY: textStartY } = renderKeywordPills(primitives, 19, 203, 215);

  // Strip redundant static keywords from body text (already displayed as header pills)
  const cleanRulesText =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR"
      ? stripStaticKeywordsFromRulesText(card.rulesText)
      : card.rulesText.trim();

  const isDirector = card.cardType === "DIRECTOR";
  const hasCommand = isDirector && Boolean(card.commandText);
  const combinedLen =
    (hasCommand && card.commandText ? card.commandText.length + 9 : 0) +
    (cleanRulesText ? cleanRulesText.length + (isDirector ? 10 : 0) : 0);

  let rulesFontSize = 11.2;
  let lineStep = 13.6;
  let wrapChars = 29;
  if (isDirector && combinedLen > 115) {
    rulesFontSize = 9.2;
    lineStep = 11.0;
    wrapChars = 37;
  } else if (isDirector || combinedLen > 90) {
    rulesFontSize = 9.8;
    lineStep = 11.8;
    wrapChars = 35;
  } else if (combinedLen > 58 || (primitives.length > 0 && combinedLen > 45)) {
    rulesFontSize = 10.4;
    lineStep = 12.6;
    wrapChars = 32;
  }

  const LABEL_PREFIX_RE = /^(COMMAND:|DEPLOYED:|On Play:|On Attack:|On Defeat:)\s*(.*)$/;
  const renderStyledLine = (line: string, y: number): string => {
    const m = LABEL_PREFIX_RE.exec(line);
    if (m) {
      const prefix = m[1] ?? "";
      const rest = m[2] ?? "";
      return `<text x="19" y="${y.toFixed(1)}" fill="${palette.text}" font-family="${FONT_SANS}" font-size="${rulesFontSize.toFixed(1)}" font-weight="400"><tspan fill="${palette.accent}" font-weight="700">${escapeXml(prefix)}</tspan>${rest ? ` ${escapeXml(rest)}` : ""}</text>`;
    }
    return `<text x="19" y="${y.toFixed(1)}" fill="${palette.text}" font-family="${FONT_SANS}" font-size="${rulesFontSize.toFixed(1)}" font-weight="400">${escapeXml(line)}</text>`;
  };

  let cursorY = textStartY + rulesFontSize * 0.92;
  const rulesParts: string[] = [];

  if (hasCommand && card.commandText) {
    const cmdLines = wrapText(`COMMAND: ${card.commandText}`, wrapChars, 4);
    for (const line of cmdLines) {
      rulesParts.push(renderStyledLine(line, cursorY));
      cursorY += lineStep;
    }
    if (cleanRulesText) {
      // Thin horizontal divider between COMMAND: and DEPLOYED: abilities
      const sepY = cursorY - lineStep * 0.52;
      rulesParts.push(
        `<line x1="19" y1="${sepY.toFixed(1)}" x2="233" y2="${sepY.toFixed(1)}" stroke="${palette.border}" stroke-width="0.7" opacity="0.75"/>`,
      );
      cursorY += 3.5;
      const deployedLines = wrapText(`DEPLOYED: ${cleanRulesText}`, wrapChars, 3);
      for (const line of deployedLines) {
        rulesParts.push(renderStyledLine(line, cursorY));
        cursorY += lineStep;
      }
    }
  } else if (cleanRulesText) {
    const bodyLines = wrapText(cleanRulesText, wrapChars, 6);
    for (const line of bodyLines) {
      rulesParts.push(renderStyledLine(line, cursorY));
      cursorY += lineStep;
    }
  }

  const rulesTextSvg = rulesParts.join("");

  // Flavor text if vertical room remains inside text box (y <= 309) without mid-sentence clipping
  let flavorSvg = "";
  const effectiveCursor = rulesParts.length === 0 ? textStartY + 4 : cursorY;
  const availableFlavorSpace = 309 - effectiveCursor;
  if (card.flavorText && availableFlavorSpace >= 13) {
    const maxFlavorLines = availableFlavorSpace >= 21 ? 2 : 1;
    const allFlavorLines = wrapText(card.flavorText, 40);
    if (allFlavorLines.length <= maxFlavorLines) {
      const dividerY = effectiveCursor - 3;
      const flavorNodes = allFlavorLines
        .map((line, idx) => {
          const fy = dividerY + 9.8 + idx * 9.5;
          return `<text x="19" y="${fy.toFixed(1)}" fill="${palette.mutedText}" font-family="${FONT_SANS}" font-size="8.0" font-style="italic" opacity="0.9">${escapeXml(line)}</text>`;
        })
        .join("");
      flavorSvg = `<line x1="19" y1="${dividerY.toFixed(1)}" x2="233" y2="${dividerY.toFixed(1)}" stroke="${palette.border}" stroke-width="0.6" opacity="0.55"/>${flavorNodes}`;
    }
  }

  // Art window: x=12, y=42, w=228, h=118 (framed cleanly for 4:3 art)
  const artScaleX = (228 / 256).toFixed(5);
  const artScaleY = (118 / 192).toFixed(5);

  const artHref = resolveArtHref(card.artAsset, options?.artBaseUrl ?? "./");
  const artImageOverlay = artHref
    ? `<image href="${escapeXml(artHref)}" x="12" y="42" width="228" height="118" preserveAspectRatio="xMidYMid slice"/>`
    : "";

  const bleedBackground = showBleed
    ? `<rect x="0" y="0" width="${vbWidth}" height="${vbHeight}" fill="${palette.bg}"/>`
    : "";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${vbWidth} ${vbHeight}" role="img" aria-label="${escapeXml(card.name)} (${escapeXml(card.id)})">`,
    `<defs>`,
    `<clipPath id="${clipArtId}"><rect x="12" y="42" width="228" height="118" rx="4"/></clipPath>`,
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
    // Art box (procedural SVG fallback + optional generated WebP overlay)
    `<g clip-path="url(#${clipArtId})">`,
    `<g transform="translate(12,42) scale(${artScaleX},${artScaleY})">`,
    renderCardArtInner(card),
    `</g>`,
    artImageOverlay,
    `</g>`,
    `<rect x="12" y="42" width="228" height="118" rx="4" fill="none" stroke="${palette.primary}" stroke-width="1.3"/>`,
    // Title & Polity banner
    `<rect x="12" y="164" width="228" height="30" rx="3" fill="${palette.panel}" stroke="${palette.border}" stroke-width="0.9"/>`,
    `<rect x="12" y="164" width="3.5" height="30" rx="1.5" fill="${palette.primary}"/>`,
    `<text x="21" y="179" fill="${palette.text}" font-family="${FONT_SANS}" font-size="${nameFontSize}" font-weight="800" letter-spacing="0.1">${escapeXml(card.name)}</text>`,
    `<text x="21" y="189.5" fill="${palette.mutedText}" font-family="${FONT_MONO}" font-size="7.1" font-weight="600" letter-spacing="0.5">${escapeXml(subtitle)}</text>`,
    // Rules & Flavor text box
    `<rect x="12" y="198" width="228" height="114" rx="4" fill="${palette.panel}" stroke="${palette.border}" stroke-width="0.9"/>`,
    `<rect x="12" y="198" width="3" height="114" rx="1.5" fill="${palette.accent}" opacity="0.75"/>`,
    keywordSvg,
    rulesTextSvg,
    flavorSvg,
    // Bottom stat & ID bar (oversized solid badges)
    renderBottomBar(card, palette.accent, palette.mutedText, options?.liveStats),
    `</g>`,
    `</svg>`,
  ].join("");
}

/**
 * Renders a compact battlefield Board Tile (164x148) for deployed units on /play:
 * 4:3 art crop + oversized Cost/ATK/Remaining-HP badges + compact keyword strip + Shield/Armor overlays.
 */
export function renderBoardTileSvg(
  card: CardFull,
  liveStats: LiveUnitStats,
  options?: { width?: number; height?: number; artBaseUrl?: string },
): string {
  const width = options?.width ?? BOARD_TILE_WIDTH;
  const height = options?.height ?? BOARD_TILE_HEIGHT;
  const palette = getPolityPalette(card.polity);
  const safeId = sanitizeId(`${card.id}_tile_${liveStats.atk}_${liveStats.damage}`);
  const clipId = `kl-tile-art-${safeId}`;

  const remHp = Math.max(0, liveStats.maxHp - liveStats.damage);
  const costVal =
    card.cardType === "DIRECTOR" ? card.deployCost : card.cardType === "COLONY" ? 0 : card.cost;

  const basePrimitives: readonly Primitive[] =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.primitives
      : [];
  const allKeywords: Primitive[] = [...basePrimitives];
  if (liveStats.extraKeywords) {
    for (const kw of liveStats.extraKeywords) {
      if (!allKeywords.includes(kw)) allKeywords.push(kw);
    }
  }

  // Render compact keyword strip (up to 3 pills)
  let kwX = 8;
  const kwParts: string[] = [];
  for (const kw of allKeywords.slice(0, 3)) {
    const { svg, width: pillW } = renderKeywordBadgeInner(kw, 0, 0, 12.5);
    if (kwX + pillW > BOARD_TILE_WIDTH - 8) break;
    kwParts.push(`<g transform="translate(${kwX},99)">${svg}</g>`);
    kwX += pillW + 3;
  }

  const artHref = resolveArtHref(card.artAsset, options?.artBaseUrl ?? "./");
  // 4:3 art box: x=6, y=6, w=152, h=90 (plus artScale for procedural fallback)
  const artScaleX = (152 / 256).toFixed(5);
  const artScaleY = (90 / 192).toFixed(5);

  const shieldOverlay = liveStats.hasShield
    ? [
        `<g transform="translate(124,9)">`,
        `<polygon points="15,0 30,5 28,20 15,28 2,20 0,5" fill="#0891b2" stroke="#cffafe" stroke-width="1.6"/>`,
        `<text x="15" y="18" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="10" font-weight="800">SHD</text>`,
        `</g>`,
      ].join("")
    : "";

  const armorOverlay =
    liveStats.armor && liveStats.armor > 0
      ? [
          `<g transform="translate(${liveStats.hasShield ? 94 : 126},10)">`,
          `<rect x="0" y="0" width="28" height="20" rx="4" fill="#334155" stroke="#e2e8f0" stroke-width="1.3"/>`,
          `<text x="14" y="13.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="10" font-weight="800" style="${TABULAR_STYLE}">A${liveStats.armor}</text>`,
          `</g>`,
        ].join("")
      : "";

  const exhaustedBanner = liveStats.exhausted
    ? `<rect x="6" y="6" width="152" height="90" rx="5" fill="#020617" opacity="0.45"/><text x="82" y="54" text-anchor="middle" fill="#cbd5e1" font-family="${FONT_MONO}" font-size="11" font-weight="800" letter-spacing="1.4" opacity="0.9">EXHAUSTED</text>`
    : "";

  const shortName = card.name.length > 21 ? `${card.name.slice(0, 20)}…` : card.name;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${BOARD_TILE_WIDTH} ${BOARD_TILE_HEIGHT}" role="img" aria-label="${escapeXml(card.name)} (${liveStats.atk}/${remHp})">`,
    `<defs>`,
    `<clipPath id="${clipId}"><rect x="6" y="6" width="152" height="90" rx="5"/></clipPath>`,
    `</defs>`,
    `<rect x="0" y="0" width="${BOARD_TILE_WIDTH}" height="${BOARD_TILE_HEIGHT}" rx="8" fill="${palette.bg}" stroke="${palette.primary}" stroke-width="1.6"/>`,
    // 4:3 Art crop
    `<g clip-path="url(#${clipId})">`,
    `<g transform="translate(6,6) scale(${artScaleX},${artScaleY})">`,
    renderCardArtInner(card),
    `</g>`,
    artHref
      ? `<image href="${escapeXml(artHref)}" x="6" y="6" width="152" height="90" preserveAspectRatio="xMidYMid slice"/>`
      : "",
    // Bottom gradient scrim for crisp name legibility
    `<rect x="6" y="72" width="152" height="24" fill="#090d14" opacity="0.82"/>`,
    `<text x="12" y="88" fill="#f8fafc" font-family="${FONT_SANS}" font-size="10.5" font-weight="800">${escapeXml(shortName)}</text>`,
    exhaustedBanner,
    `</g>`,
    // Top-left Cost hex
    `<g transform="translate(8,8)">`,
    `<polygon points="13,0 26,6.5 26,19.5 13,26 0,19.5 0,6.5" fill="#1e293b" stroke="${palette.accent}" stroke-width="1.6"/>`,
    `<text x="13" y="18" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="14" font-weight="800" style="${TABULAR_STYLE}">${costVal}</text>`,
    `</g>`,
    shieldOverlay,
    armorOverlay,
    // Compact keyword strip
    kwParts.join(""),
    // Oversized bottom ATK chevron & Remaining HP hex
    renderAttackBadge(liveStats.atk, 6, 116, 0.88),
    renderHpBadge(remHp, liveStats.damage, liveStats.maxHp, 112, 116, 0.88),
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
