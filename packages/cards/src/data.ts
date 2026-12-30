import {
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MANIFEST,
  ZERO_MARGIN_MECH,
  ZERO_MARGIN_META,
} from "./generated-data.js";
import type { CardFull, CardMeta, TokenCardMech } from "./types.js";

export {
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MANIFEST,
  ZERO_MARGIN_MECH,
  ZERO_MARGIN_META,
};

/** Standard non-deckable token definitions (Section 11). */
export const TOKEN_CARDS: readonly TokenCardMech[] = [
  {
    id: "TOK-DRONE",
    cardType: "TOKEN",
    cost: 0,
    aspects: [],
    arena: "SURFACE",
    atk: 1,
    hp: 1,
    primitives: [],
  },
  {
    id: "TOK-MICROSAT",
    cardType: "TOKEN",
    cost: 0,
    aspects: [],
    arena: "ORBITAL",
    atk: 1,
    hp: 1,
    primitives: [],
  },
];

const metaById = new Map<string, CardMeta>(ZERO_MARGIN_META.map((m) => [m.id, m]));

/** Merged mechanical + presentation metadata records for all 120 Zero Margin cards. */
export const ZERO_MARGIN_FULL: readonly CardFull[] = ZERO_MARGIN_MECH.map((mech) => {
  const meta = metaById.get(mech.id);
  if (!meta) {
    throw new Error(`Missing metadata for card ${mech.id}`);
  }
  return { ...mech, ...meta };
});
