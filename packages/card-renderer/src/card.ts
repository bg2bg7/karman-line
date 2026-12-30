import type { CardFull, Primitive } from "@game/cards";
import { renderCardArtInner } from "./art.js";
import {
  chamferRectPoints,
  DOCTRINE_FRAME_TOKENS,
  renderPolityWatermark,
  resolveFrameVariant,
  STANCE_FRAME_TOKENS,
  type ResolvedFrameInfo,
} from "./frame-variant.js";
import {
  renderArenaIconInner,
  renderAspectIconInner,
  renderKeywordBadgeInner,
} from "./icons.js";
import { getPolityPalette } from "./palettes.js";

/** Standard 63mm x 88mm portrait card at 4 SVG units per mm. */
export const SVG_UNITS_PER_MM = 4;
export const CARD_VIEW_WIDTH = 252;
export const CARD_VIEW_HEIGHT = 352;
/** Standard 88mm x 63mm landscape card (Colonies & Director Command face) at 4 SVG units per mm. */
export const CARD_LANDSCAPE_VIEW_WIDTH = 352;
export const CARD_LANDSCAPE_VIEW_HEIGHT = 252;
/** Default 3mm bleed on each side = 12 SVG units per side (69mm x 94mm portrait / 94mm x 69mm landscape). */
export const DEFAULT_BLEED_MM = 3;
export const CARD_BLEED_UNITS = DEFAULT_BLEED_MM * SVG_UNITS_PER_MM; // 12
export const CARD_BLEED_VIEW_WIDTH = CARD_VIEW_WIDTH + CARD_BLEED_UNITS * 2; // 276
export const CARD_BLEED_VIEW_HEIGHT = CARD_VIEW_HEIGHT + CARD_BLEED_UNITS * 2; // 376
export const CARD_LANDSCAPE_BLEED_VIEW_WIDTH =
  CARD_LANDSCAPE_VIEW_WIDTH + CARD_BLEED_UNITS * 2; // 376
export const CARD_LANDSCAPE_BLEED_VIEW_HEIGHT =
  CARD_LANDSCAPE_VIEW_HEIGHT + CARD_BLEED_UNITS * 2; // 276

/** Resolves per-side bleed in SVG units (4 units/mm) when showBleed is enabled. */
function resolveBleedUnits(showBleed: boolean, bleedMm?: number): number {
  if (!showBleed) return 0;
  const mm = bleedMm ?? DEFAULT_BLEED_MM;
  return mm > 0 ? Math.round(mm * SVG_UNITS_PER_MM) : 0;
}

/** Compact battlefield tile dimensions (for /play dual-arena lanes, with exact 4:3 art window). */
export const BOARD_TILE_WIDTH = 164;
export const BOARD_TILE_HEIGHT = 162;

export type DirectorFace = "COMMAND" | "DEPLOYED";
export type CardOrientation = "PORTRAIT" | "LANDSCAPE";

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
  /** Per-side print bleed in millimeters when showBleed is true. Defaults to 3 (12 SVG units). */
  bleedMm?: number;
  artBaseUrl?: string;
  liveStats?: LiveUnitStats;
  /** Which side of a double-sided Director to render. Defaults to "COMMAND" (horizontal front). */
  face?: DirectorFace;
}

export interface RenderCardHtmlOptions {
  compact?: boolean;
  /** Which side of a double-sided Director to render. Defaults to "COMMAND" (horizontal front). */
  face?: DirectorFace;
}

/**
 * Returns the physical orientation of a card face:
 * - COLONY: always LANDSCAPE (88x63mm)
 * - DIRECTOR: LANDSCAPE on COMMAND front, PORTRAIT on DEPLOYED unit back
 * - UNIT / EVENT / TOKEN: always PORTRAIT (63x88mm)
 */
export function getCardOrientation(card: CardFull, face?: DirectorFace): CardOrientation {
  if (card.cardType === "COLONY") return "LANDSCAPE";
  if (card.cardType === "DIRECTOR") {
    return face === "DEPLOYED" ? "PORTRAIT" : "LANDSCAPE";
  }
  return "PORTRAIT";
}

/**
 * Returns intrinsic SVG viewBox width, height, and orientation for a card face.
 */
export function getCardDimensions(
  card: CardFull,
  options?: { face?: DirectorFace; showBleed?: boolean; bleedMm?: number },
): { width: number; height: number; orientation: CardOrientation } {
  const orientation = getCardOrientation(card, options?.face);
  const offset = resolveBleedUnits(options?.showBleed ?? false, options?.bleedMm);
  if (orientation === "LANDSCAPE") {
    return {
      width: CARD_LANDSCAPE_VIEW_WIDTH + offset * 2,
      height: CARD_LANDSCAPE_VIEW_HEIGHT + offset * 2,
      orientation,
    };
  }
  return {
    width: CARD_VIEW_WIDTH + offset * 2,
    height: CARD_VIEW_HEIGHT + offset * 2,
    orientation,
  };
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
 * Strips leading static keyword sentences (e.g. "Intercept, Shielded, Armor 1.")
 * from rulesText because those keywords are already rendered as header pills.
 */
export function stripStaticKeywordsFromRulesText(rulesText: string): string {
  const trimmed = rulesText.trim();
  if (!trimmed || trimmed === "—" || trimmed === "-") return "";
  const staticKwPrefixRe =
    /^(?:(?:Intercept|Hot-Drop|Bypass|Breach|Salvo\s+\d+|Triage\s+\d+|Sentinel|Shielded|Overwhelm|Ambush|Saboteur|Elusive|Armor\s+\d+|Raid\s+\d+|Restore\s+\d+)(?:\s*,\s*)?)+\.\s*/i;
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

/**
 * Estimates rendered horizontal width (in SVG units) for proportional sans-serif text
 * so lines fill the available rules-box width cleanly without premature wrapping or clipping.
 */
function estimateSansWidthPx(text: string, fontSize: number, bold = false): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === " ") {
      units += 0.27;
    } else if ("ilIjtf1.,:;!|'()[]".includes(ch)) {
      units += 0.29;
    } else if ("mwMW".includes(ch)) {
      units += 0.82;
    } else if (ch >= "A" && ch <= "Z") {
      units += 0.65;
    } else if ((ch >= "0" && ch <= "9") || "+-/=·—".includes(ch)) {
      units += 0.56;
    } else {
      units += 0.51;
    }
  }
  return units * fontSize * (bold ? 1.07 : 1.0);
}

/**
 * Proportional pixel-width word wrapper for SVG rules and flavor text.
 */
