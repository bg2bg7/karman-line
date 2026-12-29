import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(__dirname, "../../../packages/print-export/package.json"));
const { chromium } = require("playwright");
const distDir = path.resolve(__dirname, "../dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`[Gate 5 Smoke FAIL] ${msg}`);
  }
}

async function run() {
  // 1. Verify static API artifacts in apps/web/dist/api/v1/
  const indexJsonPath = path.join(distDir, "api/v1/index.json");
  assert(existsSync(indexJsonPath), `Missing ${indexJsonPath}`);
  const registryIndex = JSON.parse(readFileSync(indexJsonPath, "utf8"));
  assert(registryIndex.sets?.length >= 1, "Registry index has no sets");

  const setManifest = registryIndex.sets[0];
  assert(setManifest.cardCount === 120, `Expected 120 cards, got ${setManifest.cardCount}`);
  const byHashPath = path.join(distDir, `api/v1/by-hash/${setManifest.mechHash}.mech.json`);
  assert(existsSync(byHashPath), `Missing ${byHashPath}`);
  const rawMechBytes = readFileSync(byHashPath);
  const actualHash = createHash("sha256").update(rawMechBytes).digest("hex");
  assert(actualHash === setManifest.mechHash, `by-hash SHA-256 mismatch: ${actualHash} !== ${setManifest.mechHash}`);
  console.log(`[Gate 5] Verified static API artifacts: index.json + by-hash/${setManifest.mechHash.slice(0, 12)}... (120 cards)`);

  // 2. Serve apps/web/dist on ephemeral port
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    let filePath = path.join(distDir, urlPath === "/" ? "index.html" : urlPath);
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      // SPA fallback
      filePath = path.join(distDir, "index.html");
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(readFileSync(filePath));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const executablePath = existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined;
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 3. Check /cards renders all 120 procedurally generated SVG cards
    await page.goto(`${baseUrl}/cards`, { waitUntil: "networkidle" });
    await page.waitForSelector("svg", { timeout: 10000 });
    const cardSvgCount = await page.locator('svg[viewBox="0 0 252 352"]').count();
    assert(cardSvgCount === 120, `Expected 120 rendered card SVGs on /cards, found ${cardSvgCount}`);
    console.log(`[Gate 5] Verified /cards renders all ${cardSvgCount} procedurally generated SVG cards`);

    // 4. Check /rules and /decks mount cleanly
    await page.goto(`${baseUrl}/rules`, { waitUntil: "networkidle" });
    const rulesHeading = await page.locator("h1, h2").first().textContent();
    assert(Boolean(rulesHeading && rulesHeading.trim().length > 0), "/rules did not render heading");
    await page.goto(`${baseUrl}/decks`, { waitUntil: "networkidle" });
    const decksHeading = await page.locator("h1, h2").first().textContent();
    assert(Boolean(decksHeading && decksHeading.trim().length > 0), "/decks did not render heading");
    console.log(`[Gate 5] Verified /rules and /decks mount cleanly`);

    // 5. Mount /play and play 1 full human-vs-Web-Worker-bot round
    await page.goto(`${baseUrl}/play`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="play-table"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="legal-action-btn"]', { timeout: 10000 });

    let actionsTaken = 0;
    let reachedRound2 = false;
    const maxSteps = 60;

    for (let step = 0; step < maxSteps; step++) {
      const roundText = (await page.locator('[data-testid="round-indicator"]').textContent()) || "";
      const phaseText = (await page.locator('[data-testid="phase-indicator"]').textContent()) || "";
      const roundMatch = roundText.match(/(\d+)/);
      const roundNum = roundMatch ? Number(roundMatch[1]) : 0;

      if (roundNum >= 2 || phaseText.includes("GAME_OVER")) {
        reachedRound2 = true;
        break;
      }

      // Wait briefly if bot is thinking (no enabled legal-action-btn yet)
      const btns = page.locator('[data-testid="legal-action-btn"]:not([disabled])');
      let count = await btns.count();
      if (count === 0) {
        await page.waitForTimeout(150);
        continue;
      }

      // Prefer Pass / Skip / Keep Hand / Resource to progress cleanly through 1 full round
      let clicked = false;
      const preferredLabels = ["Keep Hand", "Pass", "Claim Initiative", "Skip Resource"];
      for (const label of preferredLabels) {
        const match = btns.filter({ hasText: label }).first();
        if ((await match.count()) > 0) {
          await match.click();
          clicked = true;
          break;
        }
      }
      if (!clicked) {
        await btns.first().click();
      }
      actionsTaken++;
      await page.waitForTimeout(100);
    }

    assert(reachedRound2, `Did not complete Round 1 within ${maxSteps} steps (actionsTaken=${actionsTaken})`);
    assert(consoleErrors.length === 0, `Console errors detected:\n${consoleErrors.join("\n")}`);
    assert(pageErrors.length === 0, `Page errors detected:\n${pageErrors.join("\n")}`);
    console.log(`[Gate 5] Verified /play human-vs-Web-Worker-bot completed Round 1 -> Round 2 (${actionsTaken} human actions, 0 console/page errors)`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
