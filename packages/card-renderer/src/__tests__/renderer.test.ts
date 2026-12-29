import { describe, expect, it } from "vitest";
import type { Arena, Aspect, CardFull, Polity, Primitive } from "@game/cards";
import {
  POLITY_PALETTES,
  renderArenaIconSvg,
  renderAspectIconSvg,
  renderCardArtSvg,
  renderCardHtml,
  renderCardSvg,
  renderKeywordBadgeSvg,
  sha256Bytes,
  sha256Hex,
} from "../index.js";

const SAMPLE_COLONY: CardFull = {
  id: "COL-01",
  cardType: "COLONY",
  aspects: ["KINETIC"],
  hp: 30,
  name: "Cinder Drop-Spire",
  polity: "DROP_FOUNDRIES",
  rulesText: "Your starting Colony. When this Colony reaches 0 HP, you lose the match.",
  flavorText: "Built to survive reentry, not diplomacy.",
};

const SAMPLE_DIRECTOR: CardFull = {
  id: "DIR-01",
  cardType: "DIRECTOR",
  aspects: ["CYBERNETICS", "DOMINION"],
  deployCost: 5,
  arena: "ORBITAL",
  atk: 4,
  hp: 6,
  primitives: ["SHIELDED", "ARMOR_1"],
  commandAction: {
    timing: "COMMAND_ACTION",
    cost: { resourceCost: 1, exhaustDirector: true },
    effects: [{ op: "DRAW_CARDS", count: 1 }],
  },
  name: "Archon-Auditor Vael",
  polity: "THE_AUDIT",
  commandText: "Exhaust Director, pay 1: Draw 1 card.",
  rulesText: "On Attack: Grant a friendly unit Shield.",
  flavorText: "Compliance is not an ideology. It is telemetry.",
};

const SAMPLE_SURFACE_UNIT: CardFull = {
  id: "LOG-04",
  cardType: "UNIT",
  cost: 3,
  aspects: ["LOGISTICS", "SYMBIOSIS"],
  arena: "SURFACE",
  atk: 3,
  hp: 4,
  primitives: ["SENTINEL", "RESTORE_1"],
  name: "Arcology Crawler",
  polity: "STEWARD_GRID",
  rulesText: "On Play: Heal 2 damage from your Colony.",
  flavorText: "Every tread carries three hectares of soil.",
};

const SAMPLE_ORBITAL_UNIT: CardFull = {
  id: "SUB-07",
  cardType: "UNIT",
  cost: 4,
  aspects: ["SUBVERSION"],
  arena: "ORBITAL",
  atk: 4,
  hp: 3,
  primitives: ["AMBUSH", "ELUSIVE", "SABOTEUR"],
  name: "Ghostline Corvette",
  polity: "THE_BLINDSPOT",
  rulesText: "On Attack: Exhaust an enemy resource.",
  flavorText: "Unindexed since orbit zero.",
};

const SAMPLE_EVENT: CardFull = {
  id: "NEU-12",
  cardType: "EVENT",
  cost: 2,
  aspects: [],
  ability: {
    timing: "EVENT",
    effects: [{ op: "DEAL_DAMAGE", amount: 3, target: { kind: "SLOT", slot: 0 } }],
  },
  name: "Emergency Mass-Driver <Test & Verify>",
  polity: "COLONIAL_BASELINE",
  rulesText: "Deal 3 damage to any unit in Surface or Orbital arena.",
  flavorText: "Standard landing protocol #404.",
};

const SAMPLE_TOKEN: CardFull = {
  id: "TOK-DRONE",
  cardType: "TOKEN",
  cost: 0,
  aspects: [],
  arena: "SURFACE",
  atk: 1,
  hp: 1,
  primitives: ["OVERWHELM", "RAID_1"],
  name: "Utility Drone",
  polity: "COLONIAL_BASELINE",
  rulesText: "Token unit.",
  flavorText: "Disposable by specification.",
};

function assertValidSvg(svg: string): void {
  expect(svg.startsWith("<svg ")).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).not.toContain("undefined");
  expect(svg).not.toContain("NaN");
}

