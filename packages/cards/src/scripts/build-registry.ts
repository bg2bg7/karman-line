import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { canonicalize, computeFormatHash, computeMechHash } from "../jcs.js";
import {
  CardMetaSchema,
  DeckableCardMechSchema,
  DeckListSchema,
  FormatManifestSchema,
  SetManifestSchema,
} from "../schema.js";
import type {
  CardFull,
  CardMeta,
  DeckableCardMech,
  DeckList,
  FormatManifest,
  RegistryIndex,
  SetManifest,
} from "../types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PKG_ROOT = resolve(__dirname, "..", "..");
const SETS_DIR = join(PKG_ROOT, "sets");
const FORMATS_DIR = join(PKG_ROOT, "formats");

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export function buildRegistry(outDir: string): RegistryIndex {
  const absOut = resolve(outDir);
  rmSync(absOut, { recursive: true, force: true });
  mkdirSync(join(absOut, "sets"), { recursive: true });
  mkdirSync(join(absOut, "formats"), { recursive: true });
  mkdirSync(join(absOut, "by-hash"), { recursive: true });

  const setIds = readdirSync(SETS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const sets: SetManifest[] = [];

  for (const setId of setIds) {
    const setDir = join(SETS_DIR, setId);
    const mech = z
      .array(DeckableCardMechSchema)
      .parse(readJson(join(setDir, "cards.mech.json"))) as DeckableCardMech[];
    const meta = z
      .array(CardMetaSchema)
      .parse(readJson(join(setDir, "cards.meta.json"))) as CardMeta[];
    const manifest = SetManifestSchema.parse(
      readJson(join(setDir, "manifest.json")),
    ) as SetManifest;

    const mechHash = computeMechHash(mech);
    if (manifest.mechHash !== mechHash) {
      throw new Error(
        `[${setId}] manifest.mechHash (${manifest.mechHash}) !== computed (${mechHash}). Run verify first.`,
      );
    }

    const metaById = new Map<string, CardMeta>();
    for (const m of meta) metaById.set(m.id, m);

    const full: CardFull[] = mech.map((card) => {
      const cardMeta = metaById.get(card.id);
      if (!cardMeta) {
        throw new Error(`[${setId}] Missing metadata for card ${card.id}`);
      }
      return { ...card, ...cardMeta };
    });

    const outSetDir = join(absOut, "sets", setId);
    mkdirSync(outSetDir, { recursive: true });

    const canonicalMech = canonicalize(mech);
    writeFileSync(join(outSetDir, "manifest.json"), canonicalize(manifest) + "\n", "utf8");
    // Write exact canonical JCS bytes (no trailing newline) so sha256(bytes) === mechHash
    writeFileSync(join(outSetDir, "cards.mech.json"), canonicalMech, "utf8");
    writeFileSync(join(outSetDir, "cards.full.json"), canonicalize(full) + "\n", "utf8");
    writeFileSync(join(absOut, "by-hash", `${mechHash}.mech.json`), canonicalMech, "utf8");

    const starterDecksPath = join(setDir, "starter-decks.json");
    if (existsSync(starterDecksPath)) {
      const decks = z.array(DeckListSchema).parse(readJson(starterDecksPath)) as DeckList[];
      writeFileSync(join(outSetDir, "starter-decks.json"), canonicalize(decks) + "\n", "utf8");
    }

    sets.push(manifest);
  }

  const formatFiles = readdirSync(FORMATS_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const formats: FormatManifest[] = [];

  for (const file of formatFiles) {
    const format = FormatManifestSchema.parse(
      readJson(join(FORMATS_DIR, file)),
    ) as FormatManifest;
    const expectedHash = computeFormatHash(format.rulesFlags, format.setMechHashes);
    if (format.formatHash !== expectedHash) {
      throw new Error(
        `[${format.formatId}] formatHash (${format.formatHash}) !== computed (${expectedHash}). Run verify first.`,
      );
    }
    writeFileSync(
      join(absOut, "formats", `${format.formatId}.json`),
      canonicalize(format) + "\n",
      "utf8",
    );
    formats.push(format);
  }

  if (sets.length === 0 || formats.length === 0) {
    throw new Error("Registry must contain at least one set and one format");
  }

  const index: RegistryIndex = {
    apiVersion: "v1",
    sets,
    formats,
    latestSetId: sets[sets.length - 1]!.setId,
    latestFormatId: formats[formats.length - 1]!.formatId,
  };

  writeFileSync(join(absOut, "index.json"), canonicalize(index) + "\n", "utf8");
  return index;
}

function parseOutArg(argv: readonly string[]): string {
  const idx = argv.indexOf("--out");
  if (idx !== -1) {
    const next = argv[idx + 1];
    if (!next) {
      throw new Error("--out flag requires a directory path");
    }
    return resolve(process.cwd(), next);
  }
  return join(PKG_ROOT, "dist", "api", "v1");
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(__filename);

if (isEntrypoint) {
  const outDir = parseOutArg(process.argv.slice(2));
  const index = buildRegistry(outDir);
  console.log(
    `[build-registry] Built ${index.sets.length} set(s) and ${index.formats.length} format(s) into ${outDir}`,
  );
}
