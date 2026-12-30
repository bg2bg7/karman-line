import { writeFileSync } from "node:fs";
import {
  SECONDARY_STARTER_DECKS,
  STARTER_DECKS,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MECH,
  ZERO_MARGIN_META,
} from "@game/cards";
import { compileFormat, type CompiledFormat } from "@game/engine";
import {
  runGauntlet,
  type DeckPairingMode,
  type GauntletDeckSpec,
  type GauntletReport,
  type NotableGameSummary,
} from "./gauntlet.js";
import { GreedyHeuristicBot } from "./greedy-bot.js";
import { HybridIsmctsBot } from "./hybrid-bot.js";
import { RandomBot } from "./random-bot.js";
import { minePuzzlesFromReplay, type TacticalPuzzle } from "./retrogradeAnalyzer.js";
import type { BotAgent } from "./types.js";

declare const process: { argv: string[] };
declare const console: { log(...args: unknown[]): void };

const CARD_NAME_BY_ID = new Map<string, string>(ZERO_MARGIN_META.map((m) => [m.id, m.name]));
const DECK_SHORT_NAME: Record<string, string> = {
  "starter-kinetic-aggro": "Kin-Salvo",
  "starter-logistics-midrange": "Log-Sustain",
  "starter-cybernetics-control": "Cyb-Control",
  "starter-subversion-tempo": "Sub-Elusive",
  "secondary-kinetic-orbital": "Kin-Orbital",
  "secondary-logistics-drones": "Log-Drones",
  "secondary-cybernetics-shields": "Cyb-Shields",
  "secondary-subversion-denial": "Sub-Denial",
};

function cardLabel(cardId: string | null): string {
  if (!cardId) return "—";
  const name = CARD_NAME_BY_ID.get(cardId);
  return name ? `${cardId} (${name})` : cardId;
}

function deckShort(deckId: string | null): string {
  if (!deckId) return "—";
  return DECK_SHORT_NAME[deckId] ?? deckId;
}

function createBot(name: string): BotAgent {
  switch (name.toLowerCase()) {
    case "random":
    case "random-v1":
      return new RandomBot();
    case "greedy":
    case "greedy-v1":
      return new GreedyHeuristicBot();
    case "hybrid":
    case "hybrid-ismcts":
    case "hybrid-ismcts-v1":
      return new HybridIsmctsBot();
    default:
      throw new Error(`Unknown bot "${name}". Expected: random | greedy | hybrid`);
  }
}

type DeckSetChoice = "primary" | "secondary" | "all";

function resolveDecks(choice: DeckSetChoice): readonly GauntletDeckSpec[] {
  if (choice === "primary") return STARTER_DECKS;
  if (choice === "secondary") return SECONDARY_STARTER_DECKS;
  return [...STARTER_DECKS, ...SECONDARY_STARTER_DECKS];
}

function parseArgs(argv: string[]): {
  botA: string;
  botB: string;
  seedCount: number;
  fastSeeds: number;
  hybridSeeds: number;
  baseSeed: number;
  maxIterations: number;
  maxMs: number;
  pairing: DeckPairingMode;
  deckSet: DeckSetChoice;
  suite: boolean;
  json: boolean;
  outPath: string | null;
  minePuzzlesPath: string | null;
} {
  let botA = "hybrid";
  let botB = "greedy";
  let seedCount = 10;
  let fastSeeds = 20;
  let hybridSeeds = 3;
  let baseSeed = 1001;
  let maxIterations = 48;
  let maxMs = 50;
  let pairing: DeckPairingMode = "cycle";
  let deckSet: DeckSetChoice = "primary";
  let suite = false;
  let json = false;
  let outPath: string | null = null;
  let minePuzzlesPath: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--bot-a" && argv[i + 1]) {
      botA = argv[++i]!;
    } else if (arg === "--bot-b" && argv[i + 1]) {
      botB = argv[++i]!;
    } else if (arg === "--seeds" && argv[i + 1]) {
      seedCount = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--fast-seeds" && argv[i + 1]) {
      fastSeeds = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--hybrid-seeds" && argv[i + 1]) {
      hybridSeeds = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--base-seed" && argv[i + 1]) {
      baseSeed = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--max-iter" && argv[i + 1]) {
      maxIterations = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--max-ms" && argv[i + 1]) {
      maxMs = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--pairing" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val !== "cycle" && val !== "all-pairs" && val !== "all-pairs-with-mirrors") {
        throw new Error(
          `Unknown pairing "${val}". Expected: cycle | all-pairs | all-pairs-with-mirrors`,
        );
      }
      pairing = val;
    } else if (arg === "--decks" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val !== "primary" && val !== "secondary" && val !== "all") {
        throw new Error(`Unknown decks "${val}". Expected: primary | secondary | all`);
      }
      deckSet = val;
    } else if (arg === "--suite") {
      suite = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[++i]!;
    } else if (arg === "--mine-puzzles" && argv[i + 1]) {
      minePuzzlesPath = argv[++i]!;
    } else if (arg === "--json") {
      json = true;
    }
  }

  return {
    botA,
    botB,
    seedCount,
    fastSeeds,
    hybridSeeds,
    baseSeed,
    maxIterations,
    maxMs,
    pairing,
    deckSet,
    suite,
    json,
    outPath,
    minePuzzlesPath,
  };
}

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

