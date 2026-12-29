import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH } from "@game/cards";
import { compileFormat, type PlayerObservation } from "@game/engine";
import { proveBallisticLock } from "./ballisticLockProver.js";

export interface CuratedPuzzleEntry {
  id: string;
  title: string;
  description: string;
  maxActions: number;
  expectedBallisticLock: boolean;
  observation: PlayerObservation;
}

export interface CuratedPuzzleSuite {
  formatId: string;
  formatHash: string;
  puzzles: CuratedPuzzleEntry[];
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const puzzlePath = resolve(here, "puzzles/zero-margin-puzzles.json");
  const raw = readFileSync(puzzlePath, "utf8");
  const suite = JSON.parse(raw) as CuratedPuzzleSuite;

  const format = compileFormat({
    formatId: ZERO_MARGIN_FORMAT.formatId,
    formatHash: ZERO_MARGIN_FORMAT.formatHash,
    rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
    cards: ZERO_MARGIN_MECH,
  });

  if (suite.formatHash !== format.formatHash) {
    console.error(
      `FAIL: Puzzle suite formatHash mismatch!\n  Expected: ${format.formatHash}\n  Found:    ${suite.formatHash}`,
    );
    process.exit(1);
  }

  console.log(`=== Karman Line Ballistic Lock Puzzle Verifier ===`);
  console.log(`Format: ${format.formatId} (${format.formatHash.slice(0, 12)}...)`);
  console.log(`Puzzles: ${suite.puzzles.length}\n`);

  let failures = 0;

  for (const puzzle of suite.puzzles) {
    if (puzzle.observation.formatHash !== format.formatHash) {
      console.error(`  [FAIL] ${puzzle.id}: observation.formatHash mismatch`);
      failures += 1;
      continue;
    }

    const t0 = performance.now();
    const result = proveBallisticLock(puzzle.observation, format, {
      maxPlies: Math.max(6, puzzle.maxActions),
      maxMs: 2000,
    });
    const dt = performance.now() - t0;

    const pass =
      result.isBallisticLock === puzzle.expectedBallisticLock &&
      (!puzzle.expectedBallisticLock || (!result.timedOut && result.winningLine.length > 0));

    const tag = pass ? "PASS" : "FAIL";
    const mode = puzzle.expectedBallisticLock ? "LOCK" : "REFUTABLE";
    console.log(
      `  [${tag}] ${puzzle.id} (${mode}) — isBallisticLock=${result.isBallisticLock}, ` +
        `lineLen=${result.winningLine.length}, nodes=${result.nodesSearched}, ` +
        `timedOut=${result.timedOut}, ${dt.toFixed(1)} ms`,
    );

    if (!pass) {
      failures += 1;
    }
  }

  console.log("");
  if (failures > 0) {
    console.error(`Verification FAILED (${failures} failure(s)).`);
    process.exit(1);
  }
  console.log(`All ${suite.puzzles.length} puzzle fixtures verified cleanly.`);
}

main();
