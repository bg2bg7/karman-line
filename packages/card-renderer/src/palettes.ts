import type { Aspect, Doctrine, Polity } from "@game/cards";

export type PolityMotif = "chevron" | "hex" | "reticle" | "waveform" | "striping";

export interface PolityPalette {
  polity: Polity;
  label: string;
  doctrine: Doctrine | null;
  motif: PolityMotif;
  /** Primary faction color */
  primary: string;
  /** Secondary highlight / accent color */
  accent: string;
  /** Dark chassis background color */
  bg: string;
  /** Slightly lighter card panel surface */
  panel: string;
  /** Muted border / grid line color */
  border: string;
  /** High-contrast primary text color */
  text: string;
  /** Secondary / flavor text color */
  mutedText: string;
  /** 6-stop shade ramp for deterministic 64x48 pixel-grid art (darkest to brightest) */
  pixelRamp: readonly [string, string, string, string, string, string];
}

export interface AspectColor {
  aspect: Aspect;
  label: string;
  fill: string;
  stroke: string;
  bg: string;
}

export const POLITY_PALETTES: Record<Polity, PolityPalette> = {
  DROP_FOUNDRIES: {
    polity: "DROP_FOUNDRIES",
    label: "The Drop-Foundries",
    doctrine: "KINETIC",
    motif: "chevron",
    primary: "#c83228",
    accent: "#f59e0b",
    bg: "#1c1010",
    panel: "#281515",
    border: "#7f231d",
    text: "#fef2f2",
    mutedText: "#fca5a5",
    pixelRamp: ["#140a0a", "#2b1312", "#691d19", "#c83228", "#f59e0b", "#fef08a"],
  },
  STEWARD_GRID: {
    polity: "STEWARD_GRID",
    label: "The Steward Grid",
    doctrine: "LOGISTICS",
    motif: "hex",
    primary: "#22a06b",
    accent: "#d4a017",
    bg: "#0f1c16",
    panel: "#152920",
    border: "#1c6e4b",
    text: "#ecfdf5",
    mutedText: "#86efac",
    pixelRamp: ["#09120e", "#13291e", "#1a5c3f", "#22a06b", "#d4a017", "#fef3c7"],
  },
  THE_AUDIT: {
    polity: "THE_AUDIT",
    label: "The Audit",
    doctrine: "CYBERNETICS",
    motif: "reticle",
    primary: "#06b6d4",
    accent: "#94a3b8",
    bg: "#0c1722",
    panel: "#132333",
    border: "#155e75",
    text: "#f0f9ff",
    mutedText: "#94a3b8",
    pixelRamp: ["#070f17", "#112233", "#164e63", "#06b6d4", "#94a3b8", "#e0f2fe"],
  },
  THE_BLINDSPOT: {
    polity: "THE_BLINDSPOT",
    label: "The Blindspot",
    doctrine: "SUBVERSION",
    motif: "waveform",
    primary: "#eab308",
    accent: "#64748b",
    bg: "#0e0e14",
    panel: "#181822",
    border: "#6b5614",
    text: "#fefce8",
    mutedText: "#cbd5e1",
    pixelRamp: ["#09090d", "#1a1a26", "#475569", "#a16207", "#eab308", "#fef08a"],
  },
  COLONIAL_BASELINE: {
    polity: "COLONIAL_BASELINE",
    label: "Colonial Baseline",
    doctrine: null,
    motif: "striping",
    primary: "#9ca3af",
    accent: "#e5e7eb",
    bg: "#181a1f",
    panel: "#23262e",
    border: "#4b5563",
    text: "#f9fafb",
    mutedText: "#9ca3af",
    pixelRamp: ["#101216", "#23262e", "#4b5563", "#6b7280", "#9ca3af", "#e5e7eb"],
  },
};

export const ASPECT_COLORS: Record<Aspect, AspectColor> = {
  KINETIC: {
    aspect: "KINETIC",
    label: "Kinetic",
    fill: "#c83228",
    stroke: "#f59e0b",
    bg: "#2d1210",
  },
  LOGISTICS: {
    aspect: "LOGISTICS",
    label: "Logistics",
    fill: "#22a06b",
    stroke: "#d4a017",
    bg: "#0f241b",
  },
  CYBERNETICS: {
    aspect: "CYBERNETICS",
    label: "Cybernetics",
    fill: "#06b6d4",
    stroke: "#cbd5e1",
    bg: "#0c2230",
  },
  SUBVERSION: {
    aspect: "SUBVERSION",
    label: "Subversion",
    fill: "#eab308",
    stroke: "#94a3b8",
    bg: "#211c0c",
  },
  DOMINION: {
    aspect: "DOMINION",
    label: "Dominion",
    fill: "#e11d48",
    stroke: "#fda4af",
    bg: "#2a0e19",
  },
  SYMBIOSIS: {
    aspect: "SYMBIOSIS",
    label: "Symbiosis",
    fill: "#10b981",
    stroke: "#a7f3d0",
    bg: "#0c241e",
  },
};

export function getPolityPalette(polity: Polity): PolityPalette {
  return POLITY_PALETTES[polity];
}