function formatNotable(n: NotableGameSummary | null): string {
  if (!n) return "—";
  return (
    `${deckShort(n.winnerDeckId)} (P${n.winnerSlot}) def. ` +
    `${deckShort(n.winnerSlot === 0 ? n.deck1Id : n.deck0Id)} in ${n.rounds}r/${n.actions}a ` +
    `[HP ${n.winnerColonyHp}, minHP ${n.winnerMinColonyHp}, maxDeficit ${n.winnerMaxHpDeficit}, ` +
    `lethal=${n.lethalSource}:${cardLabel(n.lethalCardId)}, seed=${n.seed}]`
  );
}

function printReport(report: GauntletReport, title: string): void {
  const t = report.telemetry;
  console.log(`\n=== ${title} ===`);
  console.log(`Matchup: ${report.botAId} vs ${report.botBId} | Total Games: ${report.totalGames} (Anomalies: ${report.anomaliesCount})`);

  if (report.botAId !== report.botBId) {
    console.log(
      `  ${report.botAId}: ${report.winsA}/${t.completedGames} (${pct(report.winRateA)}) ` +
        `95% CI [${pct(report.wilson95A.lower)}, ${pct(report.wilson95A.upper)}] ` +
        `avg latency ${report.avgLatencyMsA.toFixed(2)} ms`,
    );
    console.log(
      `  ${report.botBId}: ${report.winsB}/${t.completedGames} (${pct(report.winRateB)}) ` +
        `95% CI [${pct(report.wilson95B.lower)}, ${pct(report.wilson95B.upper)}] ` +
        `avg latency ${report.avgLatencyMsB.toFixed(2)} ms`,
    );
  } else {
    console.log(`  Mirror-bot avg latency: ${report.avgLatencyMsA.toFixed(2)} ms/action`);
  }

  console.log(
    `  First-Player (P0) Win Rate: ${t.firstPlayerWins}/${t.completedGames} (${pct(t.firstPlayerWinRate)}) ` +
      `95% CI [${pct(t.firstPlayerWilson95.lower)}, ${pct(t.firstPlayerWilson95.upper)}] ` +
      `| P1 Delta-V Cell Used: ${pct(t.deltaVCellUsageRate)}`,
  );
  console.log(
    `  Game Length: rounds min=${t.rounds.min} med=${t.rounds.median} mean=${t.rounds.mean.toFixed(1)} p90=${t.rounds.p90} max=${t.rounds.max} ` +
      `| actions mean=${t.actions.mean.toFixed(1)} (min=${t.actions.min}, max=${t.actions.max})`,
  );
  console.log(
    `  Margins: avg winner HP=${t.avgWinnerColonyHp.toFixed(1)} | close(<=5HP)=${t.closeGames} (${pct(t.closeGames / Math.max(1, t.completedGames))}) ` +
      `| nail-biters(<=2HP)=${t.nailBiters} | blowouts(>=20HP)=${t.blowouts} | comebacks=${t.comebackWins} | deckouts=${t.deckedOutGames}`,
  );
  console.log(
    `  Directors: deployed=${pct(t.directorDeployRate)} (avg round ${t.avgDirectorDeployRound?.toFixed(1) ?? "—"}) ` +
      `| WR deployed=${pct(t.winRateWhenDirectorDeployed)} vs not=${pct(t.winRateWhenDirectorNotDeployed)} ` +
      `| activations/game=${t.avgDirectorActivationsPerGame.toFixed(2)}`,
  );
  console.log(
    `  Economy & Tempo: mulligan=${pct(t.mulliganRate)} (avg ${t.avgMulliganCards.toFixed(2)} cards) ` +
      `| priority claims/game=${t.avgPriorityClaimsPerGame.toFixed(2)} ` +
      `| final res avg=${t.avgFinalResources.toFixed(1)} (W:${t.avgWinnerFinalResources.toFixed(1)} / L:${t.avgLoserFinalResources.toFixed(1)}) ` +
      `| regroup skip=${pct(t.regroupResourceSkipRate)}`,
  );
  console.log(
    `  Arenas: Surface units=${t.arena.surfaceUnitsPlayed} Orbital units=${t.arena.orbitalUnitsPlayed} Events=${t.arena.eventsPlayed} ` +
      `| Attacks: Colony=${t.arena.attacksOnColony} Units=${t.arena.attacksOnUnits}`,
  );
  const lethalLine = Object.entries(t.lethalSources)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([src, count]) => `${src}=${count} (${pct(count / Math.max(1, t.completedGames))})`)
    .join(", ");
  console.log(`  Lethal Sources: ${lethalLine}`);

  if (t.deckStats.length > 0) {
    console.log("  Per-Deck Performance:");
    for (const d of t.deckStats) {
      console.log(
        `    ${deckShort(d.deckId).padEnd(12)} ${String(d.wins).padStart(3)}/${String(d.games).padEnd(3)} (${pct(d.winRate).padStart(5)}) ` +
          `CI[${pct(d.wilson95.lower)}, ${pct(d.wilson95.upper)}] ` +
          `P0:${pct(d.firstPlayerWinRate)} P1:${pct(d.secondPlayerWinRate)} ` +
          `avgR:${d.avgRounds.toFixed(1)} winHP:${d.avgWinColonyHp.toFixed(1)} dirDep:${pct(d.directorDeployRate)}`,
      );
    }
  }

  if (t.deckMatchups.length > 0) {
    console.log("  Head-to-Head Matchups:");
    for (const m of t.deckMatchups) {
      const label =
        m.deckAId === m.deckBId
          ? `${deckShort(m.deckAId)} Mirror (P0 vs P1)`
          : `${deckShort(m.deckAId)} vs ${deckShort(m.deckBId)}`;
      console.log(
        `    ${label.padEnd(28)} ${m.winsDeckA}-${m.winsDeckB} (${pct(m.winRateDeckA)}) avgR:${m.avgRounds.toFixed(1)}`,
      );
    }
  }

  // Interesting card highlights (min 5 games played in)
  const minSample = Math.max(3, Math.floor(t.completedGames * 0.05));
  const qualified = t.cardStats.filter((c) => c.gamesPlayedIn >= minSample);
  if (qualified.length > 0) {
    const topPlayedWR = qualified
      .slice()
      .sort((a, b) => b.winRateWhenPlayed - a.winRateWhenPlayed || b.gamesPlayedIn - a.gamesPlayedIn)
      .slice(0, 5);
    const botPlayedWR = qualified
      .slice()
      .sort((a, b) => a.winRateWhenPlayed - b.winRateWhenPlayed || b.gamesPlayedIn - a.gamesPlayedIn)
      .slice(0, 5);
    const topResourced = t.cardStats
      .slice()
      .sort((a, b) => b.timesResourced - a.timesResourced)
      .slice(0, 5);
    const topLethal = t.cardStats
      .filter((c) => c.lethalBlows > 0)
      .sort((a, b) => b.lethalBlows - a.lethalBlows)
      .slice(0, 5);

    console.log(`  Top Win-Rate Cards When Played (n >= ${minSample}):`);
    for (const c of topPlayedWR) {
      console.log(
        `    ${cardLabel(c.cardId).padEnd(32)} WR=${pct(c.winRateWhenPlayed)} (${c.winsWhenPlayed}/${c.gamesPlayedIn}) played=${c.timesPlayed} res=${c.timesResourced}`,
      );
    }
    console.log(`  Lowest Win-Rate Cards When Played (n >= ${minSample}):`);
    for (const c of botPlayedWR) {
      console.log(
        `    ${cardLabel(c.cardId).padEnd(32)} WR=${pct(c.winRateWhenPlayed)} (${c.winsWhenPlayed}/${c.gamesPlayedIn}) played=${c.timesPlayed} res=${c.timesResourced}`,
      );
    }
    console.log("  Most Resourced Cards:");
    for (const c of topResourced) {
      console.log(
        `    ${cardLabel(c.cardId).padEnd(32)} resourced=${c.timesResourced} played=${c.timesPlayed} mulliganed=${c.timesMulliganed}`,
      );
    }
    if (topLethal.length > 0) {
      console.log("  Top Lethal Finishers:");
      for (const c of topLethal) {
        console.log(
          `    ${cardLabel(c.cardId).padEnd(32)} lethalBlows=${c.lethalBlows} played=${c.timesPlayed}`,
        );
      }
    }
  }

  console.log("  Notable Games:");
  console.log(`    Fastest:  ${formatNotable(t.notableGames.fastest)}`);
  console.log(`    Longest:  ${formatNotable(t.notableGames.longest)}`);
  console.log(`    Closest:  ${formatNotable(t.notableGames.closest)}`);
  console.log(`    Comeback: ${formatNotable(t.notableGames.biggestComeback)}`);

  if (report.anomalies.length > 0) {
    console.log("  Anomalies:");
    for (const a of report.anomalies) {
      console.log(
        `    [seed=${a.seed}, swapped=${a.swapped}, ${deckShort(a.deck0Id)} vs ${deckShort(a.deck1Id)}] ${a.reason}`,
      );
    }
  }
}