export function wrapTextByWidth(
  text: string,
  maxWidthPx: number,
  fontSize: number,
  maxLines?: number,
): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];

  const LABEL_RE = /^(COMMAND:|DEPLOYED:|On Play:|On Attack:|On Defeat:)\s*/;
  const words = cleaned.split(" ");
  const lines: string[] = [];
  let current = "";

  const measureLine = (candidate: string, isFirstLine: boolean): number => {
    if (isFirstLine) {
      const m = LABEL_RE.exec(candidate);
      if (m) {
        const prefix = m[0];
        const rest = candidate.slice(prefix.length);
        return (
          estimateSansWidthPx(prefix, fontSize, true) +
          estimateSansWidthPx(rest, fontSize, false)
        );
      }
    }
    return estimateSansWidthPx(candidate, fontSize, false);
  };

  for (const word of words) {
    const isFirst = lines.length === 0;
    if (!current) {
      current = word;
    } else {
      const candidate = `${current} ${word}`;
      if (measureLine(candidate, isFirst) <= maxWidthPx) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
        if (maxLines !== undefined && lines.length >= maxLines) {
          return lines;
        }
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

interface ComputedFrameVisuals {
  frame: ResolvedFrameInfo;
  primary: string;
  accent: string;
  chassisBg: string;
  headerFill: string;
  panelFill: string;
  innerBorder: string;
  textColor: string;
  mutedTextColor: string;
  outerStroke: string;
  outerStrokeWidth: number;
  hasDoubleRail: boolean;
  doubleRailInnerColor: string;
  isChamfered: boolean;
  isRoundedSym: boolean;
  hasSymPinstripe: boolean;
  hasNeutralRivets: boolean;
  hasTwinTitleBar: boolean;
  hasMultiTitleGradient: boolean;
  titleBarFill?: string;
  secondaryPrimary: string | null;
  textureKind: "NONE" | "DOM_HATCH" | "SYM_CONTOUR";
  hasWatermark: boolean;
  defsExtra: string;
}

/**
 * Computes immutable 3-channel visual tokens and SVG <defs> for any FrameVariant.
 * Guaranteed zero dependency on UI cockpit CSS variables.
 */
function buildFrameVisuals(card: CardFull, uidPrefix: string): ComputedFrameVisuals {
  const frame = resolveFrameVariant(card.aspects);
  const dTok = DOCTRINE_FRAME_TOKENS[frame.doctrine];
  const d2Tok = frame.secondaryDoctrine ? DOCTRINE_FRAME_TOKENS[frame.secondaryDoctrine] : null;
  const dom = STANCE_FRAME_TOKENS.DOMINION;
  const sym = STANCE_FRAME_TOKENS.SYMBIOSIS;

  const borderGradId = `${uidPrefix}-bgrad`;
  const headerGradId = `${uidPrefix}-hgrad`;
  const titleGradId = `${uidPrefix}-tgrad`;
  const hatchPatId = `${uidPrefix}-hatch`;
  const contourPatId = `${uidPrefix}-contour`;
  const vigGradId = `${uidPrefix}-vig`;

  const defs: string[] = [];

  // Shared micro-texture patterns when needed
  const addDomHatch = () => {
    defs.push(
      `<pattern id="${hatchPatId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
        `<line x1="0" y1="0" x2="0" y2="8" stroke="${dom.primary}" stroke-width="1.6" opacity="0.06"/>` +
        `</pattern>`,
    );
    defs.push(
      `<radialGradient id="${vigGradId}" cx="50%" cy="50%" r="70%">` +
        `<stop offset="55%" stop-color="#0B0A0A" stop-opacity="0"/>` +
        `<stop offset="100%" stop-color="#000000" stop-opacity="0.55"/>` +
        `</radialGradient>`,
    );
  };

  const addSymContour = () => {
    defs.push(
      `<pattern id="${contourPatId}" width="32" height="24" patternUnits="userSpaceOnUse">` +
        `<path d="M0,12 Q8,4 16,12 T32,12 M0,22 Q10,16 20,22 T32,20 M0,3 Q12,9 24,3 T32,4" fill="none" stroke="#7BF1E6" stroke-width="0.9" opacity="0.065"/>` +
        `</pattern>`,
    );
  };

  switch (frame.variant) {
    case "DOCTRINE_DOM": {
      defs.push(
        `<linearGradient id="${borderGradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
          `<stop offset="0%" stop-color="${dTok.primary}"/>` +
          `<stop offset="58%" stop-color="${dTok.primary}"/>` +
          `<stop offset="68%" stop-color="${dom.primary}"/>` +
          `<stop offset="100%" stop-color="${dom.primary}"/>` +
          `</linearGradient>`,
      );
      defs.push(
        `<linearGradient id="${titleGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
          `<stop offset="0%" stop-color="${dTok.primary}"/>` +
          `<stop offset="46%" stop-color="${dTok.primary}"/>` +
          `<stop offset="54%" stop-color="${dom.primary}"/>` +
          `<stop offset="100%" stop-color="${dom.primary}"/>` +
          `</linearGradient>`,
      );
      addDomHatch();
      return {
        frame,
        primary: dTok.primary,
        accent: dom.accent,
        chassisBg: dom.chassis,
        headerFill: dom.headerBg,
        panelFill: dom.panel,
        innerBorder: dom.primary,
        textColor: dom.text,
        mutedTextColor: dom.mutedText,
        outerStroke: `url(#${borderGradId})`,
        outerStrokeWidth: 2.5,
        hasDoubleRail: false,
        doubleRailInnerColor: dom.primary,
        isChamfered: true,
        isRoundedSym: false,
        hasSymPinstripe: false,
        hasNeutralRivets: false,
        hasTwinTitleBar: false,
        hasMultiTitleGradient: false,
        titleBarFill: `url(#${titleGradId})`,
        secondaryPrimary: null,
        textureKind: "DOM_HATCH",
        hasWatermark: false,
        defsExtra: defs.join(""),
      };
    }

    case "PURE_DOM": {
      addDomHatch();
      return {
        frame,
        primary: dom.primary,
        accent: dom.accent,
        chassisBg: dom.chassis,
        headerFill: dom.headerBg,
        panelFill: dom.panel,
        innerBorder: dom.primary,
        textColor: dom.text,
        mutedTextColor: dom.mutedText,
        outerStroke: dom.primary,
        outerStrokeWidth: 2.5,
        hasDoubleRail: false,
        doubleRailInnerColor: dom.primary,
        isChamfered: true,
        isRoundedSym: false,
        hasSymPinstripe: false,
        hasNeutralRivets: false,
        hasTwinTitleBar: false,
        hasMultiTitleGradient: false,
        secondaryPrimary: null,
        textureKind: "DOM_HATCH",
        hasWatermark: false,
        defsExtra: defs.join(""),
      };
    }

    case "DOCTRINE_SYM": {
      defs.push(
        `<linearGradient id="${borderGradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
          `<stop offset="0%" stop-color="${dTok.primary}"/>` +
          `<stop offset="58%" stop-color="${dTok.primary}"/>` +
          `<stop offset="68%" stop-color="${sym.accent}"/>` +
          `<stop offset="100%" stop-color="${sym.primary}"/>` +
          `</linearGradient>`,
      );
      defs.push(
        `<linearGradient id="${headerGradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
          `<stop offset="0%" stop-color="#2B3E46"/>` +
          `<stop offset="100%" stop-color="#1E2F36"/>` +
          `</linearGradient>`,
      );
      addSymContour();
      return {
        frame,
        primary: dTok.primary,
        accent: sym.accent,
        chassisBg: sym.chassis,
        headerFill: `url(#${headerGradId})`,
        panelFill: sym.panel,
        innerBorder: sym.innerBorder,
        textColor: sym.text,
        mutedTextColor: sym.mutedText,
        outerStroke: `url(#${borderGradId})`,
        outerStrokeWidth: 2.5,
        hasDoubleRail: false,
        doubleRailInnerColor: sym.accent,
        isChamfered: false,
        isRoundedSym: true,
        hasSymPinstripe: true,
        hasNeutralRivets: false,
        hasTwinTitleBar: false,
        hasMultiTitleGradient: false,
        secondaryPrimary: null,
        textureKind: "SYM_CONTOUR",
        hasWatermark: false,
        defsExtra: defs.join(""),
      };
    }

    case "PURE_SYM": {
      defs.push(
        `<linearGradient id="${headerGradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
          `<stop offset="0%" stop-color="#2B4248"/>` +
          `<stop offset="100%" stop-color="#1B2E34"/>` +
          `</linearGradient>`,
      );
      addSymContour();
      return {
        frame,
        primary: sym.primary,
        accent: sym.accent,
        chassisBg: sym.chassis,
        headerFill: `url(#${headerGradId})`,
        panelFill: sym.panel,
        innerBorder: sym.innerBorder,
        textColor: sym.text,
        mutedTextColor: sym.mutedText,
        outerStroke: sym.primary,
        outerStrokeWidth: 2.5,
        hasDoubleRail: false,
        doubleRailInnerColor: sym.accent,
        isChamfered: false,
        isRoundedSym: true,
        hasSymPinstripe: true,
        hasNeutralRivets: false,
        hasTwinTitleBar: false,
        hasMultiTitleGradient: false,
        secondaryPrimary: null,
        textureKind: "SYM_CONTOUR",
        hasWatermark: false,
        defsExtra: defs.join(""),
      };
    }

    case "DOUBLE_DOCTRINE": {
      defs.push(
        `<linearGradient id="${headerGradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
          `<stop offset="0%" stop-color="${dTok.headerWash}"/>` +
          `<stop offset="100%" stop-color="${dTok.monoChassis}"/>` +
          `</linearGradient>`,
      );
      return {
        frame,
        primary: dTok.primary,
        accent: dTok.accent,
        chassisBg: dTok.monoChassis,
        headerFill: `url(#${headerGradId})`,
        panelFill: dTok.monoPanel,
        innerBorder: dTok.primary,
        textColor: dTok.text,
        mutedTextColor: dTok.mutedText,
        outerStroke: dTok.primary,
        outerStrokeWidth: 2.8,
        hasDoubleRail: true,
        doubleRailInnerColor: dTok.accent,
        isChamfered: false,
        isRoundedSym: false,
        hasSymPinstripe: false,
        hasNeutralRivets: false,
        hasTwinTitleBar: true,
        hasMultiTitleGradient: false,
        secondaryPrimary: null,
        textureKind: "NONE",
        hasWatermark: true,
        defsExtra: defs.join(""),
      };
    }

    case "MULTI_DOCTRINE": {
      const p2 = d2Tok ? d2Tok.primary : dTok.accent;
      defs.push(
        `<linearGradient id="${borderGradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
          `<stop offset="0%" stop-color="${dTok.primary}"/>` +
          `<stop offset="48%" stop-color="${dTok.primary}"/>` +
          `<stop offset="52%" stop-color="${p2}"/>` +
          `<stop offset="100%" stop-color="${p2}"/>` +
          `</linearGradient>`,
      );
      defs.push(
        `<linearGradient id="${titleGradId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
          `<stop offset="0%" stop-color="${dTok.primary}"/>` +
          `<stop offset="100%" stop-color="${p2}"/>` +
          `</linearGradient>`,
      );
      return {
        frame,
        primary: dTok.primary,
        accent: dTok.accent,
        chassisBg: dTok.monoChassis,
        headerFill: dTok.monoPanel,
        panelFill: dTok.monoPanel,
        innerBorder: dTok.monoBorder,
        textColor: dTok.text,
        mutedTextColor: dTok.mutedText,
        outerStroke: `url(#${borderGradId})`,
        outerStrokeWidth: 2.6,
        hasDoubleRail: false,
        doubleRailInnerColor: p2,
        isChamfered: false,
        isRoundedSym: false,
        hasSymPinstripe: false,
        hasNeutralRivets: false,
        hasTwinTitleBar: false,
        hasMultiTitleGradient: true,
        secondaryPrimary: p2,
        textureKind: "NONE",
        hasWatermark: false,
        defsExtra: defs.join(""),
      };
    }

    case "NEUTRAL": {
      return {
        frame,
        primary: dTok.primary,
        accent: dTok.accent,
        chassisBg: dTok.monoChassis,
        headerFill: dTok.monoPanel,
        panelFill: dTok.monoPanel,
        innerBorder: dTok.monoBorder,
        textColor: dTok.text,
        mutedTextColor: dTok.mutedText,
        outerStroke: dTok.primary,
        outerStrokeWidth: 2.0,
        hasDoubleRail: false,
        doubleRailInnerColor: dTok.accent,
        isChamfered: false,
        isRoundedSym: false,
        hasSymPinstripe: false,
        hasNeutralRivets: true,
        hasTwinTitleBar: false,
        hasMultiTitleGradient: false,
        secondaryPrimary: null,
        textureKind: "NONE",
        hasWatermark: false,
        defsExtra: "",
      };
    }

    case "MONO":
    default: {
      return {
        frame,
        primary: dTok.primary,
        accent: dTok.accent,
        chassisBg: dTok.monoChassis,
        headerFill: dTok.monoPanel,
        panelFill: dTok.monoPanel,
        innerBorder: dTok.monoBorder,
        textColor: dTok.text,
        mutedTextColor: dTok.mutedText,
        outerStroke: dTok.primary,
        outerStrokeWidth: 2.2,
        hasDoubleRail: false,
        doubleRailInnerColor: dTok.accent,
        isChamfered: false,
        isRoundedSym: false,
        hasSymPinstripe: false,
        hasNeutralRivets: false,
        hasTwinTitleBar: false,
        hasMultiTitleGradient: false,
        secondaryPrimary: null,
        textureKind: "NONE",
        hasWatermark: false,
        defsExtra: "",
      };
    }
  }
}

/**
 * Top-left Cost / Deploy / Colony HP badge — enlarged solid dark-steel fill with crisp white numeral.
 */
function renderTopCostBadge(card: CardFull, accent: string): string {
  if (card.cardType === "DIRECTOR") {
    return [
      `<g transform="translate(9,9)">`,
      `<polygon points="4,0 56,0 62,6 62,27 56,33 4,33 0,29 0,4" fill="#1e293b" stroke="${accent}" stroke-width="2"/>`,
      `<polygon points="5.5,2 54.5,2 59.5,7 59.5,26 54.5,31 5.5,31 2,27.5 2,5.5" fill="none" stroke="#fbbf24" stroke-width="0.85" opacity="0.7"/>`,
      `<text x="31" y="10.5" text-anchor="middle" fill="#fde68a" font-family="${FONT_MONO}" font-size="6.4" font-weight="800" letter-spacing="0.6">DIR UNIT</text>`,
      `<text x="31" y="27.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="16.8" font-weight="800" style="${TABULAR_STYLE}">${card.deployCost}</text>`,
      `</g>`,
    ].join("");
  }

  if (card.cardType === "COLONY") {
    return [
      `<g transform="translate(10,9)">`,
      `<polygon points="4,0 60,0 66,6 66,26 60,32 4,32 0,28 0,4" fill="#14532d" stroke="#4ade80" stroke-width="1.8"/>`,
      `<line x1="5" y1="2" x2="59" y2="2" stroke="#86efac" stroke-width="0.9" opacity="0.6"/>`,
      `<text x="33" y="10.5" text-anchor="middle" fill="#bbf7d0" font-family="${FONT_MONO}" font-size="6.8" font-weight="800" letter-spacing="0.6">COLONY</text>`,
      `<text x="33" y="26.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="15.5" font-weight="800" style="${TABULAR_STYLE}">${card.hp}</text>`,
      `</g>`,
    ].join("");
  }

  // UNIT, EVENT, TOKEN: enlarged heavy dark-steel hexagon shifted cleanly inside outer & double-rail borders
  return [
    `<g transform="translate(9,10)">`,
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
      `<g transform="translate(174,8)">`,
      `<rect x="0" y="0" width="66" height="22" rx="4" fill="${bg}" stroke="${border}" stroke-width="1.2"/>`,
      renderArenaIconInner(card.arena, 3, 3, 16),
      `<text x="42" y="14.2" text-anchor="middle" fill="#f8fafc" font-family="${FONT_MONO}" font-size="7.5" font-weight="700" letter-spacing="0.5">${label}</text>`,
      `</g>`,
    ].join("");
  }

  const typeLabel = card.cardType;
  return [
    `<g transform="translate(182,8)">`,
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

/**
 * Compact beveled left-rail Attack badge (30x24) for full cards — crimson fill, bold tabular numeral, no "ATK" label.
 */
function renderRailAttackBadge(atk: number, x: number, y: number): string {
  return [
    `<g transform="translate(${x},${y})">`,
    `<polygon points="0,3 4,0 25,0 30,12 25,24 4,24 0,21" fill="#dc2626" stroke="#fecaca" stroke-width="1.4"/>`,
    `<polygon points="1.8,4.2 5,1.8 23.8,1.8 28,12 23.8,22.2 5,22.2 1.8,19.8" fill="none" stroke="#7f1d1d" stroke-width="0.9"/>`,
    `<line x1="5" y1="2.4" x2="23" y2="2.4" stroke="#ffffff" stroke-width="1" opacity="0.45"/>`,
    `<text x="14.5" y="17.4" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="15.5" font-weight="800" style="${TABULAR_STYLE}">${atk}</text>`,
    `</g>`,
  ].join("");
}

/**
 * Compact beveled left-rail HP badge (30x24) for full cards — emerald (or amber/red when damaged), bold tabular numeral, no "HP" label.
 */
function renderRailHpBadge(
  displayHp: number,
  damage: number,
  maxHp: number,
  x: number,
  y: number,
): string {
  const isDamaged = damage > 0;
  const isCritical = isDamaged && (displayHp <= 1 || displayHp <= Math.floor(maxHp / 2));
  const fill = isCritical ? "#b91c1c" : isDamaged ? "#d97706" : "#15803d";
  const stroke = isCritical ? "#fecaca" : isDamaged ? "#fef08a" : "#bbf7d0";
  const innerStroke = isCritical ? "#450a0a" : isDamaged ? "#78350f" : "#052e16";
  const fontSize = displayHp >= 10 ? 14 : 15.5;

  return [
    `<g transform="translate(${x},${y})">`,
    `<polygon points="5,0 25,0 30,12 25,24 5,24 0,12" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`,
    `<polygon points="6.2,1.8 23.8,1.8 28,12 23.8,22.2 6.2,22.2 2,12" fill="none" stroke="${innerStroke}" stroke-width="0.9"/>`,
    `<line x1="7" y1="2.4" x2="23" y2="2.4" stroke="#ffffff" stroke-width="1" opacity="0.4"/>`,
    `<text x="15" y="17.2" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="${fontSize}" font-weight="800" style="${TABULAR_STYLE}">${displayHp}</text>`,
    `</g>`,
  ].join("");
}

/**
 * Renders the bottom-anchored left-rail stat cluster flush with the 4:3 art viewport bottom (y=189).
 * - UNIT / DIRECTOR / TOKEN: ATK stacked above HP (4px gap)
 * - COLONY: HP badge only at bottom of rail
 * - EVENT: omitted (clean open lower rail)
 */
function renderLeftRailStats(card: CardFull, liveStats?: LiveUnitStats): string {
  if (card.cardType === "EVENT") {
    return "";
  }
  const railX = 10.5;
  if (card.cardType === "COLONY") {
    const maxHp = liveStats ? liveStats.maxHp : card.hp;
    const damage = liveStats ? liveStats.damage : 0;
    const remHp = Math.max(0, maxHp - damage);
    return renderRailHpBadge(remHp, damage, maxHp, railX, 165);
  }
  const atk = liveStats ? liveStats.atk : card.atk;
  const maxHp = liveStats ? liveStats.maxHp : card.hp;
  const damage = liveStats ? liveStats.damage : 0;
  const remHp = Math.max(0, maxHp - damage);
  return [
    renderRailAttackBadge(atk, railX, 137),
    renderRailHpBadge(remHp, damage, maxHp, railX, 165),
  ].join("");
}

/**
 * Slim single-line footer (~14px tall) below the full-height rules box: Card ID left, Type/Rarity right.
 */
function renderSlimFooter(
  card: CardFull,
  accent: string,
  mutedText: string,
  leftOverride?: string,
  rightOverride?: string,
  viewWidth = CARD_VIEW_WIDTH,
  y = 342.5,
): string {
  const tier = card.draftTier ? ` · ${card.draftTier}` : "";
  const leftLabel = leftOverride ?? card.id;
  const rightLabel = rightOverride ?? `${card.cardType}${tier}`;
  return [
    `<text x="14" y="${y}" text-anchor="start" fill="${mutedText}" font-family="${FONT_MONO}" font-size="7.4" font-weight="700" letter-spacing="0.7">${escapeXml(leftLabel)}</text>`,
    `<text x="${viewWidth - 14}" y="${y}" text-anchor="end" fill="${accent}" font-family="${FONT_MONO}" font-size="7.2" font-weight="700" letter-spacing="0.6" opacity="0.9">${escapeXml(rightLabel)}</text>`,
  ].join("");
}

/**
 * Strips placeholder vanilla stub text (e.g. "(Vanilla v0.1)") from Colony rulesText
 * so vanilla Colonies display pure full-bleed lore without dev markers.
 */
function cleanColonyRulesText(rulesText: string): string {
  const trimmed = rulesText.trim();
  if (!trimmed || /^\(vanilla\b[^)]*\)$/i.test(trimmed) || trimmed === "—" || trimmed === "-") {
    return "";
  }
  return trimmed;
}

/**
 * Renders a horizontal full-bleed Colony card (352x252, or 376x276 with 3mm bleed).
 * Full-bleed panoramic art fills the card behind a translucent bottom telemetry dossier
 * that dynamically trades flavor space for rules text on future Utility Colonies.
 */
function renderColonyCardSvg(
  card: Extract<CardFull, { cardType: "COLONY" }>,
  options?: RenderCardSvgOptions,
): string {
  const showBleed = options?.showBleed ?? false;
  const offset = resolveBleedUnits(showBleed, options?.bleedMm);
  const vbWidth = CARD_LANDSCAPE_VIEW_WIDTH + offset * 2;
  const vbHeight = CARD_LANDSCAPE_VIEW_HEIGHT + offset * 2;
  const width = options?.width ?? vbWidth;
  const height = options?.height ?? vbHeight;

  const palette = getPolityPalette(card.polity);
  const safeId = sanitizeId(card.id);
  const uidPrefix = `kl-${safeId}-col`;
  const clipCardId = `${uidPrefix}-card`;
  const topScrimId = `${uidPrefix}-tscrim`;
  const botScrimId = `${uidPrefix}-bscrim`;

  const vis = buildFrameVisuals(card, uidPrefix);
  const { frame } = vis;

  const maxHp = options?.liveStats ? options.liveStats.maxHp : card.hp;
  const damage = options?.liveStats ? options.liveStats.damage : 0;
  const remHp = Math.max(0, maxHp - damage);
  const isDamaged = damage > 0;
  const isCritical = isDamaged && (remHp <= 5 || remHp <= Math.floor(maxHp / 3));
  const hpFill = isCritical ? "#b91c1c" : isDamaged ? "#d97706" : "#14532d";
  const hpStroke = isCritical ? "#fecaca" : isDamaged ? "#fef08a" : "#4ade80";
  const hpLabelColor = isCritical ? "#fee2e2" : isDamaged ? "#fef9c3" : "#bbf7d0";

  const rulesClean = cleanColonyRulesText(card.rulesText);
  const TEXT_MAX_W = 262;

  // Dynamic rules & flavor layout inside bottom frosted dossier (anchored to y=236, footer at y=245)
  const rulesLines = rulesClean ? wrapTextByWidth(rulesClean, TEXT_MAX_W, 9.4, 3) : [];
  const rulesBlockH = rulesLines.length > 0 ? rulesLines.length * 11.4 + 6 : 0;

  // Remaining flavor budget scales down automatically if a future Utility Colony carries rules text
  const maxFlavorLines = rulesLines.length === 0 ? 5 : rulesLines.length === 1 ? 3 : 2;
  let flavorFontSize = 8.2;
  let flavorStep = 9.9;
  let flavorLines: string[] = [];

  if (card.flavorText) {
    const candidates: Array<{ fontSize: number; step: number }> = [
      { fontSize: 8.2, step: 9.9 },
      { fontSize: 7.7, step: 9.3 },
      { fontSize: 7.2, step: 8.7 },
    ];
    for (const cand of candidates) {
      const wrapped = wrapTextByWidth(card.flavorText, TEXT_MAX_W, cand.fontSize);
      if (wrapped.length <= maxFlavorLines) {
        flavorFontSize = cand.fontSize;
        flavorStep = cand.step;
        flavorLines = wrapped;
        break;
      }
    }
    if (flavorLines.length === 0) {
      flavorFontSize = 7.2;
      flavorStep = 8.7;
      flavorLines = wrapTextByWidth(card.flavorText, TEXT_MAX_W, flavorFontSize, maxFlavorLines);
    }
  }

  const flavorBlockH = flavorLines.length > 0 ? flavorLines.length * flavorStep + 6 : 0;
  const dividerH = rulesLines.length > 0 && flavorLines.length > 0 ? 5 : 0;
  const titleBarH = 23;
  const panelBottomY = 235.5;
  const panelPadBottom = 5;
  const panelH = Math.min(
    126,
    Math.max(54, titleBarH + rulesBlockH + dividerH + flavorBlockH + panelPadBottom),
  );
  const panelY = panelBottomY - panelH;

  // Render rules + flavor text lines inside the bottom dossier
  let cursorY = panelY + titleBarH + 10.5;
  const dossierContent: string[] = [];

  if (rulesLines.length > 0) {
    for (const line of rulesLines) {
      dossierContent.push(
        `<text x="20" y="${cursorY.toFixed(1)}" fill="#ffffff" font-family="${FONT_SANS}" font-size="9.4" font-weight="600">${escapeXml(line)}</text>`,
      );
      cursorY += 11.4;
    }
    if (flavorLines.length > 0) {
      const sepY = cursorY - 6.5;
      dossierContent.push(
        `<line x1="20" y1="${sepY.toFixed(1)}" x2="332" y2="${sepY.toFixed(1)}" stroke="${vis.primary}" stroke-width="0.7" opacity="0.55"/>`,
      );
      cursorY += 3.5;
    }
  }

  if (flavorLines.length > 0) {
    const startFy = rulesLines.length > 0 ? cursorY : panelY + titleBarH + 10;
    flavorLines.forEach((line, idx) => {
      const fy = startFy + idx * flavorStep;
      dossierContent.push(
        `<text x="20" y="${fy.toFixed(1)}" fill="${vis.mutedTextColor}" font-family="${FONT_SANS}" font-size="${flavorFontSize.toFixed(1)}" font-style="italic" opacity="0.95">${escapeXml(line)}</text>`,
      );
    });
  }

  const artHref = resolveArtHref(card.artAsset, options?.artBaseUrl ?? "./");
  // Full-bleed art rect covers bleed area when showBleed=true, or full 352x252 card interior
  const bleedX = -offset;
  const bleedY = -offset;
  const artCoverW = vbWidth;
  const artCoverH = vbHeight;
  // Scale 256x192 procedural fallback art cleanly to cover the full-bleed landscape viewport
  const fallbackScale = Math.max(artCoverW / 256, artCoverH / 192);
  const fallbackX = bleedX + (artCoverW - 256 * fallbackScale) / 2;
  const fallbackY = bleedY + (artCoverH - 192 * fallbackScale) / 2;

  const colonyAspect = card.aspects[0];
  const polityUpper = palette.label.toUpperCase();
  const topLeftTagW = Math.max(
    118,
    Math.round(estimateSansWidthPx(`${polityUpper} · COLONY`, 7.2, true) * 1.15 + 38),
  );

  const nameFontSize = card.name.length > 28 ? 11.4 : 13.0;
  const damagePip = isDamaged
    ? [
        `<g transform="translate(-26,8)">`,
        `<rect x="0" y="0" width="24" height="16" rx="4" fill="#111827" stroke="#f59e0b" stroke-width="1.2"/>`,
        `<text x="12" y="11.5" text-anchor="middle" fill="#fde047" font-family="${FONT_MONO}" font-size="9.5" font-weight="800" style="${TABULAR_STYLE}">-${damage}</text>`,
        `</g>`,
      ].join("")
    : "";

  const bleedBackground = offset > 0
    ? `<rect x="0" y="0" width="${vbWidth}" height="${vbHeight}" fill="${vis.chassisBg}"/>`
    : "";

  const artGroup = [
    `<g transform="translate(${fallbackX.toFixed(2)},${fallbackY.toFixed(2)}) scale(${fallbackScale.toFixed(5)})">`,
    renderCardArtInner(card),
    `</g>`,
    artHref
      ? `<image href="${escapeXml(artHref)}" x="${bleedX}" y="${bleedY}" width="${artCoverW}" height="${artCoverH}" preserveAspectRatio="xMidYMid slice"/>`
      : "",
  ].join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${vbWidth} ${vbHeight}" data-doctrine="${frame.doctrine}" data-frame-variant="${frame.variant}" data-orientation="landscape" role="img" aria-label="${escapeXml(card.name)} (${escapeXml(card.id)})">`,
    `<defs>`,
    `<clipPath id="${clipCardId}"><rect x="${bleedX}" y="${bleedY}" width="${artCoverW}" height="${artCoverH}" rx="${offset > 0 ? 0 : 10}"/></clipPath>`,
    `<linearGradient id="${topScrimId}" x1="0%" y1="0%" x2="0%" y2="100%">`,
    `<stop offset="0%" stop-color="#05080f" stop-opacity="0.72"/>`,
    `<stop offset="100%" stop-color="#05080f" stop-opacity="0"/>`,
    `</linearGradient>`,
    `<linearGradient id="${botScrimId}" x1="0%" y1="0%" x2="0%" y2="100%">`,
    `<stop offset="0%" stop-color="#05080f" stop-opacity="0"/>`,
    `<stop offset="35%" stop-color="#060a12" stop-opacity="0.68"/>`,
    `<stop offset="100%" stop-color="#060a12" stop-opacity="0.94"/>`,
    `</linearGradient>`,
    vis.defsExtra,
    `</defs>`,
    bleedBackground,
    `<g transform="translate(${offset},${offset})">`,
    // Full-bleed panoramic artwork + atmospheric readability scrims
    `<g clip-path="url(#${clipCardId})">`,
    `<rect x="${bleedX}" y="${bleedY}" width="${artCoverW}" height="${artCoverH}" fill="${vis.chassisBg}"/>`,
    artGroup,
    `<rect x="${bleedX}" y="${bleedY}" width="${artCoverW}" height="56" fill="url(#${topScrimId})"/>`,
    `<rect x="${bleedX}" y="${(panelY - 30).toFixed(1)}" width="${artCoverW}" height="${(CARD_LANDSCAPE_VIEW_HEIGHT + offset - (panelY - 30)).toFixed(1)}" fill="url(#${botScrimId})"/>`,
    `</g>`,
    // Outer frame border
    `<rect x="4" y="4" width="344" height="244" rx="7.5" fill="none" stroke="${vis.outerStroke}" stroke-width="${vis.outerStrokeWidth}"/>`,
    // Top-left Doctrine + Polity Colony pill
    `<g transform="translate(11,10)">`,
    `<rect x="0" y="0" width="${topLeftTagW}" height="24" rx="5" fill="#0b111c" fill-opacity="0.86" stroke="${vis.primary}" stroke-width="1.2"/>`,
    colonyAspect ? renderAspectIconInner(colonyAspect, 3, 2, 20) : "",
    `<text x="28" y="14.8" fill="${vis.textColor}" font-family="${FONT_MONO}" font-size="7.2" font-weight="800" letter-spacing="0.6">${escapeXml(polityUpper)} · COLONY</text>`,
    `</g>`,
    // Top-right single oversized Colony HP badge
    `<g transform="translate(282,9)">`,
    damagePip,
    `<polygon points="5,0 53,0 59,6 59,27 53,33 5,33 0,28 0,5" fill="${hpFill}" stroke="${hpStroke}" stroke-width="1.8"/>`,
    `<line x1="6" y1="2.2" x2="52" y2="2.2" stroke="#ffffff" stroke-width="0.9" opacity="0.45"/>`,
    `<text x="29.5" y="10.2" text-anchor="middle" fill="${hpLabelColor}" font-family="${FONT_MONO}" font-size="6.5" font-weight="800" letter-spacing="0.8">HP</text>`,
    `<text x="29.5" y="27.5" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="18" font-weight="800" style="${TABULAR_STYLE}">${remHp}</text>`,
    `</g>`,
    // Translucent bottom full-bleed dossier panel
    `<rect x="11" y="${panelY.toFixed(1)}" width="330" height="${panelH.toFixed(1)}" rx="6" fill="#080d16" fill-opacity="0.84" stroke="${vis.primary}" stroke-width="1.1"/>`,
    `<rect x="11" y="${panelY.toFixed(1)}" width="330" height="${titleBarH}" rx="6" fill="${vis.headerFill}" fill-opacity="0.72"/>`,
    `<rect x="11" y="${(panelY + 3).toFixed(1)}" width="3.5" height="${titleBarH - 6}" rx="1.5" fill="${vis.primary}"/>`,
    `<text x="20" y="${(panelY + 15.8).toFixed(1)}" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="${nameFontSize}" font-weight="800" letter-spacing="0.15">${escapeXml(card.name)}</text>`,
    `<line x1="12" y1="${(panelY + titleBarH).toFixed(1)}" x2="340" y2="${(panelY + titleBarH).toFixed(1)}" stroke="${vis.primary}" stroke-width="0.7" opacity="0.5"/>`,
    dossierContent.join(""),
    // Slim landscape footer
    renderSlimFooter(
      card,
      vis.accent,
      vis.mutedTextColor,
      card.id,
      `COLONY${card.draftTier ? ` · ${card.draftTier}` : ""}`,
      CARD_LANDSCAPE_VIEW_WIDTH,
      245,
    ),
    `</g>`,
    `</svg>`,
  ].join("");
}

/**
 * Renders the horizontal Command Zone front face of a double-sided Director (352x252, bleed 376x276).
 * Displays Deploy/Redeploy threshold, Aspects, Target Arena, exact 4:3 Command art window,
 * Command Action box, and Command-side flavor text — with a flip indicator for deploying the vertical Unit back.
 */
function renderDirectorCommandSvg(
  card: Extract<CardFull, { cardType: "DIRECTOR" }>,
  options?: RenderCardSvgOptions,
): string {
  const showBleed = options?.showBleed ?? false;
  const offset = resolveBleedUnits(showBleed, options?.bleedMm);
  const vbWidth = CARD_LANDSCAPE_VIEW_WIDTH + offset * 2;
  const vbHeight = CARD_LANDSCAPE_VIEW_HEIGHT + offset * 2;
  const width = options?.width ?? vbWidth;
  const height = options?.height ?? vbHeight;

  const palette = getPolityPalette(card.polity);
  const safeId = sanitizeId(card.id);
  const uidPrefix = `kl-${safeId}-cmd`;
  const clipArtId = `${uidPrefix}-art`;
  const clipRulesId = `${uidPrefix}-rules`;

  const vis = buildFrameVisuals(card, uidPrefix);
  const { frame } = vis;

  // Name wrapping in top-left Command Info block (x=19..151, safe text width ~126)
  const nameFontSize = card.name.length > 26 ? 10.2 : 11.2;
  const nameLines = wrapTextByWidth(card.name, 106, nameFontSize, 2);
  const nameSvg = nameLines
    .map(
      (line, idx) =>
        `<text x="19" y="${(63.5 + idx * 12.6).toFixed(1)}" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="${nameFontSize}" font-weight="800" letter-spacing="0.05">${escapeXml(line)}</text>`,
    )
    .join("");
  const subtitleY = nameLines.length > 1 ? 87.5 : 76.5;
  const subtitleText = `${palette.label.toUpperCase()} · DIRECTOR`;

  // Aspects + Target Arena row (y=98)
  const aspectIcons = card.aspects
    .map((aspect, idx) => renderAspectIconInner(aspect, 12 + idx * 24, 98, 20))
    .join("");
  const isOrbital = card.arena === "ORBITAL";
  const arenaBg = isOrbital ? "#0b1e33" : "#26190d";
  const arenaBorder = isOrbital ? "#38bdf8" : "#f59e0b";
  const arenaPill = [
    `<g transform="translate(64,98)">`,
    `<rect x="0" y="0" width="88" height="20" rx="4" fill="${arenaBg}" stroke="${arenaBorder}" stroke-width="1.15"/>`,
    renderArenaIconInner(card.arena, 3, 2, 16),
    `<text x="53" y="13.2" text-anchor="middle" fill="#f8fafc" font-family="${FONT_MONO}" font-size="7.3" font-weight="700" letter-spacing="0.5">${card.arena}</text>`,
    `</g>`,
  ].join("");

  // Exact 4:3 Art Viewport on top-right (x=158, y=11, w=182, h=136.5 -> 182 / 136.5 === 4/3)
  const artX = 158;
  const artY = 11;
  const artW = 182;
  const artH = 136.5;
  const artScaleX = (artW / 256).toFixed(5);
  const artScaleY = (artH / 192).toFixed(5);
  const effectiveArtAsset = card.commandArtAsset ?? card.artAsset;
  const artHref = resolveArtHref(effectiveArtAsset, options?.artBaseUrl ?? "./");
  const artImageOverlay = artHref
    ? `<image href="${escapeXml(artHref)}" x="${artX}" y="${artY}" width="${artW}" height="${artH}" preserveAspectRatio="xMidYMid slice"/>`
    : "";

  const artShapeClip = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(artX, artY, artW, artH, 9)}"/>`
    : `<rect x="${artX}" y="${artY}" width="${artW}" height="${artH}" rx="${vis.isRoundedSym ? 10 : 4}"/>`;
  const artBorderSvg = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(artX, artY, artW, artH, 9)}" fill="none" stroke="${vis.innerBorder}" stroke-width="1.4"/>`
    : vis.hasSymPinstripe
      ? `<rect x="${artX}" y="${artY}" width="${artW}" height="${artH}" rx="10" fill="none" stroke="${vis.primary}" stroke-width="1.4"/><rect x="${artX + 1.5}" y="${artY + 1.5}" width="${artW - 3}" height="${artH - 3}" rx="8.5" fill="none" stroke="#7BF1E6" stroke-width="0.95" opacity="0.9"/>`
      : `<rect x="${artX}" y="${artY}" width="${artW}" height="${artH}" rx="4" fill="none" stroke="${vis.primary}" stroke-width="1.3"/>`;

  // Full-width bottom Command Action & Flavor Box (x=12, y=154, w=328, h=81)
  const boxX = 12;
  const boxY = 154;
  const boxW = 328;
  const boxH = 81;
  const rulesShapeClip = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(boxX, boxY, boxW, boxH, 8)}"/>`
    : `<rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="${vis.isRoundedSym ? 10 : 4}"/>`;
  const rulesBoxFillSvg = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(boxX, boxY, boxW, boxH, 8)}" fill="${vis.panelFill}" stroke="${vis.innerBorder}" stroke-width="1.15"/>`
    : vis.hasSymPinstripe
      ? `<rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="10" fill="${vis.panelFill}" stroke="${vis.primary}" stroke-width="1.05"/><rect x="${boxX + 1.5}" y="${boxY + 1.5}" width="${boxW - 3}" height="${boxH - 3}" rx="8.5" fill="none" stroke="#7BF1E6" stroke-width="0.9" opacity="0.85"/>`
      : `<rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="4" fill="${vis.panelFill}" stroke="${vis.innerBorder}" stroke-width="1.05"/>`;
  const rulesTextureSvg =
    vis.textureKind === "DOM_HATCH"
      ? `<g clip-path="url(#${clipRulesId})"><rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" fill="url(#${uidPrefix}-hatch)"/></g>`
      : vis.textureKind === "SYM_CONTOUR"
        ? `<g clip-path="url(#${clipRulesId})"><rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" fill="url(#${uidPrefix}-contour)"/></g>`
        : "";

  const cmdText = card.commandText?.trim() ?? "";
  const CMD_MAX_W = 260;
  const cmdFontSize = cmdText.length > 96 ? 9.2 : 9.9;
  const cmdStep = cmdText.length > 96 ? 11.0 : 12.0;
  const cmdLines = cmdText
    ? wrapTextByWidth(`COMMAND: ${cmdText}`, CMD_MAX_W, cmdFontSize, 3)
    : [];

  let cursorY = boxY + 17;
  const cmdNodes: string[] = [];
  for (const line of cmdLines) {
    if (line.startsWith("COMMAND:")) {
      const rest = line.slice("COMMAND:".length).trimStart();
      cmdNodes.push(
        `<text x="20" y="${cursorY.toFixed(1)}" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="${cmdFontSize.toFixed(1)}" font-weight="400"><tspan fill="${vis.accent}" font-weight="800">COMMAND:</tspan>${rest ? ` ${escapeXml(rest)}` : ""}</text>`,
      );
    } else {
      cmdNodes.push(
        `<text x="20" y="${cursorY.toFixed(1)}" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="${cmdFontSize.toFixed(1)}" font-weight="400">${escapeXml(line)}</text>`,
      );
    }
    cursorY += cmdStep;
  }

  // Command-side flavor text pinned to bottom of the 81px Command box (y <= 232)
  const cmdFlavor = card.commandFlavorText ?? card.flavorText;
  const rulesBottomY = cmdNodes.length === 0 ? boxY + 12 : cursorY - cmdStep * 0.3;
  let flavorSvg = "";
  if (cmdFlavor) {
    const availH = boxY + boxH - 3.5 - (rulesBottomY + 1.5);
    const candidates: Array<{ fontSize: number; step: number }> = [
      { fontSize: 7.9, step: 9.2 },
      { fontSize: 7.3, step: 8.6 },
      { fontSize: 6.8, step: 8.0 },
    ];
    for (const cand of candidates) {
      const lines = wrapTextByWidth(cmdFlavor, 262, cand.fontSize, 3);
      const blockH = 3.5 + lines.length * cand.step;
      if (lines.length > 0 && blockH <= availH) {
        const dividerY = boxY + boxH - 3.5 - blockH;
        const nodes = lines
          .map((line, idx) => {
            const fy = dividerY + cand.step + idx * cand.step - 0.6;
            return `<text x="20" y="${fy.toFixed(1)}" fill="${vis.mutedTextColor}" font-family="${FONT_SANS}" font-size="${cand.fontSize}" font-style="italic" opacity="0.92">${escapeXml(line)}</text>`;
          })
          .join("");
        flavorSvg = `<line x1="20" y1="${dividerY.toFixed(1)}" x2="332" y2="${dividerY.toFixed(1)}" stroke="${vis.innerBorder}" stroke-width="0.6" opacity="0.48"/>${nodes}`;
        break;
      }
    }
  }

  const domVignetteSvg =
    vis.textureKind === "DOM_HATCH"
      ? `<rect x="4" y="4" width="344" height="244" rx="7" fill="url(#${uidPrefix}-vig)" pointer-events="none"/>`
      : "";

  const bleedBackground = offset > 0
    ? `<rect x="0" y="0" width="${vbWidth}" height="${vbHeight}" fill="${vis.chassisBg}"/>`
    : "";

  const redeployCost = card.deployCost + 2;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${vbWidth} ${vbHeight}" data-doctrine="${frame.doctrine}" data-frame-variant="${frame.variant}" data-orientation="landscape" data-face="COMMAND" role="img" aria-label="${escapeXml(card.name)} (${escapeXml(card.id)} — Command Face)">`,
    `<defs>`,
    `<clipPath id="${clipArtId}">${artShapeClip}</clipPath>`,
    `<clipPath id="${clipRulesId}">${rulesShapeClip}</clipPath>`,
    vis.defsExtra,
    `</defs>`,
    bleedBackground,
    `<g transform="translate(${offset},${offset})">`,
    // Landscape chassis
    `<rect x="0" y="0" width="${CARD_LANDSCAPE_VIEW_WIDTH}" height="${CARD_LANDSCAPE_VIEW_HEIGHT}" rx="${offset > 0 ? 0 : 10}" fill="${vis.chassisBg}"/>`,
    `<rect x="5" y="5" width="342" height="145" rx="6" fill="${vis.headerFill}" opacity="0.88"/>`,
    domVignetteSvg,
    `<rect x="4" y="4" width="344" height="244" rx="7.5" fill="none" stroke="${vis.outerStroke}" stroke-width="${vis.outerStrokeWidth}"/>`,
    // Deploy + Redeploy (+2) badges top-left
    `<g transform="translate(12,11)">`,
    `<polygon points="4,0 62,0 68,6 68,28 62,34 4,34 0,30 0,4" fill="#1e293b" stroke="${vis.accent}" stroke-width="1.9"/>`,
    `<line x1="5" y1="2.2" x2="61" y2="2.2" stroke="#94a3b8" stroke-width="0.8" opacity="0.65"/>`,
    `<text x="34" y="10.8" text-anchor="middle" fill="${vis.accent}" font-family="${FONT_MONO}" font-size="6.8" font-weight="800" letter-spacing="0.7">DEPLOY</text>`,
    `<text x="34" y="28.2" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="18" font-weight="800" style="${TABULAR_STYLE}">${card.deployCost}</text>`,
    `</g>`,
    `<g transform="translate(84,11)">`,
    `<rect x="0" y="0" width="68" height="34" rx="4" fill="#0f172a" fill-opacity="0.92" stroke="${vis.innerBorder}" stroke-width="1.1"/>`,
    `<text x="34" y="11" text-anchor="middle" fill="${vis.mutedTextColor}" font-family="${FONT_MONO}" font-size="6.1" font-weight="700" letter-spacing="0.5">REDEPLOY</text>`,
    `<text x="34" y="27" text-anchor="middle" fill="${vis.textColor}" font-family="${FONT_MONO}" font-size="14" font-weight="800" style="${TABULAR_STYLE}">${redeployCost}</text>`,
    `</g>`,
    // Director title & polity banner (left column)
    `<rect x="12" y="51" width="3.5" height="${nameLines.length > 1 ? 40 : 30}" rx="1.5" fill="${vis.titleBarFill ?? vis.primary}"/>`,
    nameSvg,
    `<text x="19" y="${subtitleY.toFixed(1)}" fill="${vis.mutedTextColor}" font-family="${FONT_MONO}" font-size="6.6" font-weight="600" letter-spacing="0.45">${escapeXml(subtitleText)}</text>`,
    // Aspects + Target Arena row
    aspectIcons,
    arenaPill,
    // Flip cue pill
    `<g transform="translate(12,126)">`,
    `<rect x="0" y="0" width="140" height="20" rx="4" fill="#0b111c" fill-opacity="0.88" stroke="${vis.primary}" stroke-width="0.95"/>`,
    `<text x="70" y="12.8" text-anchor="middle" fill="${vis.accent}" font-family="${FONT_MONO}" font-size="6.8" font-weight="800" letter-spacing="0.6">↻ FLIP TO DEPLOY UNIT</text>`,
    `</g>`,
    // Exact 4:3 Command Art viewport (top-right)
    `<g clip-path="url(#${clipArtId})">`,
    `<g transform="translate(${artX},${artY}) scale(${artScaleX},${artScaleY})">`,
    renderCardArtInner(card),
    `</g>`,
    artImageOverlay,
    `</g>`,
    artBorderSvg,
    // Bottom Full-Width Command Action & Flavor Box
    rulesBoxFillSvg,
    rulesTextureSvg,
    cmdNodes.join(""),
    flavorSvg,
    // Slim landscape footer
    renderSlimFooter(
      card,
      vis.accent,
      vis.mutedTextColor,
      `${card.id} · COMMAND`,
      `DIRECTOR${card.draftTier ? ` · ${card.draftTier}` : ""} · ↻ FLIP`,
      CARD_LANDSCAPE_VIEW_WIDTH,
      245,
    ),
    `</g>`,
    `</svg>`,
  ].join("");
}

