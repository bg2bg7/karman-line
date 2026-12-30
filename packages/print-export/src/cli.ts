#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ZERO_MARGIN_FULL, type CardFull } from "@game/cards";
import {
  buildPlaysetCards,
  buildSampleProofCards,
  exportPrintPdf,
  exportTtsSpriteSheet,
  type DirectorExportMode,
  type PrintPageSize,
  type PrintPreset,
} from "./index.js";

interface CliArgs {
  format: "pdf" | "tts";
  out: string;
  input?: string;
  pageSize: PrintPageSize;
  preset: PrintPreset;
  directorMode: DirectorExportMode;
  artDir?: string;
  help: boolean;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let format: "pdf" | "tts" = "pdf";
  let out = "";
  let input: string | undefined;
  let pageSize: PrintPageSize = "Letter";
  let preset: PrintPreset = "playset";
  let directorMode: DirectorExportMode = "both";
  let artDir: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    } else if (arg === "--help" || arg === "-h") {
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
    } else if (arg === "--preset") {
      const val = argv[++i];
      if (val !== "playset" && val !== "singles" && val !== "sample") {
        throw new Error(
          `Invalid --preset "${val ?? ""}". Expected "playset", "singles", or "sample".`,
        );
      }
      preset = val;
    } else if (arg === "--director-mode") {
      const val = argv[++i];
      if (val !== "both" && val !== "command" && val !== "deployed") {
        throw new Error(
          `Invalid --director-mode "${val ?? ""}". Expected "both", "command", or "deployed".`,
        );
      }
      directorMode = val;
    } else if (arg === "--art-dir") {
      const val = argv[++i];
      if (!val) {
        throw new Error("Missing value for --art-dir.");
      }
      artDir = val;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!out) {
    if (format === "pdf") {
      out = `./out/karman-line-${preset}-${pageSize.toLowerCase()}.pdf`;
    } else {
      out = `./out/karman-line-${preset}-tts.png`;
    }
  }

  const parsed: CliArgs = { format, out, pageSize, preset, directorMode, help };
  if (input !== undefined) parsed.input = input;
  if (artDir !== undefined) parsed.artDir = artDir;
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

function resolveCards(inputPath: string | undefined, preset: PrintPreset): CardFull[] {
  const baseCards: readonly CardFull[] = inputPath
    ? loadCardsFromJson(path.resolve(inputPath))
    : ZERO_MARGIN_FULL;

  if (preset === "playset") return buildPlaysetCards(baseCards);
  if (preset === "sample") return buildSampleProofCards(baseCards);
  return [...baseCards];
}

function printUsage(): void {
  console.log(`Usage: karman-print-export [options]

Options:
  -f, --format         Export format: "pdf" (9-up 300-DPI sheet with crop marks) or "tts" (10x7 PNG sprite)
      --preset         Card bundle: "playset" (default: 1x full playset = 360 faces / 40 pages),
                       "sample" (2-page 18-face proof of concept), or "singles" (1x of every card)
      --page-size      PDF paper size: "Letter" (default, US 8.5x11") or "A4"
      --director-mode  Director faces: "both" (default: Command front + Deployed back), "command", or "deployed"
  -o, --out            Output file path
  -i, --input          Optional path to custom cards.full.json (defaults to built-in Zero Margin set)
      --art-dir        Optional root directory containing assets/generated/*.webp (auto-detected)
  -h, --help           Show this help message`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const cards = resolveCards(args.input, args.preset);
  const artBaseUrl = args.artDir
    ? `${pathToFileURL(path.resolve(args.artDir)).href.replace(/\/?$/, "/")}`
    : undefined;

  if (args.format === "pdf") {
    const result = await exportPrintPdf(cards, args.out, {
      pageSize: args.pageSize,
      directorMode: args.directorMode,
      ...(artBaseUrl !== undefined ? { artBaseUrl } : {}),
    });
    console.log(
      `Exported ${result.faces} card faces across ${result.pages} ${args.pageSize} page(s) [${args.preset}] -> ${path.resolve(args.out)}`,
    );
  } else {
    await exportTtsSpriteSheet(cards, args.out, {
      directorMode: args.directorMode,
      ...(artBaseUrl !== undefined ? { artBaseUrl } : {}),
    });
    console.log(
      `Exported ${cards.length} cards [${args.preset}] to TTS sprite sheet -> ${path.resolve(args.out)}`,
    );
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`print-export error: ${message}`);
  process.exitCode = 1;
});
