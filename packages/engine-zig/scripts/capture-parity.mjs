import fs from "node:fs";
import path from "node:path";
import {
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MECH,
} from "../../cards/dist/index.js";
const ALL_STARTER_DECKS = [...STARTER_DECKS, ...SECONDARY_STARTER_DECKS];
import {
  compileFormat,
  createMatch,
  getLegalActions,
  redactStateForPlayer,
  step,
} from "../../engine/dist/index.js";
import {
  GreedyHeuristicBot,
  HybridIsmctsBot,
  RandomBot,
} from "../../bots/dist/index.js";

const format = compileFormat({
  formatId: ZERO_MARGIN_FORMAT.formatId,
  formatHash: ZERO_MARGIN_FORMAT.formatHash,
  rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
  cards: ZERO_MARGIN_MECH,
});

function actionToTag(a) {
  switch (a.type) {
    case "KEEP_HAND": return "KH";
    case "MULLIGAN": return `MU:${(a.cardIndices ?? []).join(",")}`;
    case "SETUP_RESOURCE": return `SR:${a.cardIndices[0]},${a.cardIndices[1]}`;
    case "DISCARD_CARD": return `DC:${a.handIndex}`;
    case "REGROUP_RESOURCE": return `RR:${a.handIndex}`;
    case "SKIP_RESOURCE": return "SKR";
    case "DEPLOY_DIRECTOR": return "DD";
    case "CLAIM_PRIORITY": return "CP";
    case "PASS": return "PA";
    case "SKIP_AMBUSH": return "SKA";
    case "PLAY_CARD":
      return `PC:${a.handIndex}:${(a.targets ?? []).map(t => t.kind === "UNIT" ? `U${t.uid}` : t.kind === "COLONY" ? `C${t.player}` : "R").join(",")}:${a.optionalCostUid ?? ""}`;
    case "ATTACK":
      return `AT:${a.attackerUid}:${a.defender.kind === "COLONY" ? "C" : `U${a.defender.uid}`}:${(a.targets ?? []).map(t => t.kind === "UNIT" ? `U${t.uid}` : t.kind === "COLONY" ? `C${t.player}` : "R").join(",")}:${a.optionalCostUid ?? ""}:${a.takeOptional ? 1 : 0}`;
    case "AMBUSH_ATTACK":
      return `AA:${a.defenderUid}:${(a.targets ?? []).map(t => t.kind === "UNIT" ? `U${t.uid}` : t.kind === "COLONY" ? `C${t.player}` : "R").join(",")}:${a.optionalCostUid ?? ""}:${a.takeOptional ? 1 : 0}`;
    case "ACTIVATE_DIRECTOR":
      return `AD:${(a.targets ?? []).map(t => t.kind === "UNIT" ? `U${t.uid}` : t.kind === "COLONY" ? `C${t.player}` : "R").join(",")}:${a.optionalCostUid ?? ""}`;
  }
}

function playOne(deckAIdx, deckBIdx, seed, botKind, maxIterations = 24) {
  const deckA = ALL_STARTER_DECKS[deckAIdx];
  const deckB = ALL_STARTER_DECKS[deckBIdx];
  const bot =
    botKind === "random"
      ? new RandomBot()
      : botKind === "greedy"
      ? new GreedyHeuristicBot()
      : new HybridIsmctsBot();

  let state = createMatch(format, {
    seed,
    openDecklists: true,
    players: [
      { name: deckA.name, isBot: true, colonyId: deckA.colonyId, directorId: deckA.directorId, mainDeck: deckA.mainDeck },
      { name: deckB.name, isBot: true, colonyId: deckB.colonyId, directorId: deckB.directorId, mainDeck: deckB.mainDeck },
    ],
  });

  const actions = [];
  const t0 = performance.now();
  while (state.phase !== "GAME_OVER" && state.ply < 600) {
    const active = state.activePlayer;
    const obs = redactStateForPlayer(state, active);
    const legal = getLegalActions(state, format);
    if (legal.length === 0) break;
    const actionSeed =
      ((seed * 2654435761) ^ (state.ply * 2246822519) ^ (active + 1)) >>> 0;
    const chosen = bot.chooseAction(
      obs,
      legal,
      { maxIterations, maxMs: 60000, seed: actionSeed },
      format,
    );
    actions.push(actionToTag(chosen));
    state = step(state, chosen, format);
  }
  const elapsedMs = performance.now() - t0;

  return {
    bot: botKind,
    deckA: deckAIdx,
    deckB: deckBIdx,
    seed,
    maxIterations,
    winner: state.winner,
    round: state.round,
    ply: state.ply,
    p0Dmg: state.players[0].colonyDamage,
    p1Dmg: state.players[1].colonyDamage,
    rng: state.rng,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    actions,
  };
}

const cases = [];

// 16 Random games covering all 8 decks
for (let i = 0; i < 16; i++) {
  cases.push(playOne(i % 8, (i * 3 + 1) % 8, 1001 + i, "random"));
}
// 16 Greedy games covering all 8 decks
for (let i = 0; i < 16; i++) {
  cases.push(playOne(i % 8, (i * 3 + 2) % 8, 2001 + i, "greedy"));
}
// 8 Hybrid games covering all 8 decks (fixed 24 iterations, no timeout)
for (let i = 0; i < 8; i++) {
  cases.push(playOne(i, (i + 1) % 8, 3001 + i, "hybrid", 24));
}

const outPath = path.resolve("packages/engine-zig/parity-baseline.json");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(cases, null, 2));

const byBot = { random: [], greedy: [], hybrid: [] };
for (const c of cases) byBot[c.bot].push(c);
for (const k of ["random", "greedy", "hybrid"]) {
  const totalMs = byBot[k].reduce((s, x) => s + x.elapsedMs, 0);
  console.log(`${k.padEnd(7)}: ${byBot[k].length} games, total ${totalMs.toFixed(1)}ms (${(totalMs / byBot[k].length).toFixed(1)}ms/game)`);
}
console.log(`Saved -> ${outPath}`);
