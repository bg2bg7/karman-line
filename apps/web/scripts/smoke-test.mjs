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

    // 3. Check /cards renders all 120 SVG cards (108 portrait + 12 landscape Colonies/Directors) + filtered modal carousel & Director flip
    await page.goto(`${baseUrl}/cards`, { waitUntil: "networkidle" });
    await page.waitForSelector("svg", { timeout: 10000 });
    const portraitCount = await page.locator('svg[viewBox="0 0 252 352"]').count();
    const landscapeCount = await page.locator('svg[viewBox="0 0 352 252"]').count();
    const cardSvgCount = portraitCount + landscapeCount;
    assert(
      portraitCount === 108 && landscapeCount === 12 && cardSvgCount === 120,
      `Expected 108 portrait + 12 landscape = 120 card SVGs on /cards, found ${portraitCount} portrait + ${landscapeCount} landscape`,
    );
    await page.locator('select[aria-label="Filter by card type"]').selectOption("DIRECTOR");
    await page.waitForTimeout(80);
    await page.locator(".cards-grid .card-tile-wrap").first().click();
    await page.waitForSelector('[data-testid="card-detail-modal"]', { timeout: 5000 });
    const title1 = await page.locator('[data-testid="modal-card-title"]').textContent();
    const pos1 = await page.locator('[data-testid="modal-card-position"]').textContent();
    assert(pos1?.trim() === "1 / 8", `Expected modal position "1 / 8" for Directors, got "${pos1}"`);
    await page.locator('[data-testid="modal-flip-card-btn"]').click();
    await page.waitForSelector('[data-testid="card-detail-modal"] svg[data-face="DEPLOYED"]', { timeout: 3000 });
    await page.locator('[data-testid="modal-flip-card-btn"]').click();
    await page.waitForSelector('[data-testid="card-detail-modal"] svg[data-face="COMMAND"]', { timeout: 3000 });
    await page.locator('[data-testid="modal-next-card-btn"]').click();
    const title2 = await page.locator('[data-testid="modal-card-title"]').textContent();
    const pos2 = await page.locator('[data-testid="modal-card-position"]').textContent();
    assert(pos2?.trim() === "2 / 8" && title2 !== title1, `Expected Next button to advance modal (got ${pos2}: ${title2})`);
    await page.keyboard.press("ArrowLeft");
    const posBack = await page.locator('[data-testid="modal-card-position"]').textContent();
    assert(posBack?.trim() === "1 / 8", `Expected ArrowLeft to return to "1 / 8", got "${posBack}"`);
    await page.keyboard.press("Escape");
    console.log(`[Gate 5] Verified /cards renders all ${cardSvgCount} SVG cards (${portraitCount} portrait + ${landscapeCount} landscape) + Director flip + modal carousel`);

    // 4. Check /rules (8 TOC anchors, CardChip hover preview, mobile TOC collapse) and /decks
    await page.goto(`${baseUrl}/rules`, { waitUntil: "networkidle" });
    const rulesHeading = await page.locator("h1").first().textContent();
    assert(
      Boolean(rulesHeading && rulesHeading.includes("Official Rulebook (v0.1)")),
      `/rules missing Official Rulebook heading (got: ${rulesHeading})`,
    );

    const expectedAnchors = [
      "briefing",
      "zones",
      "setup",
      "turn-structure",
      "combat",
      "keywords",
      "deck-construction",
      "competitive",
    ];
    for (const anchor of expectedAnchors) {
      const link = page.locator(`[data-testid="rules-toc"] a[href="#${anchor}"]`);
      assert((await link.count()) === 1, `/rules missing TOC link #${anchor}`);
      const sec = page.locator(`section#${anchor}`);
      assert((await sec.count()) === 1, `/rules missing section#${anchor}`);
      await link.click();
      await page.waitForTimeout(80);
    }

    // Hover a CardChip and verify @game/card-renderer SVG popover renders inside viewport
    const chipCount = await page.locator(".card-chip").count();
    assert(chipCount >= 14, `Expected >= 14 interactive CardChip elements on /rules, found ${chipCount}`);
    const kin15Chip = page.locator('.card-chip[data-card-id="KIN-15"]').first();
    await kin15Chip.scrollIntoViewIfNeeded();
    await kin15Chip.hover();
    await page.waitForSelector('.card-chip-popover svg[viewBox="0 0 252 352"]', { timeout: 5000 });
    const popBox = await page.locator(".card-chip-popover").boundingBox();
    assert(
      Boolean(popBox && popBox.x >= 0 && popBox.y >= 0 && popBox.x + popBox.width <= 1440 && popBox.y + popBox.height <= 960),
      `CardChip popover clipped outside viewport: ${JSON.stringify(popBox)}`,
    );

    // Mobile viewport check: TOC collapses behind toggle button
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const tocToggle = page.locator(".rules-toc-toggle");
    assert(await tocToggle.isVisible(), "Mobile TOC toggle button should be visible at 390px");
    assert(!(await page.locator("#rules-toc-nav").isVisible()), "Mobile TOC nav should be collapsed initially");
    await tocToggle.click();
    assert(await page.locator("#rules-toc-nav").isVisible(), "Mobile TOC nav should open after tapping toggle");
    await page.setViewportSize({ width: 1440, height: 960 });

    await page.goto(`${baseUrl}/decks`, { waitUntil: "networkidle" });
    const decksHeading = await page.locator("h1, h2").first().textContent();
    assert(Boolean(decksHeading && decksHeading.trim().length > 0), "/decks did not render heading");
    console.log(`[Gate 5] Verified /rules (8 TOC anchors, ${chipCount} CardChips, hover SVG, mobile TOC) and /decks`);

    // 5. Mount /play, verify interactive staging + Undo/Cancel + Action Space drawer, and complete Round 1 -> Round 2
    await page.goto(`${baseUrl}/play`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="play-table"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="drawer-actions-btn"]', { timeout: 10000 });

    // Verify Action Space drawer opens and shows raw legal actions, then close with Escape
    await page.locator('[data-testid="drawer-actions-btn"]').click();
    await page.waitForSelector('[data-testid="play-drawer-actions"]', { timeout: 5000 });
    const rawActionCount = await page.locator('[data-testid="legal-action-btn"]').count();
    assert(rawActionCount > 0, `Expected Action Space drawer to show legal actions, found ${rawActionCount}`);
    await page.keyboard.press("Escape");

    // Verify interactive partial-mulligan staging + Undo/Clear
    await page.locator('[data-testid="hand-card-0"]').click();
    await page.waitForSelector('[data-testid="action-staging-bar"]', { timeout: 5000 });
    await page.locator('[data-testid="staging-undo-btn"]').click();
    assert((await page.locator('[data-testid="action-staging-bar"]').count()) === 0, "Expected Undo to clear 1-card mulligan selection");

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

      if (phaseText.includes("SETUP_MULLIGAN")) {
        const keepBtn = page.locator('[data-testid="turn-hub-mulligan-btn"]');
        if ((await keepBtn.count()) > 0) {
          await keepBtn.click();
          actionsTaken++;
          await page.waitForTimeout(120);
          continue;
        }
      }

      if (phaseText.includes("SETUP_RESOURCES")) {
        const confirmBtn = page.locator('[data-testid="turn-hub-confirm-res-btn"]');
        if ((await confirmBtn.count()) > 0) {
          await page.locator('[data-testid="hand-card-0"]').click();
          await page.locator('[data-testid="hand-card-1"]').click();
          await confirmBtn.click();
          actionsTaken++;
          await page.waitForTimeout(120);
          continue;
        }
      }

      const preferredTurnHubSelectors = [
        '[data-testid="turn-hub-pass-btn"]',
        '[data-testid="turn-hub-priority-btn"]',
        '[data-testid="turn-hub-skip-res-btn"]',
        '[data-testid="turn-hub-skip-ambush-btn"]',
      ];
      let clicked = false;
      for (const sel of preferredTurnHubSelectors) {
        const btn = page.locator(sel);
        if ((await btn.count()) > 0 && (await btn.isEnabled())) {
          await btn.click();
          clicked = true;
          break;
        }
      }

      if (!clicked) {
        // Fallback: check if waiting for bot or open Action Space drawer for discard/etc.
        const firstPlayableHand = page.locator(".play-hand-card.playable").first();
        if ((await firstPlayableHand.count()) > 0) {
          await firstPlayableHand.click();
          clicked = true;
        } else {
          await page.waitForTimeout(150);
          continue;
        }
      }

      actionsTaken++;
      await page.waitForTimeout(120);
    }

    assert(reachedRound2, `Did not complete Round 1 within ${maxSteps} steps (actionsTaken=${actionsTaken})`);
    assert(consoleErrors.length === 0, `Console errors detected:\n${consoleErrors.join("\n")}`);
    assert(pageErrors.length === 0, `Page errors detected:\n${pageErrors.join("\n")}`);
    console.log(`[Gate 5] Verified /play interactive tabletop + Action Space drawer completed Round 1 -> Round 2 (${actionsTaken} human actions, 0 console/page errors)`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
