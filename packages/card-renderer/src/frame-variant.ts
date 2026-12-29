import type { Aspect, Doctrine, Stance } from "@game/cards";

export type FrameVariant =
  | "NEUTRAL"
  | "PURE_DOM"
  | "PURE_SYM"
  | "MONO"
  | "DOCTRINE_DOM"
  | "DOCTRINE_SYM"
  | "DOUBLE_DOCTRINE"
  | "MULTI_DOCTRINE";

export type DoctrineCode = "K" | "L" | "C" | "S" | "NEUTRAL";

export interface ResolvedFrameInfo {
  variant: FrameVariant;
  doctrine: DoctrineCode;
  secondaryDoctrine: DoctrineCode | null;
  stance: Stance | null;
}

export interface DoctrineFrameTokens {
  code: DoctrineCode;
  primary: string;
  accent: string;
  monoChassis: string;
  monoPanel: string;
  monoBorder: string;
  headerWash: string;
  text: string;
  mutedText: string;
}

/**
 * Locked Doctrine hues matching Section 18.1 / art-style.json.
 * Strictly immutable — never reads UI cockpit CSS variables.
 */
export const DOCTRINE_FRAME_TOKENS: Record<DoctrineCode, DoctrineFrameTokens> = {
  K: {
    code: "K",
    primary: "#D94E34",
    accent: "#FF9E3D",
    monoChassis: "#1C1413",
    monoPanel: "#251B1A",
    monoBorder: "#7C3224",
    headerWash: "#4A1B14",
    text: "#FEF4F2",
    mutedText: "#F2B8AA",
  },
  L: {
    code: "L",
    primary: "#3B8C5E",
    accent: "#C4D64B",
    monoChassis: "#131C17",
    monoPanel: "#1B2821",
    monoBorder: "#296042",
    headerWash: "#18422C",
    text: "#F0FDF6",
    mutedText: "#A8DFBE",
  },
  C: {
    code: "C",
    primary: "#3A86C8",
    accent: "#7CE0F9",
    monoChassis: "#121A24",
    monoPanel: "#1A2534",
    monoBorder: "#295C8A",
    headerWash: "#173758",
    text: "#F0F9FF",
    mutedText: "#A9D3F2",
  },
  S: {
    code: "S",
    primary: "#C99A2E",
    accent: "#F5D547",
    monoChassis: "#191712",
    monoPanel: "#232018",
    monoBorder: "#7A6020",
    headerWash: "#443510",
    text: "#FEFCE8",
    mutedText: "#E6D59A",
  },
  NEUTRAL: {
    code: "NEUTRAL",
    primary: "#8B95A1",
    accent: "#DCE2E8",
    monoChassis: "#191C21",
    monoPanel: "#242931",
    monoBorder: "#59626E",
    headerWash: "#303640",
    text: "#F8FAFC",
    mutedText: "#B8C2CC",
  },
};

export const STANCE_FRAME_TOKENS = {
  DOMINION: {
    primary: "#E05A2B",
    accent: "#FF8A5B",
    chassis: "#0B0A0A",
    panel: "#121010",
    headerBg: "#0B0A0A",
    innerBorder: "#522518",
    text: "#F9FAFB",
    mutedText: "#D6B5AA",
  },
  SYMBIOSIS: {
    primary: "#2EC4B6",
    accent: "#7BF1E6",
    chassis: "#19262B",
    panel: "#1E2E34",
    headerBg: "#263A41",
    innerBorder: "#7BF1E6",
    text: "#F4FCFB",
    mutedText: "#B6E2DE",
  },
} as const;

const DOCTRINE_TO_CODE: Record<Doctrine, DoctrineCode> = {
  KINETIC: "K",
  LOGISTICS: "L",
  CYBERNETICS: "C",
  SUBVERSION: "S",
};

function isDoctrine(aspect: Aspect): aspect is Doctrine {
  return (
    aspect === "KINETIC" ||
    aspect === "LOGISTICS" ||
    aspect === "CYBERNETICS" ||
    aspect === "SUBVERSION"
  );
}

/**
 * Pure deterministic classifier mapping card.aspects into the 3-channel FrameVariant system:
 * - [] -> NEUTRAL
 * - [Dom] -> PURE_DOM
 * - [Sym] -> PURE_SYM
 * - [D] -> MONO
 * - [D, Dom] -> DOCTRINE_DOM
 * - [D, Sym] -> DOCTRINE_SYM
 * - [D, D] -> DOUBLE_DOCTRINE
 * - [D1, D2] (D1 !== D2) -> MULTI_DOCTRINE
 */