function runFullSuite(
  format: CompiledFormat,
  decks: readonly GauntletDeckSpec[],
  args: ReturnType<typeof parseArgs>,
): Record<string, GauntletReport> {
  const random = new RandomBot();
  const greedy = new GreedyHeuristicBot();
  const hybrid = new HybridIsmctsBot();

  const fastSeeds = Array.from({ length: args.fastSeeds }, (_, i) => args.baseSeed + i);
  const hybridSeeds = Array.from({ length: args.hybridSeeds }, (_, i) => args.baseSeed + 5000 + i);
  const hybridCrossSeeds = Array.from(
    { length: Math.max(1, Math.min(2, args.hybridSeeds)) },
    (_, i) => args.baseSeed + 7000 + i,
  );

  const fastBudget = { maxIterations: 1, maxMs: 25 };
  const hybridBudget = { maxIterations: args.maxIterations, maxMs: args.maxMs };

  const results: Record<string, GauntletReport> = {};

  // 1. Same-bot deck round-robin (+ mirrors) to evaluate deck balance at each skill tier
  results["random_deck_gauntlet"] = runGauntlet({
    botA: random,
    botB: random,
    format,
    decks,
    seeds: fastSeeds,
    deckPairing: "all-pairs-with-mirrors",
    budgetA: fastBudget,
    budgetB: fastBudget,
  });

  results["greedy_deck_gauntlet"] = runGauntlet({
    botA: greedy,
    botB: greedy,
    format,
    decks,
    seeds: fastSeeds,
    deckPairing: "all-pairs-with-mirrors",
    budgetA: fastBudget,
    budgetB: fastBudget,
  });

  results["hybrid_deck_gauntlet"] = runGauntlet({
    botA: hybrid,
    botB: hybrid,
    format,
    decks,
    seeds: hybridSeeds,
    deckPairing: "all-pairs-with-mirrors",
    budgetA: hybridBudget,
    budgetB: hybridBudget,
  });

  // 2. Cross-bot paired-seed gauntlets across all ordered cross-deck pairs
  results["greedy_vs_random"] = runGauntlet({
    botA: greedy,
    botB: random,
    format,
    decks,
    seeds: fastSeeds.slice(0, Math.min(10, fastSeeds.length)),
    deckPairing: "all-pairs",
    budgetA: fastBudget,
    budgetB: fastBudget,
  });

  results["hybrid_vs_greedy"] = runGauntlet({
    botA: hybrid,
    botB: greedy,
    format,
    decks,
    seeds: hybridCrossSeeds,
    deckPairing: "all-pairs",
    budgetA: hybridBudget,
    budgetB: fastBudget,
  });

  results["hybrid_vs_random"] = runGauntlet({
    botA: hybrid,
    botB: random,
    format,
    decks,
    seeds: hybridCrossSeeds.slice(0, 1),
    deckPairing: "all-pairs",
    budgetA: hybridBudget,
    budgetB: fastBudget,
  });

  return results;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const format = compileFormat({
    formatId: ZERO_MARGIN_FORMAT.formatId,
    formatHash: ZERO_MARGIN_FORMAT.formatHash,
    rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
    cards: ZERO_MARGIN_MECH,
  });
  const selectedDecks = resolveDecks(args.deckSet);

  if (args.suite) {
    const suiteResults = runFullSuite(format, selectedDecks, args);
    if (args.outPath) {
      writeFileSync(args.outPath, `${JSON.stringify(suiteResults, null, 2)}\n`, "utf8");
    }
    if (args.json) {
      console.log(JSON.stringify(suiteResults, null, 2));
      return;
    }
    console.log("==========================================================");
    console.log(`  Karman Line — Full ${selectedDecks.length}-Deck (${args.deckSet}) × 3-Bot Gauntlet Suite`);
    console.log(`  Format: ${format.formatId} (${format.formatHash.slice(0, 12)}...)`);
    console.log("==========================================================");
    printReport(suiteResults["random_deck_gauntlet"]!, `1. Random vs Random — ${selectedDecks.length}-Deck Balance + Mirrors`);
    printReport(suiteResults["greedy_deck_gauntlet"]!, `2. Greedy vs Greedy — ${selectedDecks.length}-Deck Balance + Mirrors`);
    printReport(suiteResults["hybrid_deck_gauntlet"]!, `3. Hybrid ISMCTS vs Hybrid ISMCTS — ${selectedDecks.length}-Deck Balance + Mirrors`);
    printReport(suiteResults["greedy_vs_random"]!, "4. Bot Strength: Greedy vs Random (All Cross-Deck Pairs)");
    printReport(suiteResults["hybrid_vs_greedy"]!, "5. Bot Strength: Hybrid ISMCTS vs Greedy (All Cross-Deck Pairs)");
    printReport(suiteResults["hybrid_vs_random"]!, "6. Bot Strength: Hybrid ISMCTS vs Random (All Cross-Deck Pairs)");
    if (args.outPath) {
      console.log(`\nSaved full JSON telemetry -> ${args.outPath}`);
    }
    return;
  }

  const botA = createBot(args.botA);
  const botB = createBot(args.botB);
  const seeds = Array.from({ length: args.seedCount }, (_, i) => args.baseSeed + i);

  const report = runGauntlet({
    botA,
    botB,
    format,
    decks: selectedDecks,
    seeds,
    deckPairing: args.pairing,
    budgetA: { maxIterations: args.maxIterations, maxMs: args.maxMs },
    budgetB: { maxIterations: args.maxIterations, maxMs: args.maxMs },
    collectReplays: args.minePuzzlesPath !== null,
  });

  if (args.outPath) {
    writeFileSync(args.outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (args.minePuzzlesPath !== null && report.replays) {
    const mined: TacticalPuzzle[] = [];
    for (let i = 0; i < report.replays.length; i++) {
      const replay = report.replays[i]!;
      const candidates = minePuzzlesFromReplay(replay, format, `seed-${replay.seed}-g${i + 1}`, {
        maxPlies: 6,
        maxMsPerPly: 150,
      });
      mined.push(...candidates);
    }
    const payload = {
      formatId: format.formatId,
      formatHash: format.formatHash,
      minedAt: new Date().toISOString(),
      count: mined.length,
      puzzles: mined,
    };
    writeFileSync(args.minePuzzlesPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    if (!args.json) {
      console.log(`Mined ${mined.length} Ballistic Lock puzzle(s) -> ${args.minePuzzlesPath}`);
    }
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log("=== Karman Line Paired-Seed Gauntlet ===");
  console.log(`Format: ${format.formatId} (${format.formatHash.slice(0, 12)}...)`);
  printReport(report, `Gauntlet (${args.pairing}, ${seeds.length} seeds)`);
}

main();
