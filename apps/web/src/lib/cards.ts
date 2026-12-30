import {
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_FULL,
  ZERO_MARGIN_MANIFEST,
  ZERO_MARGIN_MECH,
  type Aspect,
  type CardFull,
  type DeckList,
  type Doctrine,
  type Primitive,
  type Stance,
} from "@game/cards";
import { compileFormat, type CompiledFormat } from "@game/engine";

export const ALL_DOCTRINES: readonly Doctrine[] = [
  "KINETIC",
  "LOGISTICS",
  "CYBERNETICS",
  "SUBVERSION",
];

export const ALL_STANCES: readonly Stance[] = ["DOMINION", "SYMBIOSIS"];

export const ALL_ASPECTS: readonly Aspect[] = [...ALL_DOCTRINES, ...ALL_STANCES];

export const ALL_PRIMITIVES: readonly Primitive[] = [
  "SENTINEL",
  "SHIELDED",
  "OVERWHELM",
  "AMBUSH",
  "SABOTEUR",
  "ELUSIVE",
  "ARMOR_1",
  "ARMOR_2",
  "RAID_1",
  "RAID_2",
  "RESTORE_1",
  "RESTORE_2",
];

export const ASPECT_HEX: Record<Aspect, string> = {
  KINETIC: "#ef4444",
  LOGISTICS: "#10b981",
  CYBERNETICS: "#06b6d4",
  SUBVERSION: "#eab308",
  DOMINION: "#f97316",
  SYMBIOSIS: "#a855f7",
};

export const DRONE_TOKEN_FULL: CardFull = {
  id: "DRONE",
  cardType: "TOKEN",
  cost: 0,
  aspects: [],
  arena: "SURFACE",
  atk: 1,
  hp: 1,
  primitives: [],
  name: "Surface Drone",
  polity: "COLONIAL_BASELINE",
  rulesText: "Token Unit (Surface).",
  flavorText: "Expendable autonomous chassis fabricated from regolith slurry.",
  artAsset: "assets/generated/TOK-DRONE.webp",
};

export const MICROSAT_TOKEN_FULL: CardFull = {
  id: "MICROSAT",
  cardType: "TOKEN",
  cost: 0,
  aspects: [],
  arena: "ORBITAL",
  atk: 1,
  hp: 1,
  primitives: [],
  name: "Orbital Microsat",
  polity: "COLONIAL_BASELINE",
  rulesText: "Token Unit (Orbital).",
  flavorText: "CubeSat swarm node relaying fire-control telemetry.",
  artAsset: "assets/generated/TOK-MICROSAT.webp",
};

export const CARD_BY_ID: ReadonlyMap<string, CardFull> = new Map<string, CardFull>([
  ...ZERO_MARGIN_FULL.map((c) => [c.id, c] as const),
  [DRONE_TOKEN_FULL.id, DRONE_TOKEN_FULL],
  [MICROSAT_TOKEN_FULL.id, MICROSAT_TOKEN_FULL],
]);

export const ZERO_MARGIN_COMPILED_FORMAT: CompiledFormat = compileFormat({
  formatId: ZERO_MARGIN_FORMAT.formatId,
  formatHash: ZERO_MARGIN_FORMAT.formatHash,
  rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
  cards: ZERO_MARGIN_MECH,
});

export function getCardFull(id: string): CardFull | undefined {
  return CARD_BY_ID.get(id);
}

export function getCardFullByNumId(numId: number, format: CompiledFormat = ZERO_MARGIN_COMPILED_FORMAT): CardFull {
  const mech = format.cardsByNumId[numId];
  if (!mech) {
    return DRONE_TOKEN_FULL;
  }
  const full = CARD_BY_ID.get(mech.id);
  if (full) return full;
  if (mech.id === "DRONE") return DRONE_TOKEN_FULL;
  if (mech.id === "MICROSAT") return MICROSAT_TOKEN_FULL;
  return DRONE_TOKEN_FULL;
}

/**
 * Greedy minimum-penalty SWU aspect math:
 * Each aspect on the card is matched against the multiset of aspects provided
 * by the player's Colony (1) and Director (2). Each unmatched aspect adds +2 cost.
 */
export function computeAspectPenalty(
  cardAspects: readonly Aspect[],
  providedAspects: readonly Aspect[],
): number {
  const available = new Map<Aspect, number>();
  for (const a of providedAspects) {
    available.set(a, (available.get(a) ?? 0) + 1);
  }
  let penalty = 0;
  for (const req of cardAspects) {
    const count = available.get(req) ?? 0;
    if (count > 0) {
      available.set(req, count - 1);
    } else {
      penalty += req === "DOMINION" || req === "SYMBIOSIS" ? 1 : 2;
    }
  }
  return penalty;
}

export function getCardPrintedCost(card: CardFull): number {
  if (card.cardType === "DIRECTOR") return card.deployCost;
  if (card.cardType === "COLONY") return 0;
  return card.cost;
}

export function getCardArena(card: CardFull): "SURFACE" | "ORBITAL" | null {
  if (card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN") {
    return card.arena;
  }
  return null;
}

export function getCardPrimitives(card: CardFull): readonly Primitive[] {
  if (card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN") {
    return card.primitives;
  }
  return [];
}

export const CUSTOM_DECK_STORAGE_KEY = "karman_line_custom_deck_v1";

export function loadSavedCustomDeck(): DeckList | null {
  try {
    const raw = window.localStorage.getItem(CUSTOM_DECK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DeckList;
    if (parsed && parsed.colonyId && parsed.directorId && Array.isArray(parsed.mainDeck)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCustomDeck(deck: DeckList): void {
  try {
    window.localStorage.setItem(CUSTOM_DECK_STORAGE_KEY, JSON.stringify(deck));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export const ALL_STARTER_DECKS: readonly DeckList[] = [
  ...STARTER_DECKS,
  ...SECONDARY_STARTER_DECKS,
];

export {
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_FULL,
  ZERO_MARGIN_MANIFEST,
};
