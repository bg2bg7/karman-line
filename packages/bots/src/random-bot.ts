import { ZERO_MARGIN_FORMAT } from "@game/cards";
import {
  nextInt,
  seedPrng,
  type CompiledFormat,
  type GameAction,
  type PlayerObservation,
} from "@game/engine";
import type { BotAgent, BotBudget, BotManifest } from "./types.js";

/**
 * Tier 1 Reference Bot: Uniformly samples from legalActions using a local seeded PRNG.
 * Used for fuzzing, invariant checks, and baseline strength comparison.
 */
export class RandomBot implements BotAgent {
  readonly manifest: BotManifest;

  constructor(supportedFormatHashes: string[] = [ZERO_MARGIN_FORMAT.formatHash]) {
    this.manifest = {
      id: "random-v1",
      name: "RandomBot",
      engineRange: ">=0.1.0 <0.2.0",
      supportedFormatHashes: supportedFormatHashes.slice(),
    };
  }

  chooseAction(
    _obs: PlayerObservation,
    legalActions: GameAction[],
    budget: BotBudget,
    _format: CompiledFormat,
  ): GameAction {
    if (legalActions.length === 0) {
      throw new Error("RandomBot received empty legalActions");
    }
    if (legalActions.length === 1) {
      return legalActions[0]!;
    }
    const rng = seedPrng(budget.seed);
    const idx = nextInt(rng, legalActions.length);
    return legalActions[idx]!;
  }
}
