import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CardMeta, DeckableCardMech } from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const setDir = path.resolve(__dirname, "../../sets/zero-margin-v0.1.0-draft");
const outDir = path.join(repoRoot, "assets/generated");

interface ArtStyleConfig {
  setId: string;
  outputConfig: {
    aspectRatio: "4:3" | "16:9" | "1:1";
    width: number;
    height: number;
    format: "webp";
    quality: number;
  };
  globalPrefix: string;
  negativePrompt: string;
  batchOrder: string[];
  arenaFraming: Record<string, string>;
  polities: Record<
    string,
    {
      label: string;
      doctrine: string | null;
      palette: string[];
      factionStyle: string;
    }
  >;
}

interface CliFlags {
  only: Set<string> | null;
  force: boolean;
  dryRun: boolean;
  model: string;
}

function parseFlags(argv: string[]): CliFlags {
  let only: Set<string> | null = null;
  let force = false;
  let dryRun = false;
  let model = process.env.NANO_BANANA_MODEL ?? "gemini-2.5-flash-image";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--force") {
      force = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--only" && argv[i + 1]) {
      only = new Set(
        argv[i + 1]!
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      );
      i++;
    } else if (arg?.startsWith("--only=")) {
      only = new Set(
        arg
          .slice("--only=".length)
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      );
    } else if (arg === "--model" && argv[i + 1]) {
      model = argv[i + 1]!;
      i++;
    }
  }
  return { only, force, dryRun, model };
}

function getBatchBucket(mech: DeckableCardMech, meta: CardMeta): string {
  if (mech.cardType === "COLONY") return "COL";
  if (mech.cardType === "DIRECTOR") return "DIR";
  return meta.draftTier ?? "COMMON";
}

function composePrompt(style: ArtStyleConfig, mech: DeckableCardMech, meta: CardMeta): string {
  const polity = style.polities[meta.polity];
  const factionStyle = polity ? polity.factionStyle : "";
  const arenaKey =
    mech.cardType === "UNIT" || mech.cardType === "DIRECTOR" ? mech.arena : mech.cardType;
  const arenaFraming = style.arenaFraming[arenaKey] ?? "";
  const cardArtPrompt = meta.artPrompt ?? `${meta.name}. ${meta.flavorText}`;
  return [
    style.globalPrefix,
    factionStyle,
    arenaFraming,
    cardArtPrompt,
    `Avoid: ${style.negativePrompt}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

async function generateViaGeminiApi(
  apiKey: string,
  model: string,
  prompt: string,
  aspectRatio: string,
): Promise<{ bytes: Buffer; mimeType: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: { aspectRatio },
      },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Gemini Image API HTTP ${resp.status}: ${errText.slice(0, 300)}`);
  }

  const data = (await resp.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
      };
    }>;
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const imgPart = parts.find((p) => p.inlineData?.data);
  if (!imgPart?.inlineData?.data) {
    throw new Error("Gemini Image API returned no inline image data");
  }
  return {
    bytes: Buffer.from(imgPart.inlineData.data, "base64"),
    mimeType: imgPart.inlineData.mimeType ?? "image/png",
  };
}

function saveAsWebp4x3(rawBytes: Buffer, dstPath: string, width: number, height: number, quality: number): void {
  const tmpRaw = `${dstPath}.raw.tmp`;
  writeFileSync(tmpRaw, rawBytes);
  try {
    execFileSync("python3", [
      "-c",
      `from PIL import Image, ImageOps; import sys
im = Image.open(sys.argv[1]).convert("RGB")
im = ImageOps.fit(im, (int(sys.argv[3]), int(sys.argv[4])), Image.Resampling.LANCZOS)
im.save(sys.argv[2], "WEBP", quality=int(sys.argv[5]), method=6)`,
      tmpRaw,
      dstPath,
      String(width),
      String(height),
      String(quality),
    ]);
  } finally {
    if (existsSync(tmpRaw)) {
      execFileSync("rm", ["-f", tmpRaw]);
    }
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const style = JSON.parse(readFileSync(path.join(setDir, "art-style.json"), "utf8")) as ArtStyleConfig;
  const mechList = JSON.parse(readFileSync(path.join(setDir, "cards.mech.json"), "utf8")) as DeckableCardMech[];
  const metaList = JSON.parse(readFileSync(path.join(setDir, "cards.meta.json"), "utf8")) as CardMeta[];

  const mechById = new Map(mechList.map((c) => [c.id, c]));
  const orderRank = new Map(style.batchOrder.map((k, idx) => [k, idx]));

  const sortedMeta = [...metaList].sort((a, b) => {
    const ma = mechById.get(a.id)!;
    const mb = mechById.get(b.id)!;
    const ra = orderRank.get(getBatchBucket(ma, a)) ?? 99;
    const rb = orderRank.get(getBatchBucket(mb, b)) ?? 99;
    if (ra !== rb) return ra - rb;
    return a.id.localeCompare(b.id);
  });

  mkdirSync(outDir, { recursive: true });

  const targets: Array<{ mech: DeckableCardMech; meta: CardMeta; dst: string; prompt: string }> = [];
  let skippedExisting = 0;

  for (const meta of sortedMeta) {
    const mech = mechById.get(meta.id);
    if (!mech) continue;
    if (flags.only && !flags.only.has(meta.id.toUpperCase())) continue;

    const dst = path.join(outDir, `${meta.id}.webp`);
    const alreadyExists = existsSync(dst);
    // Default run skips existing files; --only or --force regenerates targeted cards
    if (alreadyExists && !flags.force && !flags.only) {
      skippedExisting++;
      continue;
    }

    targets.push({
      mech,
      meta,
      dst,
      prompt: composePrompt(style, mech, meta),
    });
  }

  console.log(
    `[generate-art] aspectRatio=${style.outputConfig.aspectRatio} (${style.outputConfig.width}x${style.outputConfig.height}) | queued=${targets.length} | skippedExisting=${skippedExisting}`,
  );

  if (flags.dryRun) {
    for (const t of targets.slice(0, 10)) {
      console.log(`  [DRY-RUN] ${t.meta.id} (${t.meta.name}) -> ${path.relative(repoRoot, t.dst)}`);
      console.log(`            prompt: ${t.prompt.slice(0, 160)}...`);
    }
    if (targets.length > 10) {
      console.log(`  ... and ${targets.length - 10} more card(s).`);
    }
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is required to run generate-art without --dry-run");
  }

  let generated = 0;
  for (const t of targets) {
    console.log(`[generate-art] Generating ${t.meta.id} (${t.meta.name}) at ${style.outputConfig.aspectRatio}...`);
    const { bytes } = await generateViaGeminiApi(
      apiKey,
      flags.model,
      t.prompt,
      style.outputConfig.aspectRatio,
    );
    saveAsWebp4x3(
      bytes,
      t.dst,
      style.outputConfig.width,
      style.outputConfig.height,
      style.outputConfig.quality,
    );
    t.meta.artAsset = `assets/generated/${t.meta.id}.webp`;
    generated++;
  }

  if (generated > 0) {
    writeFileSync(path.join(setDir, "cards.meta.json"), `${JSON.stringify(metaList, null, 2)}\n`);
    console.log(`[generate-art] Updated cards.meta.json (${generated} card(s) generated). Run pnpm --filter @game/cards run verify to sync generated-data.ts.`);
  }
}

main().catch((err) => {
  console.error("[generate-art] ERROR:", err);
  process.exit(1);
});
