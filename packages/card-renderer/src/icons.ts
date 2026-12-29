import type { Arena, Aspect, Primitive } from "@game/cards";
import { ASPECT_COLORS } from "./palettes.js";

const KEYWORD_LABELS: Record<Primitive, string> = {
  SENTINEL: "SENTINEL",
  SHIELDED: "SHIELDED",
  OVERWHELM: "OVERWHELM",
  AMBUSH: "AMBUSH",
  SABOTEUR: "SABOTEUR",
  ELUSIVE: "ELUSIVE",
  ARMOR_1: "ARMOR 1",
  ARMOR_2: "ARMOR 2",
  RAID_1: "RAID 1",
  RAID_2: "RAID 2",
  RESTORE_1: "RESTORE 1",
  RESTORE_2: "RESTORE 2",
};

const KEYWORD_COLORS: Record<Primitive, { bg: string; border: string; fg: string }> = {
  SENTINEL: { bg: "#1e293b", border: "#38bdf8", fg: "#e0f2fe" },
  SHIELDED: { bg: "#0c2d3e", border: "#06b6d4", fg: "#cffafe" },
  OVERWHELM: { bg: "#3b1412", border: "#f97316", fg: "#ffedd5" },
  AMBUSH: { bg: "#3a250a", border: "#f59e0b", fg: "#fef3c7" },
  SABOTEUR: { bg: "#29220e", border: "#eab308", fg: "#fef9c3" },
  ELUSIVE: { bg: "#1e1b2e", border: "#a78bfa", fg: "#ede9fe" },
  ARMOR_1: { bg: "#1f2937", border: "#9ca3af", fg: "#f3f4f6" },
  ARMOR_2: { bg: "#1f2937", border: "#e5e7eb", fg: "#ffffff" },
  RAID_1: { bg: "#3b1219", border: "#f43f5e", fg: "#ffe4e6" },
  RAID_2: { bg: "#4c0d19", border: "#fb7185", fg: "#fff1f2" },
  RESTORE_1: { bg: "#0f2c1f", border: "#22c55e", fg: "#dcfce7" },
  RESTORE_2: { bg: "#0f2c1f", border: "#4ade80", fg: "#f0fdf4" },
};

export function formatKeywordLabel(keyword: Primitive): string {
  return KEYWORD_LABELS[keyword];
}

function aspectGlyphPaths(aspect: Aspect): string {
  const color = ASPECT_COLORS[aspect];
  switch (aspect) {
    case "KINETIC":
      // Angled ballistic chevron
      return [
        `<polygon points="12,3 20,11 17,14 12,9 7,14 4,11" fill="${color.fill}"/>`,
        `<polygon points="12,11 19,18 16.5,20.5 12,16 7.5,20.5 5,18" fill="${color.stroke}"/>`,
      ].join("");
    case "LOGISTICS":
      // Interlocking hexagonal truss
      return [
        `<polygon points="12,3 19.5,7.3 19.5,16.7 12,21 4.5,16.7 4.5,7.3" fill="none" stroke="${color.fill}" stroke-width="2"/>`,
        `<polygon points="12,7.5 16,9.8 16,14.2 12,16.5 8,14.2 8,9.8" fill="${color.stroke}"/>`,
      ].join("");
    case "CYBERNETICS":
      // Concentric reticle & crosshair
      return [
        `<circle cx="12" cy="12" r="7.5" fill="none" stroke="${color.fill}" stroke-width="1.8"/>`,
        `<circle cx="12" cy="12" r="3" fill="${color.stroke}"/>`,
        `<path d="M12 2.5V6.5M12 17.5V21.5M2.5 12H6.5M17.5 12H21.5" stroke="${color.fill}" stroke-width="1.6" stroke-linecap="square"/>`,
      ].join("");
    case "SUBVERSION":
      // Broken waveform / signal disruption
      return [
        `<polyline points="3,13 7,13 9.5,6 13,18 15.5,10 18,13 21,13" fill="none" stroke="${color.fill}" stroke-width="2.2" stroke-linejoin="miter"/>`,
        `<line x1="4" y1="18.5" x2="20" y2="18.5" stroke="${color.stroke}" stroke-width="1.4" stroke-dasharray="3 2"/>`,
      ].join("");
    case "DOMINION":
      // Stark downward command crown / trident
      return [
        `<polygon points="4,5 8.5,10 12,4 15.5,10 20,5 18,16 12,20.5 6,16" fill="${color.fill}" stroke="${color.stroke}" stroke-width="1.1"/>`,
        `<rect x="10.8" y="10" width="2.4" height="6" fill="${color.bg}"/>`,
      ].join("");
    case "SYMBIOSIS":
      // Intertwined orbital ring & organic spire
      return [
        `<ellipse cx="12" cy="12" rx="8.5" ry="4.5" transform="rotate(-30 12 12)" fill="none" stroke="${color.stroke}" stroke-width="1.6"/>`,
        `<ellipse cx="12" cy="12" rx="8.5" ry="4.5" transform="rotate(30 12 12)" fill="none" stroke="${color.fill}" stroke-width="1.8"/>`,
        `<circle cx="12" cy="12" r="2.6" fill="${color.stroke}"/>`,
      ].join("");
  }
}