/**
 * Renders a self-contained SVG card using the immutable 3-channel aspect-combo frame system:
 * - COLONY: Horizontal Full-Bleed (352x252, bleed 376x276)
 * - DIRECTOR (default / face="COMMAND"): Horizontal Command Front (352x252, bleed 376x276)
 * - DIRECTOR (face="DEPLOYED"): Vertical Deployed Unit Back (252x352, bleed 276x376)
 * - UNIT / EVENT / TOKEN: Vertical Standard Card (252x352, bleed 276x376)
 */
export function renderCardSvg(card: CardFull, options?: RenderCardSvgOptions): string {
  if (card.cardType === "COLONY") {
    return renderColonyCardSvg(card, options);
  }
  if (card.cardType === "DIRECTOR" && options?.face !== "DEPLOYED") {
    return renderDirectorCommandSvg(card, options);
  }

  const showBleed = options?.showBleed ?? false;
  const offset = resolveBleedUnits(showBleed, options?.bleedMm);
  const vbWidth = CARD_VIEW_WIDTH + offset * 2;
  const vbHeight = CARD_VIEW_HEIGHT + offset * 2;
  const width = options?.width ?? vbWidth;
  const height = options?.height ?? vbHeight;

  const isDirectorBack = card.cardType === "DIRECTOR";
  const palette = getPolityPalette(card.polity);
  const safeId = sanitizeId(card.id);
  const uidPrefix = isDirectorBack ? `kl-${safeId}-dep` : `kl-${safeId}`;
  const clipArtId = `${uidPrefix}-art`;
  const clipRulesId = `${uidPrefix}-rules`;

  const vis = buildFrameVisuals(card, uidPrefix);
  const { frame } = vis;

  // Left-rail Top Cluster: Doctrine & Stance pips stacked tightly (3px gap) under Cost/Director badge
  const aspectIcons = card.aspects
    .map((aspect, idx) => renderAspectIconInner(aspect, 15.5, 49 + idx * 23, 20))
    .join("");

  // Left-rail Bottom Cluster: ATK stacked above HP flush with art bottom (y=189); omitted on Event
  const leftRailStatsSvg = renderLeftRailStats(card, options?.liveStats);

  // Card title auto-sizing for long names
  const nameFontSize =
    card.name.length > 31 ? 9.8 : card.name.length > 26 ? 10.6 : card.name.length > 20 ? 11.8 : 12.8;
  const tierSuffix = card.draftTier ? ` · ${card.draftTier}` : "";
  const typeDisplay = isDirectorBack ? "DIRECTOR UNIT" : card.cardType;
  const subtitle = `${palette.label.toUpperCase()} · ${typeDisplay}${tierSuffix}`;

  // Full-height Rules & Flavor text box (x: 12..240, y: 223..331, height: 108)
  const primitives: readonly Primitive[] =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.primitives
      : [];
  const { svg: keywordSvg, nextY: textStartY } = renderKeywordPills(primitives, 19, 227, 215);

  // Strip redundant static keywords from body text (already displayed as header pills)
  const cleanRulesText =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR"
      ? stripStaticKeywordsFromRulesText(card.rulesText)
      : card.rulesText.trim();

  // Comfortable typography taking advantage of the full rules box width with safe right margin across fonts
  const RULES_MAX_WIDTH_PX = 180;
  const FLAVOR_MAX_WIDTH_PX = 176;
  const bodyLen = cleanRulesText.length;
  let rulesFontSize = 10.6;
  let lineStep = 12.6;
  if (bodyLen > 110) {
    rulesFontSize = 9.9;
    lineStep = 11.7;
  } else if (bodyLen > 75 || (primitives.length > 0 && bodyLen > 52)) {
    rulesFontSize = 10.2;
    lineStep = 12.1;
  }

  const LABEL_PREFIX_RE = /^(COMMAND:|DEPLOYED:|On Play:|On Attack:|On Defeat:)\s*(.*)$/;
  const renderStyledLine = (line: string, y: number): string => {
    const m = LABEL_PREFIX_RE.exec(line);
    if (m) {
      const prefix = m[1] ?? "";
      const rest = m[2] ?? "";
      return `<text x="19" y="${y.toFixed(1)}" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="${rulesFontSize.toFixed(1)}" font-weight="400"><tspan fill="${vis.accent}" font-weight="700">${escapeXml(prefix)}</tspan>${rest ? ` ${escapeXml(rest)}` : ""}</text>`;
    }
    return `<text x="19" y="${y.toFixed(1)}" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="${rulesFontSize.toFixed(1)}" font-weight="400">${escapeXml(line)}</text>`;
  };

  let cursorY = textStartY + rulesFontSize * 0.9;
  const rulesParts: string[] = [];

  if (cleanRulesText) {
    const bodyLines = wrapTextByWidth(cleanRulesText, RULES_MAX_WIDTH_PX, rulesFontSize, 6);
    for (const line of bodyLines) {
      rulesParts.push(renderStyledLine(line, cursorY));
      cursorY += lineStep;
    }
  }

  const rulesTextSvg = rulesParts.join("");

  // Flavor text pinned cleanly near the bottom of the 108px rules box (y <= 328.5)
  // Dynamically fits multi-line flavor text into remaining space below rulesBottomY
  let flavorSvg = "";
  const rulesBottomY = rulesParts.length === 0 ? textStartY + 2 : cursorY - lineStep * 0.35;
  if (card.flavorText) {
    const availH = 328.5 - (rulesBottomY + 1.5);
    const candidates: Array<{ fontSize: number; step: number }> = [
      { fontSize: 7.6, step: 8.7 },
      { fontSize: 7.1, step: 8.1 },
      { fontSize: 6.7, step: 7.6 },
    ];
    for (const cand of candidates) {
      const lines = wrapTextByWidth(card.flavorText, FLAVOR_MAX_WIDTH_PX, cand.fontSize);
      const blockHeight = 3.5 + lines.length * cand.step;
      if (lines.length > 0 && blockHeight <= availH) {
        const dividerY = 328.5 - blockHeight;
        const flavorNodes = lines
          .map((line, idx) => {
            const fy = dividerY + cand.step + idx * cand.step - 0.6;
            return `<text x="19" y="${fy.toFixed(1)}" fill="${vis.mutedTextColor}" font-family="${FONT_SANS}" font-size="${cand.fontSize}" font-style="italic" opacity="0.9">${escapeXml(line)}</text>`;
          })
          .join("");
        flavorSvg = `<line x1="19" y1="${dividerY.toFixed(1)}" x2="233" y2="${dividerY.toFixed(1)}" stroke="${vis.innerBorder}" stroke-width="0.6" opacity="0.45"/>${flavorNodes}`;
        break;
      }
    }
  }

  // Geometry for exact 4:3 Art viewport (44, 42, 196, 147) & Full-Height Rules box (12, 223, 228, 108)
  const artShapeClip = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(44, 42, 196, 147, 9)}"/>`
    : `<rect x="44" y="42" width="196" height="147" rx="${vis.isRoundedSym ? 10 : 4}"/>`;

  const artBorderSvg = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(44, 42, 196, 147, 9)}" fill="none" stroke="${vis.innerBorder}" stroke-width="1.4"/>`
    : vis.hasSymPinstripe
      ? `<rect x="44" y="42" width="196" height="147" rx="10" fill="none" stroke="${vis.primary}" stroke-width="1.4"/><rect x="45.5" y="43.5" width="193" height="144" rx="8.5" fill="none" stroke="#7BF1E6" stroke-width="0.95" opacity="0.9"/>`
      : `<rect x="44" y="42" width="196" height="147" rx="4" fill="none" stroke="${vis.primary}" stroke-width="1.3"/>`;

  const rulesShapeClip = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(12, 223, 228, 108, 8)}"/>`
    : `<rect x="12" y="223" width="228" height="108" rx="${vis.isRoundedSym ? 10 : 4}"/>`;

  const rulesBoxFillSvg = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(12, 223, 228, 108, 8)}" fill="${vis.panelFill}" stroke="${vis.innerBorder}" stroke-width="1.1"/>`
    : vis.hasSymPinstripe
      ? `<rect x="12" y="223" width="228" height="108" rx="10" fill="${vis.panelFill}" stroke="${vis.primary}" stroke-width="1.0"/><rect x="13.5" y="224.5" width="225" height="105" rx="8.5" fill="none" stroke="#7BF1E6" stroke-width="0.9" opacity="0.85"/>`
      : `<rect x="12" y="223" width="228" height="108" rx="4" fill="${vis.panelFill}" stroke="${vis.innerBorder}" stroke-width="1.0"/>`;

  // Micro-texture & watermark behind rules text
  const rulesTextureSvg =
    vis.textureKind === "DOM_HATCH"
      ? `<g clip-path="url(#${clipRulesId})"><rect x="12" y="223" width="228" height="108" fill="url(#${uidPrefix}-hatch)"/></g>`
      : vis.textureKind === "SYM_CONTOUR"
        ? `<g clip-path="url(#${clipRulesId})"><rect x="12" y="223" width="228" height="108" fill="url(#${uidPrefix}-contour)"/></g>`
        : "";

  const watermarkSvg = vis.hasWatermark
    ? `<g clip-path="url(#${clipRulesId})">${renderPolityWatermark(frame.doctrine, 126, 277, vis.accent)}</g>`
    : "";

  // Outer border rail(s) — Deployed Director back gets a crisp inner prestige rail so it stands out from regular Units
  const outerBorderSvg =
    vis.hasDoubleRail || isDirectorBack
      ? [
          `<rect x="3.5" y="3.5" width="245" height="345" rx="8" fill="none" stroke="${vis.outerStroke}" stroke-width="${isDirectorBack ? 2.6 : vis.outerStrokeWidth}"/>`,
          `<rect x="6.8" y="6.8" width="238.4" height="338.4" rx="5.5" fill="none" stroke="${isDirectorBack ? "#fbbf24" : vis.doubleRailInnerColor}" stroke-width="${isDirectorBack ? 0.9 : 1.15}" opacity="${isDirectorBack ? 0.65 : 0.92}"/>`,
        ].join("")
      : `<rect x="4" y="4" width="244" height="344" rx="7.5" fill="none" stroke="${vis.outerStroke}" stroke-width="${vis.outerStrokeWidth}"/>`;

  // Dominion obsidian inner vignette
  const domVignetteSvg =
    vis.textureKind === "DOM_HATCH"
      ? `<rect x="4" y="4" width="244" height="344" rx="7" fill="url(#${uidPrefix}-vig)" pointer-events="none"/>`
      : "";

  // Neutral riveted corner dots
  const neutralRivetsSvg = vis.hasNeutralRivets
    ? [
        `<circle cx="10" cy="39" r="1.6" fill="#DCE2E8" opacity="0.85"/>`,
        `<circle cx="242" cy="39" r="1.6" fill="#DCE2E8" opacity="0.85"/>`,
        `<circle cx="10" cy="333" r="1.6" fill="#DCE2E8" opacity="0.85"/>`,
        `<circle cx="242" cy="333" r="1.6" fill="#DCE2E8" opacity="0.85"/>`,
      ].join("")
    : "";

  // Title bar accent bars
  const titleAccentSvg = vis.hasTwinTitleBar
    ? `<rect x="12" y="194" width="3" height="25" rx="1" fill="${vis.primary}"/><rect x="16.5" y="194" width="2.4" height="25" rx="1" fill="${vis.accent}"/>`
    : vis.hasMultiTitleGradient
      ? `<rect x="12" y="194" width="228" height="2.8" rx="1.4" fill="url(#${uidPrefix}-tgrad)"/>`
      : `<rect x="12" y="194" width="3.5" height="25" rx="1.5" fill="${vis.titleBarFill ?? vis.primary}"/>`;
  const titleTextX = vis.hasTwinTitleBar ? 23.5 : 21;

  // Header tint band behind top bar (y=5..38)
  const headerBandSvg = `<rect x="5" y="5" width="242" height="33" rx="6" fill="${vis.headerFill}" opacity="0.92"/>`;

  // Exact 4:3 Art window shifted right: x=44, y=42, w=196, h=147
  const artScaleX = (196 / 256).toFixed(5);
  const artScaleY = (147 / 192).toFixed(5);
  const artHref = resolveArtHref(card.artAsset, options?.artBaseUrl ?? "./");
  const artImageOverlay = artHref
    ? `<image href="${escapeXml(artHref)}" x="44" y="42" width="196" height="147" preserveAspectRatio="xMidYMid slice"/>`
    : "";

  const bleedBackground = offset > 0
    ? `<rect x="0" y="0" width="${vbWidth}" height="${vbHeight}" fill="${vis.chassisBg}"/>`
    : "";

  const faceAttr = isDirectorBack ? ` data-face="DEPLOYED"` : "";
  const ariaLabel = isDirectorBack
    ? `${card.name} (${card.id} — Deployed Unit)`
    : `${card.name} (${card.id})`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${vbWidth} ${vbHeight}" data-doctrine="${frame.doctrine}" data-frame-variant="${frame.variant}" data-orientation="portrait"${faceAttr} role="img" aria-label="${escapeXml(ariaLabel)}">`,
    `<defs>`,
    `<clipPath id="${clipArtId}">${artShapeClip}</clipPath>`,
    `<clipPath id="${clipRulesId}">${rulesShapeClip}</clipPath>`,
    vis.defsExtra,
    `</defs>`,
    bleedBackground,
    `<g transform="translate(${offset},${offset})">`,
    // Card chassis background
    `<rect x="0" y="0" width="${CARD_VIEW_WIDTH}" height="${CARD_VIEW_HEIGHT}" rx="${offset > 0 ? 0 : 10}" fill="${vis.chassisBg}"/>`,
    headerBandSvg,
    domVignetteSvg,
    outerBorderSvg,
    neutralRivetsSvg,
    // Top bar & left vertical rail (Cost/Director -> Aspects ... ATK/HP)
    renderTopCostBadge(card, vis.accent),
    aspectIcons,
    leftRailStatsSvg,
    renderTopRightBadge(card, vis.primary, vis.accent),
    // Exact 4:3 Art box shifted right (procedural SVG fallback + optional generated WebP overlay)
    `<g clip-path="url(#${clipArtId})">`,
    `<g transform="translate(44,42) scale(${artScaleX},${artScaleY})">`,
    renderCardArtInner(card),
    `</g>`,
    artImageOverlay,
    `</g>`,
    artBorderSvg,
    // Title & Polity banner
    `<rect x="12" y="194" width="228" height="25" rx="${vis.isRoundedSym ? 6 : 3}" fill="${vis.headerFill}" stroke="${vis.innerBorder}" stroke-width="0.9"/>`,
    titleAccentSvg,
    `<text x="${titleTextX}" y="206.2" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="${nameFontSize}" font-weight="800" letter-spacing="0.1">${escapeXml(card.name)}</text>`,
    `<text x="${titleTextX}" y="215.5" fill="${vis.mutedTextColor}" font-family="${FONT_MONO}" font-size="6.9" font-weight="600" letter-spacing="0.5">${escapeXml(subtitle)}</text>`,
    // Full-height Rules & Flavor text box
    rulesBoxFillSvg,
    rulesTextureSvg,
    watermarkSvg,
    keywordSvg,
    rulesTextSvg,
    flavorSvg,
    // Slim single-line footer (Card ID + Type/Rarity)
    renderSlimFooter(
      card,
      vis.accent,
      vis.mutedTextColor,
      isDirectorBack ? `${card.id} · DEPLOYED` : card.id,
      isDirectorBack ? `DIRECTOR UNIT${tierSuffix}` : `${card.cardType}${tierSuffix}`,
    ),
    `</g>`,
    `</svg>`,
  ].join("");
}

