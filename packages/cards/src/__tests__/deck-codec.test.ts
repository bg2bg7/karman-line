import { describe, expect, it } from "vitest";
import {
  computeCardMechHash,
  createHashedDeckExport,
  decodeDeckPayloadFromBase64Url,
  encodeHashedDeckToBase64Url,
  parseDeckImportText,
  STARTER_DECKS,
  verifyDeckImport,
  ZERO_MARGIN_FORMAT,
  ZERO_MARGIN_MECH,
} from "../index.js";

describe("Hashed Deck Export & Rules-Drift Verification", () => {
  it("exports Colony, Director, and every main-deck card with deterministic per-card mechHash and verifies cleanly", () => {
    const starter = STARTER_DECKS[0]!;
    const exported = createHashedDeckExport(starter, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);

    expect(exported.v).toBe(1);
    expect(exported.formatId).toBe(ZERO_MARGIN_FORMAT.formatId);
    expect(exported.formatHash).toBe(ZERO_MARGIN_FORMAT.formatHash);
    expect(exported.colony.id).toBe(starter.colonyId);
    expect(exported.colony.mechHash).toMatch(/^[0-9a-f]{16}$/);
    expect(exported.director.id).toBe(starter.directorId);
    expect(exported.director.mechHash).toMatch(/^[0-9a-f]{16}$/);
    expect(exported.cards.reduce((sum, c) => sum + c.qty, 0)).toBe(40);

    // Round-trip via base64url #deck= code
    const encoded = encodeHashedDeckToBase64Url(exported);
    const decoded = decodeDeckPayloadFromBase64Url(`https://example.com/#deck=${encoded}`);
    const result = verifyDeckImport(decoded, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);

    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.status).toBe("VERIFIED");
    expect(result.formatHashMatched).toBe(true);
    expect(result.unhashedLegacy).toBe(false);
    expect(result.driftedCards).toHaveLength(0);
    expect(result.deck.mainDeck).toHaveLength(40);
  });

  it("flags NEEDS_REVIEW with exact drifted cards when card rules/stats change after export", () => {
    const starter = STARTER_DECKS[0]!;
    const exported = createHashedDeckExport(starter, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);

    // Simulate a balance patch modifying KIN-04's attack and DIR-01's HP
    const patchedMech = ZERO_MARGIN_MECH.map((card) => {
      if (card.id === "KIN-04" && card.cardType === "UNIT") {
        return { ...card, atk: card.atk + 1 };
      }
      if (card.id === "DIR-01" && card.cardType === "DIRECTOR") {
        return { ...card, hp: card.hp + 1 };
      }
      return card;
    });

    const result = verifyDeckImport(exported, ZERO_MARGIN_FORMAT, patchedMech);
    expect("error" in result).toBe(false);
    if ("error" in result) return;

    expect(result.status).toBe("NEEDS_REVIEW");
    expect(result.driftedCards).toHaveLength(2);

    const dirDrift = result.driftedCards.find((d) => d.id === "DIR-01");
    expect(dirDrift).toMatchObject({
      id: "DIR-01",
      slot: "DIRECTOR",
      reason: "RULES_CHANGED",
    });
    expect(dirDrift?.expectedHash).not.toBe(dirDrift?.currentHash);

    const expectedKinQty = starter.mainDeck.filter((id) => id === "KIN-04").length;
    expect(expectedKinQty).toBeGreaterThan(0);

    const kinDrift = result.driftedCards.find((d) => d.id === "KIN-04");
    expect(kinDrift).toMatchObject({
      id: "KIN-04",
      slot: "MAIN",
      qty: expectedKinQty,
      reason: "RULES_CHANGED",
    });
    expect(kinDrift?.currentHash).toBe(
      computeCardMechHash(patchedMech.find((c) => c.id === "KIN-04")!),
    );
  });

  it("flags NEEDS_REVIEW when a card is removed or global formatHash changes", () => {
    const starter = STARTER_DECKS[0]!;
    const exported = createHashedDeckExport(starter, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);

    // Remove KIN-01 from pool and alter formatHash
    const reducedMech = ZERO_MARGIN_MECH.filter((c) => c.id !== "KIN-01");
    const nextFormat = { ...ZERO_MARGIN_FORMAT, formatHash: "deadbeef".repeat(8) };

    const result = verifyDeckImport(exported, nextFormat, reducedMech);
    expect("error" in result).toBe(false);
    if ("error" in result) return;

    expect(result.status).toBe("NEEDS_REVIEW");
    expect(result.formatHashMatched).toBe(false);
    expect(result.driftedCards).toEqual([
      expect.objectContaining({
        id: "KIN-01",
        slot: "MAIN",
        reason: "MISSING_CARD",
      }),
    ]);
  });

  it("flags NEEDS_REVIEW for legacy unhashed DeckList imports so users double-check", () => {
    const starter = STARTER_DECKS[1]!;
    const parsed = parseDeckImportText(JSON.stringify(starter));
    const result = verifyDeckImport(parsed, ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH);

    expect("error" in result).toBe(false);
    if ("error" in result) return;

    expect(result.status).toBe("NEEDS_REVIEW");
    expect(result.unhashedLegacy).toBe(true);
    expect(result.formatHashMatched).toBe(false);
  });
});