/**
 * Renders an aspect icon as an inline <g> positioned at (x, y) with given size.
 */
export function renderAspectIconInner(aspect: Aspect, x: number, y: number, size: number): string {
  const color = ASPECT_COLORS[aspect];
  const scale = size / 24;
  return [
    `<g transform="translate(${x},${y}) scale(${scale.toFixed(4)})">`,
    `<circle cx="12" cy="12" r="11" fill="${color.bg}" stroke="${color.fill}" stroke-width="1.4"/>`,
    aspectGlyphPaths(aspect),
    `</g>`,
  ].join("");
}

/**
 * Renders a standalone crisp inline SVG icon for any Doctrine or Stance aspect.
 */
export function renderAspectIconSvg(aspect: Aspect, size = 24): string {
  const color = ASPECT_COLORS[aspect];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" role="img" aria-label="${color.label}">`,
    `<circle cx="12" cy="12" r="11" fill="${color.bg}" stroke="${color.fill}" stroke-width="1.4"/>`,
    aspectGlyphPaths(aspect),
    `</svg>`,
  ].join("");
}

function arenaGlyphPaths(arena: Arena): string {
  if (arena === "ORBITAL") {
    return [
      `<circle cx="12" cy="12" r="4.2" fill="#38bdf8"/>`,
      `<ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(-24 12 12)" fill="none" stroke="#e0f2fe" stroke-width="1.7"/>`,
      `<circle cx="19.5" cy="8.5" r="1.4" fill="#fef08a"/>`,
    ].join("");
  }
  // SURFACE
  return [
    `<polygon points="2.5,18.5 8.5,8.5 13,14.5 16.5,10 21.5,18.5" fill="#d97706" stroke="#fde68a" stroke-width="1.2" stroke-linejoin="round"/>`,
    `<line x1="2" y1="19.5" x2="22" y2="19.5" stroke="#fbbf24" stroke-width="1.6"/>`,
  ].join("");
}

/**
 * Renders an arena icon as an inline <g> positioned at (x, y) with given size.
 */
export function renderArenaIconInner(arena: Arena, x: number, y: number, size: number): string {
  const scale = size / 24;
  const bg = arena === "ORBITAL" ? "#0b1e33" : "#26190d";
  const border = arena === "ORBITAL" ? "#38bdf8" : "#f59e0b";
  return [
    `<g transform="translate(${x},${y}) scale(${scale.toFixed(4)})">`,
    `<rect x="1" y="1" width="22" height="22" rx="4" fill="${bg}" stroke="${border}" stroke-width="1.4"/>`,
    arenaGlyphPaths(arena),
    `</g>`,
  ].join("");
}

/**
 * Renders a standalone crisp inline SVG icon for SURFACE or ORBITAL arena.
 */
export function renderArenaIconSvg(arena: Arena, size = 24): string {
  const label = arena === "ORBITAL" ? "Orbital Arena" : "Surface Arena";
  const bg = arena === "ORBITAL" ? "#0b1e33" : "#26190d";
  const border = arena === "ORBITAL" ? "#38bdf8" : "#f59e0b";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" role="img" aria-label="${label}">`,
    `<rect x="1" y="1" width="22" height="22" rx="4" fill="${bg}" stroke="${border}" stroke-width="1.4"/>`,
    arenaGlyphPaths(arena),
    `</svg>`,
  ].join("");
}