/**
 * Renders a compact battlefield Board Tile (164x148) for deployed units on /play:
 * Applies the same 3-channel aspect-combo frame system (border gradient/double-rail, obsidian vs frosted chassis,
 * 45° chamfer vs rounded inner geometry) plus oversized Cost/ATK/Remaining-HP badges and Shield/Armor overlays.
 */
export function renderBoardTileSvg(
  card: CardFull,
  liveStats: LiveUnitStats,
  options?: { width?: number; height?: number; artBaseUrl?: string },
): string {
  const width = options?.width ?? BOARD_TILE_WIDTH;
  const height = options?.height ?? BOARD_TILE_HEIGHT;
  const safeId = sanitizeId(`${card.id}_tile_${liveStats.atk}_${liveStats.damage}`);
  const uidPrefix = `klt-${safeId}`;
  const clipId = `${uidPrefix}-art`;

  const vis = buildFrameVisuals(card, uidPrefix);
  const { frame } = vis;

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
    kwParts.push(`<g transform="translate(${kwX},121)">${svg}</g>`);
    kwX += pillW + 3;
  }

  const artHref = resolveArtHref(card.artAsset, options?.artBaseUrl ?? "./");
  // Exact 4:3 art window: x=8, y=7, w=148, h=111 (148/111 === 4/3)
  const artScaleX = (148 / 256).toFixed(5);
  const artScaleY = (111 / 192).toFixed(5);

  // Corner geometry on Board Tile art box (8, 7, 148, 111)
  const tileArtClip = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(8, 7, 148, 111, 7)}"/>`
    : `<rect x="8" y="7" width="148" height="111" rx="${vis.isRoundedSym ? 9 : 4}"/>`;

  const tileArtBorder = vis.isChamfered
    ? `<polygon points="${chamferRectPoints(8, 7, 148, 111, 7)}" fill="none" stroke="${vis.innerBorder}" stroke-width="1.2"/>`
    : vis.hasSymPinstripe
      ? `<rect x="8" y="7" width="148" height="111" rx="9" fill="none" stroke="#7BF1E6" stroke-width="1.0" opacity="0.9"/>`
      : `<rect x="8" y="7" width="148" height="111" rx="4" fill="none" stroke="${vis.innerBorder}" stroke-width="1.0"/>`;

  const tileOuterBorder = vis.hasDoubleRail
    ? [
        `<rect x="1.5" y="1.5" width="${BOARD_TILE_WIDTH - 3}" height="${BOARD_TILE_HEIGHT - 3}" rx="8" fill="none" stroke="${vis.outerStroke}" stroke-width="2.5"/>`,
        `<rect x="4.5" y="4.5" width="${BOARD_TILE_WIDTH - 9}" height="${BOARD_TILE_HEIGHT - 9}" rx="6" fill="none" stroke="${vis.doubleRailInnerColor}" stroke-width="1.0"/>`,
      ].join("")
    : `<rect x="1.5" y="1.5" width="${BOARD_TILE_WIDTH - 3}" height="${BOARD_TILE_HEIGHT - 3}" rx="8" fill="none" stroke="${vis.outerStroke}" stroke-width="2.2"/>`;

  const tileRivets = vis.hasNeutralRivets
    ? `<circle cx="10" cy="122" r="1.4" fill="#DCE2E8"/><circle cx="154" cy="122" r="1.4" fill="#DCE2E8"/>`
    : "";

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
    ? `<rect x="8" y="7" width="148" height="111" fill="#020617" opacity="0.48"/><text x="82" y="64" text-anchor="middle" fill="#cbd5e1" font-family="${FONT_MONO}" font-size="11" font-weight="800" letter-spacing="1.4" opacity="0.9">EXHAUSTED</text>`
    : "";

  const shortName = card.name.length > 21 ? `${card.name.slice(0, 20)}…` : card.name;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${BOARD_TILE_WIDTH} ${BOARD_TILE_HEIGHT}" data-doctrine="${frame.doctrine}" data-frame-variant="${frame.variant}" role="img" aria-label="${escapeXml(card.name)} (${liveStats.atk}/${remHp})">`,
    `<defs>`,
    `<clipPath id="${clipId}">${tileArtClip}</clipPath>`,
    vis.defsExtra,
    `</defs>`,
    `<rect x="0" y="0" width="${BOARD_TILE_WIDTH}" height="${BOARD_TILE_HEIGHT}" rx="8" fill="${vis.chassisBg}"/>`,
    tileOuterBorder,
    tileRivets,
    // Exact 4:3 Art viewport
    `<g clip-path="url(#${clipId})">`,
    `<g transform="translate(8,7) scale(${artScaleX},${artScaleY})">`,
    renderCardArtInner(card),
    `</g>`,
    artHref
      ? `<image href="${escapeXml(artHref)}" x="8" y="7" width="148" height="111" preserveAspectRatio="xMidYMid slice"/>`
      : "",
    `<rect x="8" y="96" width="148" height="22" fill="${vis.chassisBg}" opacity="0.86"/>`,
    `<text x="14" y="111" fill="${vis.textColor}" font-family="${FONT_SANS}" font-size="10.5" font-weight="800">${escapeXml(shortName)}</text>`,
    exhaustedBanner,
    `</g>`,
    tileArtBorder,
    // Top-left Cost hex
    `<g transform="translate(8,8)">`,
    `<polygon points="13,0 26,6.5 26,19.5 13,26 0,19.5 0,6.5" fill="#1e293b" stroke="${vis.accent}" stroke-width="1.6"/>`,
    `<text x="13" y="18" text-anchor="middle" fill="#ffffff" font-family="${FONT_MONO}" font-size="14" font-weight="800" style="${TABULAR_STYLE}">${costVal}</text>`,
    `</g>`,
    shieldOverlay,
    armorOverlay,
    // Compact keyword strip
    kwParts.join(""),
    // Oversized bottom ATK chevron & Remaining HP hex
    renderAttackBadge(liveStats.atk, 6, 134, 0.84),
    renderHpBadge(remHp, liveStats.damage, liveStats.maxHp, 114, 134, 0.84),
    `</svg>`,
  ].join("");
}