describe("@game/card-renderer", () => {
  describe("pure-TS SHA-256", () => {
    it("matches standard FIPS 180-4 test vectors", () => {
      expect(sha256Hex("")).toBe(
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      );
      expect(sha256Hex("abc")).toBe(
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      );
      expect(sha256Bytes("KIN-01").length).toBe(32);
    });
  });

  describe("determinism and uniqueness", () => {
    it("produces byte-identical SVG output for the same card", () => {
      expect(renderCardSvg(SAMPLE_SURFACE_UNIT)).toBe(renderCardSvg(SAMPLE_SURFACE_UNIT));
      expect(renderCardArtSvg(SAMPLE_ORBITAL_UNIT)).toBe(renderCardArtSvg(SAMPLE_ORBITAL_UNIT));
    });

    it("produces distinct art and card SVGs for distinct card IDs", () => {
      const cardA: CardFull = { ...SAMPLE_ORBITAL_UNIT, id: "SUB-07" };
      const cardB: CardFull = { ...SAMPLE_ORBITAL_UNIT, id: "SUB-08" };
      expect(renderCardArtSvg(cardA)).not.toBe(renderCardArtSvg(cardB));
      expect(renderCardSvg(cardA)).not.toBe(renderCardSvg(cardB));
    });
  });

  describe("all card types and arenas", () => {
    const allCards: CardFull[] = [
      SAMPLE_COLONY,
      SAMPLE_DIRECTOR,
      SAMPLE_SURFACE_UNIT,
      SAMPLE_ORBITAL_UNIT,
      SAMPLE_EVENT,
      SAMPLE_TOKEN,
    ];

    it("renders valid self-contained SVGs for COLONY, DIRECTOR, UNIT (Surface/Orbital), EVENT, and TOKEN", () => {
      for (const card of allCards) {
        const svg = renderCardSvg(card);
        assertValidSvg(svg);
        expect(svg).toContain('viewBox="0 0 252 352"');
        expect(svg).toContain('shape-rendering="crispEdges"');
        expect(svg).toContain(card.id);
      }
    });

    it("renders 3mm bleed viewBox (276x376) when showBleed is true", () => {
      const bleedSvg = renderCardSvg(SAMPLE_DIRECTOR, { showBleed: true });
      assertValidSvg(bleedSvg);
      expect(bleedSvg).toContain('viewBox="0 0 276 376"');
      expect(bleedSvg).toContain("DEPLOY");
    });

    it("properly XML-escapes special characters in names and text", () => {
      const svg = renderCardSvg(SAMPLE_EVENT);
      assertValidSvg(svg);
      expect(svg).toContain("Emergency Mass-Driver &lt;Test &amp; Verify&gt;");
    });
  });

  describe("all 5 polities", () => {
    const polities: Polity[] = [
      "DROP_FOUNDRIES",
      "STEWARD_GRID",
      "THE_AUDIT",
      "THE_BLINDSPOT",
      "COLONIAL_BASELINE",
    ];

    it("applies distinct palette colors for every polity", () => {
      for (const polity of polities) {
        const palette = POLITY_PALETTES[polity];
        const card: CardFull = { ...SAMPLE_SURFACE_UNIT, id: `TEST-${polity}`, polity };
        const svg = renderCardSvg(card);
        assertValidSvg(svg);
        expect(svg).toContain(palette.primary);
        expect(svg).toContain(palette.accent);
        expect(svg).toContain(palette.bg);
      }
    });
  });

  describe("icons and HTML wrapper", () => {
    it("renders all 6 aspect icons, both arena icons, and all 11 keyword badges", () => {
      const aspects: Aspect[] = [
        "KINETIC",
        "LOGISTICS",
        "CYBERNETICS",
        "SUBVERSION",
        "DOMINION",
        "SYMBIOSIS",
      ];
      for (const aspect of aspects) {
        assertValidSvg(renderAspectIconSvg(aspect));
      }

      const arenas: Arena[] = ["SURFACE", "ORBITAL"];
      for (const arena of arenas) {
        assertValidSvg(renderArenaIconSvg(arena));
      }

      const keywords: Primitive[] = [
        "SENTINEL",
        "SHIELDED",
        "OVERWHELM",
        "AMBUSH",
        "SABOTEUR",
        "ELUSIVE",
        "ARMOR_1",
        "ARMOR_2",
        "RAID_1",
        "RESTORE_1",
        "RESTORE_2",
      ];
      for (const kw of keywords) {
        assertValidSvg(renderKeywordBadgeSvg(kw));
      }
    });

    it("renders HTML wrapper in standard and compact modes", () => {
      const html = renderCardHtml(SAMPLE_COLONY);
      expect(html).toContain('class="kl-card"');
      expect(html).toContain('data-card-id="COL-01"');
      expect(html).toContain("<svg ");

      const compactHtml = renderCardHtml(SAMPLE_COLONY, { compact: true });
      expect(compactHtml).toContain("kl-card--compact");
      expect(compactHtml).toContain('width="189"');
    });
  });
});