export function resolveFrameVariant(aspects: readonly Aspect[]): ResolvedFrameInfo {
  const doctrines: DoctrineCode[] = [];
  let stance: Stance | null = null;

  for (const aspect of aspects) {
    if (isDoctrine(aspect)) {
      doctrines.push(DOCTRINE_TO_CODE[aspect]);
    } else {
      stance = aspect;
    }
  }

  if (doctrines.length === 0) {
    if (stance === "DOMINION") {
      return { variant: "PURE_DOM", doctrine: "NEUTRAL", secondaryDoctrine: null, stance };
    }
    if (stance === "SYMBIOSIS") {
      return { variant: "PURE_SYM", doctrine: "NEUTRAL", secondaryDoctrine: null, stance };
    }
    return { variant: "NEUTRAL", doctrine: "NEUTRAL", secondaryDoctrine: null, stance: null };
  }

  const primary = doctrines[0]!;
  if (doctrines.length === 1) {
    if (stance === "DOMINION") {
      return { variant: "DOCTRINE_DOM", doctrine: primary, secondaryDoctrine: null, stance };
    }
    if (stance === "SYMBIOSIS") {
      return { variant: "DOCTRINE_SYM", doctrine: primary, secondaryDoctrine: null, stance };
    }
    return { variant: "MONO", doctrine: primary, secondaryDoctrine: null, stance: null };
  }

  const secondary = doctrines[1]!;
  if (primary === secondary) {
    return { variant: "DOUBLE_DOCTRINE", doctrine: primary, secondaryDoctrine: primary, stance };
  }

  return { variant: "MULTI_DOCTRINE", doctrine: primary, secondaryDoctrine: secondary, stance };
}

/**
 * Generates an SVG polygon points string for a 45° chamfered rectangle (used by Dominion frames).
 */
export function chamferRectPoints(x: number, y: number, w: number, h: number, c: number): string {
  const x0 = x;
  const x1 = x + c;
  const x2 = x + w - c;
  const x3 = x + w;
  const y0 = y;
  const y1 = y + c;
  const y2 = y + h - c;
  const y3 = y + h;
  return `${x1},${y0} ${x2},${y0} ${x3},${y1} ${x3},${y2} ${x2},${y3} ${x1},${y3} ${x0},${y2} ${x0},${y1}`;
}

/**
 * Renders a faint, centered Polity emblem watermark for DOUBLE_DOCTRINE rules text boxes.
 */
export function renderPolityWatermark(doctrine: DoctrineCode, cx: number, cy: number, color: string): string {
  switch (doctrine) {
    case "K":
      // Double ballistic chevrons
      return `<g transform="translate(${cx - 34},${cy - 28})" opacity="0.07" fill="none" stroke="${color}" stroke-width="4" stroke-linejoin="miter"><polyline points="8,44 34,12 60,44"/><polyline points="18,54 34,34 50,54"/></g>`;
    case "L":
      // Nested hexagonal truss
      return `<g transform="translate(${cx - 32},${cy - 32})" opacity="0.07" fill="none" stroke="${color}" stroke-width="3"><polygon points="32,4 58,18 58,46 32,60 6,46 6,18"/><polygon points="32,16 47,24 47,40 32,48 17,40 17,24"/></g>`;
    case "C":
      // Concentric audit reticle
      return `<g transform="translate(${cx - 32},${cy - 32})" opacity="0.07" fill="none" stroke="${color}" stroke-width="2.6"><circle cx="32" cy="32" r="26"/><circle cx="32" cy="32" r="14"/><line x1="32" y1="0" x2="32" y2="12"/><line x1="32" y1="52" x2="32" y2="64"/><line x1="0" y1="32" x2="12" y2="32"/><line x1="52" y1="32" x2="64" y2="32"/></g>`;
    case "S":
      // Broken interference waveform
      return `<g transform="translate(${cx - 36},${cy - 24})" opacity="0.075" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="square"><polyline points="0,24 14,24 22,6 32,42 42,14 52,32 60,24 72,24"/><line x1="8" y1="38" x2="26" y2="38"/><line x1="46" y1="10" x2="66" y2="10"/></g>`;
    default:
      return "";
  }
}
