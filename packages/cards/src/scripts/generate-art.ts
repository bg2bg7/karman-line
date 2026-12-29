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

const TARGET_ASPECT_RATIO = 4 / 3;
const ASPECT_RATIO_TOLERANCE = 0.05; // ~1.283 – 1.383

interface ImageDimensions {
  width: number;
  height: number;
}

function isWithin4x3Tolerance(width: number, height: number): boolean {
  if (width <= 0 || height <= 0) return false;
  return Math.abs(width / height - TARGET_ASPECT_RATIO) <= ASPECT_RATIO_TOLERANCE;
}

/**
 * Pure-Node pixel dimension reader supporting WebP (VP8, VP8L, VP8X), PNG, and JPEG.
 * Falls back to Python PIL only if an uncommon encoding is encountered.
 */
function readImageDimensionsFromBuffer(buf: Buffer): ImageDimensions | null {
  // WebP: "RIFF" .... "WEBP"
  if (
    buf.length >= 30 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16)) + 1;
      const height = (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16)) + 1;
      return { width, height };
    }
    if (chunk === "VP8 " && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { width, height };
    }
    if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { width, height };
    }
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }

  // JPEG: FF D8 ... SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1]!;
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset + 2);
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 9 <= buf.length) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        };
      }
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  return null;
}

function readImageDimensions(fileOrBytes: string | Buffer): ImageDimensions {
  const buf = typeof fileOrBytes === "string" ? readFileSync(fileOrBytes) : fileOrBytes;
  const parsed = readImageDimensionsFromBuffer(buf);
  if (parsed) return parsed;

  // Fallback via PIL for uncommon headers
  const tmpPath = typeof fileOrBytes === "string" ? fileOrBytes : path.join(outDir, ".probe.tmp");
  if (typeof fileOrBytes !== "string") {
    writeFileSync(tmpPath, buf);
  }
  try {
    const out = execFileSync(
      "python3",
      ["-c", "from PIL import Image; import sys; im=Image.open(sys.argv[1]); print(f'{im.width}x{im.height}')", tmpPath],
      { encoding: "utf8" },
    ).trim();
    const [wStr, hStr] = out.split("x");
    return { width: Number(wStr), height: Number(hStr) };
  } finally {
    if (typeof fileOrBytes !== "string" && existsSync(tmpPath)) {
      execFileSync("rm", ["-f", tmpPath]);
    }
  }
}

async function generateViaGeminiApi(
  apiKey: string,
  model: string,
  prompt: string,
  aspectRatio: "4:3",
): Promise<{ bytes: Buffer; mimeType: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: {
          aspectRatio,
          imageSize: "1K",
        },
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

type QueueReason = "missing" | "wrong-ratio" | "forced";

interface QueuedTarget {
  mech: DeckableCardMech;
  meta: CardMeta;
  dst: string;
  prompt: string;
  reason: QueueReason;
  existingDims?: ImageDimensions;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const style = JSON.parse(readFileSync(path.join(setDir, "art-style.json"), "utf8")) as ArtStyleConfig;
  if (style.outputConfig.aspectRatio !== "4:3") {
    throw new Error(
      `art-style.json outputConfig.aspectRatio must be "4:3" (found "${style.outputConfig.aspectRatio}")`,
    );
  }
  const aspectRatio = "4:3" as const;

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

  const targets: QueuedTarget[] = [];
  let skippedValid4x3 = 0;
  let queuedWrongRatio = 0;
  let queuedMissing = 0;
  let queuedForced = 0;

  for (const meta of sortedMeta) {
    const mech = mechById.get(meta.id);
    if (!mech) continue;
    if (flags.only && !flags.only.has(meta.id.toUpperCase())) continue;

    const dst = path.join(outDir, `${meta.id}.webp`);
    const alreadyExists = existsSync(dst);

    if (!alreadyExists) {
      queuedMissing++;
      targets.push({
        mech,
        meta,
        dst,
        prompt: composePrompt(style, mech, meta),
        reason: "missing",
      });
      continue;
    }

    const existingDims = readImageDimensions(dst);
    const valid4x3 = isWithin4x3Tolerance(existingDims.width, existingDims.height);

    if (!valid4x3) {
      // Auto-detect wrong aspect ratio (e.g. 16:9 ~1.78) and queue for 4:3 replacement
      queuedWrongRatio++;
      targets.push({
        mech,
        meta,
        dst,
        prompt: composePrompt(style, mech, meta),
        reason: "wrong-ratio",
        existingDims,
      });
      continue;
    }

    if (flags.force || flags.only) {
      queuedForced++;
      targets.push({
        mech,
        meta,
        dst,
        prompt: composePrompt(style, mech, meta),
        reason: "forced",
        existingDims,
      });
      continue;
    }

    skippedValid4x3++;
  }

  console.log(
    `[generate-art] aspectRatio=${aspectRatio} (1K -> ${style.outputConfig.width}x${style.outputConfig.height}, tolerance=±${ASPECT_RATIO_TOLERANCE})`,
  );
  console.log(
    `[generate-art] valid 4:3 (skipped): ${skippedValid4x3} | 16:9 / wrong-ratio (queued to replace): ${queuedWrongRatio} | missing (queued to generate): ${queuedMissing}${queuedForced > 0 ? ` | forced valid 4:3: ${queuedForced}` : ""} | total queued: ${targets.length}`,
  );

  if (flags.dryRun) {
    for (const t of targets.slice(0, 12)) {
      const status =
        t.reason === "missing"
          ? "MISSING"
          : t.existingDims
            ? `${t.existingDims.width}x${t.existingDims.height} (ratio ${(t.existingDims.width / t.existingDims.height).toFixed(3)}) -> REPLACE`
            : t.reason.toUpperCase();
      console.log(`  [DRY-RUN] ${t.meta.id} (${t.meta.name}) [${status}] -> ${path.relative(repoRoot, t.dst)}`);
    }
    if (targets.length > 12) {
      console.log(`  ... and ${targets.length - 12} more card(s).`);
    }
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is required to run generate-art without --dry-run");
  }

  let generated = 0;
  for (const t of targets) {
    console.log(
      `[generate-art] Generating ${t.meta.id} (${t.meta.name}) [${t.reason}] at ${aspectRatio} (1K)...`,
    );
    const { bytes } = await generateViaGeminiApi(apiKey, flags.model, t.prompt, aspectRatio);

    // Fail-fast check on the very first generated image in a batch run before burning quota
    if (generated === 0) {
      const rawDims = readImageDimensions(bytes);
      const rawRatio = rawDims.width / rawDims.height;
      if (!isWithin4x3Tolerance(rawDims.width, rawDims.height)) {
        throw new Error(
          `[FAIL-FAST] First generated image for ${t.meta.id} returned non-4:3 dimensions ${rawDims.width}x${rawDims.height} (ratio ${rawRatio.toFixed(3)}, expected ${TARGET_ASPECT_RATIO.toFixed(3)} ± ${ASPECT_RATIO_TOLERANCE}). Aborting batch immediately to preserve quota.`,
        );
      }
      console.log(
        `[generate-art] Fail-fast 4:3 check PASSED on ${t.meta.id}: raw output ${rawDims.width}x${rawDims.height} (ratio ${rawRatio.toFixed(3)}).`,
      );
    }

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
    console.log(
      `[generate-art] Updated cards.meta.json (${generated} card(s) generated). Run pnpm --filter @game/cards run verify to sync generated-data.ts.`,
    );
  }
}

main().catch((err) => {
  console.error("[generate-art] ERROR:", err);
  process.exit(1);
});
