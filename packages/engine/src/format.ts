import type { CardMech, EngineRulesFlags, TokenCardMech } from "@game/cards";
import type { CompiledFormat } from "./types.js";

export const ENGINE_SEMVER = "0.1.0";

export const DEFAULT_RULES_FLAGS: EngineRulesFlags = {
  upgrades: false,
  utilityColonies: false,
  maxHandSize: 7,
  maxArenaUnits: 6,
  fatigueDamage: 3,
};

export const DRONE_TOKEN_MECH: TokenCardMech = {
  id: "DRONE",
  cardType: "TOKEN",
  cost: 0,
  aspects: [],
  arena: "SURFACE",
  atk: 1,
  hp: 1,
  primitives: [],
};

export const MICROSAT_TOKEN_MECH: TokenCardMech = {
  id: "MICROSAT",
  cardType: "TOKEN",
  cost: 0,
  aspects: [],
  arena: "ORBITAL",
  atk: 1,
  hp: 1,
  primitives: [],
};

/**
 * Compiles a format's card mechanics table into a dense integer-indexed lookup table.
 * Cards are sorted lexicographically by id (code-unit order), with built-in DRONE
 * appended at index N and MICROSAT appended at index N + 1.
 */
export function compileFormat(params: {
  formatId: string;
  formatHash: string;
  rulesFlags: EngineRulesFlags;
  cards: readonly CardMech[];
}): CompiledFormat {
  const sorted = params.cards
    .filter((c) => c.cardType !== "TOKEN")
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const droneNumId = sorted.length;
  const microsatNumId = sorted.length + 1;
  const cardsByNumId: CardMech[] = [...sorted, DRONE_TOKEN_MECH, MICROSAT_TOKEN_MECH];

  const idToNumId: Record<string, number> = {};
  for (let i = 0; i < cardsByNumId.length; i++) {
    const card = cardsByNumId[i]!;
    idToNumId[card.id] = i;
  }

  return {
    engineSemver: ENGINE_SEMVER,
    formatId: params.formatId,
    formatHash: params.formatHash,
    rulesFlags: { ...params.rulesFlags },
    cardsByNumId,
    idToNumId,
    droneNumId,
    microsatNumId,
  };
}
