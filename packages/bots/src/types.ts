// FROZEN CONTRACT (Wave 0) — Read-only for Wave 1 & Wave 2 sub-agents.

import type { CompiledFormat, GameAction, PlayerObservation } from "@game/engine";

export interface BotManifest {
  id: string;
  name: string;
  engineRange: string;
  supportedFormatHashes: string[];
  archetypeHints?: string[];
}

export interface BotBudget {
  maxIterations: number;
  maxMs: number;
  seed: number;
}

export interface BotAgent {
  readonly manifest: BotManifest;
  chooseAction(
    obs: PlayerObservation,
    legalActions: GameAction[],
    budget: BotBudget,
    format: CompiledFormat,
  ): GameAction;
}
