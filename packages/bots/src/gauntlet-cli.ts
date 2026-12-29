import { writeFileSync } from "node:fs";
import { STARTER_DECKS, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH } from "@game/cards";
import { compileFormat } from "@game/engine";
import { runGauntlet } from "./gauntlet.js";
import { GreedyHeuristicBot } from "./greedy-bot.js";
import { HybridIsmctsBot } from "./hybrid-bot.js";
import { RandomBot } from "./random-bot.js";
import { minePuzzlesFromReplay, type TacticalPuzzle } from "./retrogradeAnalyzer.js";
import type { BotAgent } from "./types.js";

declare const process: { argv: string[] };
declare const console: { log(...args: unknown[]): void };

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

function parseArgs(argv: string[]): {
  botA: string;
  botB: string;
  seedCount: number;
  baseSeed: number;
  maxIterations: number;
  maxMs: number;
  json: boolean;
  minePuzzlesPath: string | null;
} {
  let botA = "hybrid";
  let botB = "greedy";
  let seedCount = 10;
  let baseSeed = 1001;
  let maxIterations = 48;
  let maxMs = 50;
  let json = false;
  let minePuzzlesPath: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--bot-a" && argv[i + 1]) {
      botA = argv[++i]!;
    } else if (arg === "--bot-b" && argv[i + 1]) {
      botB = argv[++i]!;
    } else if (arg === "--seeds" && argv[i + 1]) {
      seedCount = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--base-seed" && argv[i + 1]) {
      baseSeed = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--max-iter" && argv[i + 1]) {
      maxIterations = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--max-ms" && argv[i + 1]) {
      maxMs = Number.parseInt(argv[++i]!, 10);
    } else if (arg === "--mine-puzzles" && argv[i + 1]) {
      minePuzzlesPath = argv[++i]!;
    } else if (arg === "--json") {
      json = true;
    }
  }

  return { botA, botB, seedCount, baseSeed, maxIterations, maxMs, json, minePuzzlesPath };
}

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const format = compileFormat({
    formatId: ZERO_MARGIN_FORMAT.formatId,
    formatHash: ZERO_MARGIN_FORMAT.formatHash,
    rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
    cards: ZERO_MARGIN_MECH,
  });

  const botA = createBot(args.botA);
  const botB = createBot(args.botB);
  const seeds = Array.from({ length: args.seedCount }, (_, i) => args.baseSeed + i);

  const report = runGauntlet({
    botA,
    botB,
    format,
    decks: STARTER_DECKS,
    seeds,
    budgetA: { maxIterations: args.maxIterations, maxMs: args.maxMs },
    budgetB: { maxIterations: args.maxIterations, maxMs: args.maxMs },
    collectReplays: args.minePuzzlesPath !== null,
  });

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
  console.log(`Matchup: ${report.botAId} vs ${report.botBId}`);
  console.log(`Paired Seeds: ${seeds.length} (${report.totalGames} games total)`);
  console.log("");
  console.log(
    `  ${report.botAId}: ${report.winsA}/${report.totalGames} (${pct(report.winRateA)}) ` +
      `95% Wilson CI [${pct(report.wilson95A.lower)}, ${pct(report.wilson95A.upper)}] ` +
      `avg latency ${report.avgLatencyMsA.toFixed(2)} ms`,
  );
  console.log(
    `  ${report.botBId}: ${report.winsB}/${report.totalGames} (${pct(report.winRateB)}) ` +
      `95% Wilson CI [${pct(report.wilson95B.lower)}, ${pct(report.wilson95B.upper)}] ` +
      `avg latency ${report.avgLatencyMsB.toFixed(2)} ms`,
  );
  console.log(`  Anomalies: ${report.anomaliesCount}`);
  if (report.anomalies.length > 0) {
    for (const a of report.anomalies) {
      console.log(`    [seed=${a.seed}, swapped=${a.swapped}] ${a.reason}`);
    }
  }
}

main();