function keywordMicroIcon(keyword: Primitive, stroke: string): string {
  switch (keyword) {
    case "SENTINEL":
      return `<path d="M5,2 L9,3.5 V7 C9,9.2 7.2,10.8 5,11.5 C2.8,10.8 1,9.2 1,7 V3.5 Z" fill="none" stroke="${stroke}" stroke-width="1.3"/>`;
    case "SHIELDED":
      return `<polygon points="5,1.5 8.8,3.6 8.8,8.4 5,10.5 1.2,8.4 1.2,3.6" fill="none" stroke="${stroke}" stroke-width="1.3"/><circle cx="5" cy="6" r="1.5" fill="${stroke}"/>`;
    case "OVERWHELM":
      return `<path d="M1,6 H8.5 M5.5,2.5 L9,6 L5.5,9.5" fill="none" stroke="${stroke}" stroke-width="1.4" stroke-linecap="square"/>`;
    case "AMBUSH":
      return `<polygon points="6.2,1 1.5,6.8 5.2,6.8 3.8,11 8.8,5.2 5,5.2" fill="${stroke}"/>`;
    case "SABOTEUR":
      return `<path d="M2,2 L8.5,10 M8.5,2 L2,10" stroke="${stroke}" stroke-width="1.4"/><circle cx="5.2" cy="6" r="2.2" fill="none" stroke="${stroke}" stroke-width="1.1"/>`;
    case "ELUSIVE":
      return `<path d="M1,8 C3,3 7,3 9,8" fill="none" stroke="${stroke}" stroke-width="1.3" stroke-dasharray="2 1.2"/><circle cx="5" cy="4.2" r="1.3" fill="${stroke}"/>`;
    case "ARMOR_1":
    case "ARMOR_2":
      return `<rect x="1.5" y="2.2" width="7" height="7.6" rx="1.2" fill="none" stroke="${stroke}" stroke-width="1.3"/><line x1="1.5" y1="6" x2="8.5" y2="6" stroke="${stroke}" stroke-width="1.1"/>`;
    case "RAID_1":
    case "RAID_2":
      return `<polygon points="5,1.5 9,6 6.8,6 6.8,10.5 3.2,10.5 3.2,6 1,6" fill="${stroke}"/>`;
    case "RESTORE_1":
    case "RESTORE_2":
      return `<path d="M5,2 V10 M1,6 H9" stroke="${stroke}" stroke-width="1.8" stroke-linecap="square"/>`;
  }
}

/**
 * Renders a keyword pill badge as an inline <g> and returns its calculated width.
 */
export function renderKeywordBadgeInner(
  keyword: Primitive,
  x: number,
  y: number,
  height = 14,
): { svg: string; width: number } {
  const label = formatKeywordLabel(keyword);
  const style = KEYWORD_COLORS[keyword];
  const fontSize = Math.round(height * 0.56);
  const charWidth = fontSize * 0.64;
  const iconSpace = height * 0.9;
  const padX = 5;
  const width = Math.ceil(padX * 2 + iconSpace + label.length * charWidth);
  const iconScale = (height - 4) / 12;
  const textX = padX + iconSpace;
  const textY = height * 0.72;

  const svg = [
    `<g transform="translate(${x},${y})">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="3" fill="${style.bg}" stroke="${style.border}" stroke-width="0.9"/>`,
    `<g transform="translate(${padX - 1},2) scale(${iconScale.toFixed(3)})">${keywordMicroIcon(keyword, style.border)}</g>`,
    `<text x="${textX.toFixed(1)}" y="${textY.toFixed(1)}" fill="${style.fg}" font-family="'JetBrains Mono',ui-monospace,monospace" font-size="${fontSize}" font-weight="700" letter-spacing="0.3">${label}</text>`,
    `</g>`,
  ].join("");

  return { svg, width };
}

/**
 * Renders a standalone crisp inline SVG pill badge for any Primitive keyword.
 */
export function renderKeywordBadgeSvg(
  keyword: Primitive,
  options?: { height?: number },
): string {
  const height = options?.height ?? 18;
  const { svg, width } = renderKeywordBadgeInner(keyword, 0, 0, height);
  const label = formatKeywordLabel(keyword);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">${svg}</svg>`;
}
