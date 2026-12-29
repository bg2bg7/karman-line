#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import type { CardFull } from "@game/cards";
import { exportPrintPdf, exportTtsSpriteSheet, type PrintPageSize } from "./index.js";

interface CliArgs {
  format: "pdf" | "tts";
  out: string;
  input?: string;
  pageSize: PrintPageSize;
  help: boolean;
}

const DEFAULT_CARD_DB_CANDIDATES = [
  "packages/cards/data/cards.full.json",
  "packages/cards/dist/cards.full.json",
  "dist/cards.full.json",
  "../cards/data/cards.full.json",
  "../cards/dist/cards.full.json",
];

function parseArgs(argv: readonly string[]): CliArgs {
  let format: "pdf" | "tts" = "pdf";
  let out = "";
  let input: string | undefined;
  let pageSize: PrintPageSize = "A4";
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--format" || arg === "-f") {
      const val = argv[++i];
      if (val !== "pdf" && val !== "tts") {
        throw new Error(`Invalid --format "${val ?? ""}". Expected "pdf" or "tts".`);
      }
      format = val;
    } else if (arg === "--out" || arg === "-o") {
      const val = argv[++i];
      if (!val) {
        throw new Error("Missing value for --out.");
      }
      out = val;
    } else if (arg === "--input" || arg === "-i") {
      const val = argv[++i];
      if (!val) {
        throw new Error("Missing value for --input.");
      }
      input = val;
    } else if (arg === "--page-size") {
      const val = argv[++i];
      if (val !== "A4" && val !== "Letter") {
        throw new Error(`Invalid --page-size "${val ?? ""}". Expected "A4" or "Letter".`);
      }
      pageSize = val;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!out) {
    out = format === "pdf" ? "./out/karman-line-print.pdf" : "./out/karman-line-tts.png";
  }

  const parsed: CliArgs = { format, out, pageSize, help };
  if (input !== undefined) {
    parsed.input = input;
  }
  return parsed;
}

function loadCardsFromJson(filePath: string): CardFull[] {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (Array.isArray(parsed)) {
    return parsed as CardFull[];
  }
  if (
    parsed !== null &&
    typeof parsed === "object" &&
    "cards" in parsed &&
    Array.isArray((parsed as { cards: unknown }).cards)
  ) {
    return (parsed as { cards: CardFull[] }).cards;
  }
  throw new Error(`Expected an array of cards or { cards: [...] } in ${filePath}`);
}

function resolveCards(inputPath?: string): CardFull[] {
  if (inputPath) {
    const resolved = path.resolve(inputPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Card input file not found: ${resolved}`);
    }
    return loadCardsFromJson(resolved);
  }

  for (const candidate of DEFAULT_CARD_DB_CANDIDATES) {
    const resolved = path.resolve(candidate);
    if (fs.existsSync(resolved)) {
      return loadCardsFromJson(resolved);
    }
  }

  throw new Error(
    `Could not locate cards.full.json. Pass --input <path/to/cards.full.json> explicitly.`,
  );
}

function printUsage(): void {
  console.log(`Usage: karman-print-export --format <pdf|tts> --out <path> [--input <cards.json>] [--page-size A4|Letter]

Options:
  -f, --format     Export format: "pdf" (9-up 300-DPI sheet with crop marks) or "tts" (10x7 PNG sprite sheet)
  -o, --out        Output file path
  -i, --input      Path to cards.full.json (auto-detected if omitted)
      --page-size  PDF paper size: "A4" (default) or "Letter"
  -h, --help       Show this help message`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const cards = resolveCards(args.input);
  if (args.format === "pdf") {
    await exportPrintPdf(cards, args.out, { pageSize: args.pageSize });
    console.log(`Exported ${cards.length} cards to print PDF: ${path.resolve(args.out)}`);
  } else {
    await exportTtsSpriteSheet(cards, args.out);
    console.log(`Exported ${cards.length} cards to TTS sprite sheet: ${path.resolve(args.out)}`);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`print-export error: ${message}`);
  process.exitCode = 1;
});
