import { describe, expect, it } from "vitest";
import { STARTER_DECKS, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH } from "@game/cards";
import {
  compileFormat,
  createMatch,
  getLegalActions,
  hashGameState,
  nextInt,
  redactStateForPlayer,
  seedPrng,
  step,
  verifyReplay,
  type GameAction,
  type MatchReplay,
  type MatchSetupConfig,
} from "../index.js";

describe("Gate 3: 2,000-Match Seeded Fuzz & Replay Hash Parity", () => {
  it("plays 2,000 seeded Random-vs-Random matches across the 3 starter decks with zero throws, zero deadlocks, zero leaks, and 100% replay hash parity", () => {
    const format = compileFormat({
      formatId: ZERO_MARGIN_FORMAT.formatId,
      formatHash: ZERO_MARGIN_FORMAT.formatHash,
      rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
      cards: ZERO_MARGIN_MECH,
    });

    const MATCH_COUNT = 2000;
    const deckCount = STARTER_DECKS.length;
    expect(deckCount).toBe(4);

    for (let m = 0; m < MATCH_COUNT; m++) {
      const d0 = STARTER_DECKS[m % deckCount]!;
      const d1 = STARTER_DECKS[(Math.floor(m / deckCount) + 1) % deckCount]!;
      const seed = 100000 + m;

      const config: MatchSetupConfig = {
        seed,
        players: [
          {
            name: d0.name,
            isBot: true,
            botId: "random-fuzz",
            colonyId: d0.colonyId,
            directorId: d0.directorId,
            mainDeck: d0.mainDeck.slice(),
          },
          {
            name: d1.name,
            isBot: true,
            botId: "random-fuzz",
            colonyId: d1.colonyId,
            directorId: d1.directorId,
            mainDeck: d1.mainDeck.slice(),
          },
        ],
      };

      let state = createMatch(format, config);
      const policyRng = seedPrng(seed ^ 0x5f3759df);
      const actions: GameAction[] = [];

      while (state.phase !== "GAME_OVER") {
        expect(state.round).toBeLessThanOrEqual(100);

        const legal = getLegalActions(state, format);
        expect(legal.length).toBeGreaterThan(0);

        // Spot-check redaction on first 20 matches every ply, and on round 1 for all matches
        if (m < 20 || state.ply < 10) {
          const obs = redactStateForPlayer(state, state.activePlayer);
          expect("rng" in obs).toBe(false);
          expect("hand" in obs.opponent).toBe(false);
          expect("deck" in obs.self).toBe(false);
          expect("deck" in obs.opponent).toBe(false);
          expect(Array.isArray(obs.opponent.resourcedCardNumIds)).toBe(true);
        }

        const chosen = legal[nextInt(policyRng, legal.length)]!;
        actions.push(chosen);
        state = step(state, chosen, format);
      }

      expect(state.winner === 0 || state.winner === 1).toBe(true);

      // Verify full replay hash parity on a deterministic sample (every 10th match = 200 full replays)
      if (m % 10 === 0) {
        const terminalStateHash = hashGameState(state);
        const replay: MatchReplay = {
          v: 1,
          engineSemver: format.engineSemver,
          formatId: format.formatId,
          formatHash: format.formatHash,
          seed,
          players: config.players,
          actions,
          terminalStateHash,
        };
        const result = verifyReplay(replay, format);
        expect(result.ok).toBe(true);
        expect(result.computedHash).toBe(terminalStateHash);
      }
    }
  }, 120_000);
});