/**
 * Renders a semantic HTML wrapper embedding the SVG card for web galleries and tooltips.
 */
export function renderCardHtml(card: CardFull, options?: RenderCardHtmlOptions): string {
  const compact = options?.compact ?? false;
  const face = options?.face;
  const dims = getCardDimensions(card, face !== undefined ? { face } : undefined);
  const scale = compact ? 0.75 : 1;
  const width = Math.round(dims.width * scale);
  const height = Math.round(dims.height * scale);
  const svgOpts: RenderCardSvgOptions = { width, height };
  if (face !== undefined) svgOpts.face = face;
  const svg = renderCardSvg(card, svgOpts);
  const classes = [
    "kl-card",
    compact ? "kl-card--compact" : "",
    dims.orientation === "LANDSCAPE" ? "kl-card--landscape" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const frame = resolveFrameVariant(card.aspects);
  const faceAttr =
    card.cardType === "DIRECTOR" ? ` data-face="${face === "DEPLOYED" ? "DEPLOYED" : "COMMAND"}"` : "";

  return [
    `<article class="${classes}" data-card-id="${escapeXml(card.id)}" data-card-type="${escapeXml(card.cardType)}" data-polity="${escapeXml(card.polity)}" data-doctrine="${frame.doctrine}" data-frame-variant="${frame.variant}" data-orientation="${dims.orientation.toLowerCase()}"${faceAttr} role="figure" aria-label="${escapeXml(card.name)}">`,
    svg,
    `</article>`,
  ].join("");
}
