import { describe, expect, it } from "vitest";
import type { Arena, Aspect, CardFull, Polity, Primitive } from "@game/cards";
import {
  POLITY_PALETTES,
  renderArenaIconSvg,
  renderAspectIconSvg,
  renderBoardTileSvg,
  renderCardArtSvg,
  renderCardHtml,
  renderCardSvg,
  renderKeywordBadgeSvg,
  resolveFrameVariant,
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

    it("renders valid self-contained SVGs for COLONY, DIRECTOR (both faces), UNIT (Surface/Orbital), EVENT, and TOKEN", () => {
      for (const card of allCards) {
        const svg = renderCardSvg(card);
        assertValidSvg(svg);
        const expectedVb =
          card.cardType === "COLONY" || card.cardType === "DIRECTOR"
            ? 'viewBox="0 0 352 252"'
            : 'viewBox="0 0 252 352"';
        expect(svg).toContain(expectedVb);
        expect(svg).toContain('shape-rendering="crispEdges"');
        expect(svg).toContain(card.id);
      }

      // Director Command front (default) is horizontal; Deployed unit back is vertical
      const cmdSvg = renderCardSvg(SAMPLE_DIRECTOR, { face: "COMMAND" });
      assertValidSvg(cmdSvg);
      expect(cmdSvg).toContain('viewBox="0 0 352 252"');
      expect(cmdSvg).toContain('data-orientation="landscape"');
      expect(cmdSvg).toContain('data-face="COMMAND"');
      expect(cmdSvg).toContain("DEPLOY");
      expect(cmdSvg).toContain("REDEPLOY");
      expect(cmdSvg).toContain("COMMAND:");

      const deployedSvg = renderCardSvg(SAMPLE_DIRECTOR, { face: "DEPLOYED" });
      assertValidSvg(deployedSvg);
      expect(deployedSvg).toContain('viewBox="0 0 252 352"');
      expect(deployedSvg).toContain('data-orientation="portrait"');
      expect(deployedSvg).toContain('data-face="DEPLOYED"');
      expect(deployedSvg).toContain("DIRECTOR UNIT");
      expect(deployedSvg).not.toContain("COMMAND:");

      // Vanilla Colony omits "(Vanilla v0.1)" stub and renders horizontal full-bleed
      const vanillaColony: CardFull = {
        ...SAMPLE_COLONY,
        rulesText: "(Vanilla v0.1)",
        flavorText:
          "Surface tenure is scheduled for fourteen months, or until the basalt seam drops below four percent yield. Only the three-kilometer launch rail stays behind.",
      };
      const colSvg = renderCardSvg(vanillaColony);
      assertValidSvg(colSvg);
      expect(colSvg).toContain('viewBox="0 0 352 252"');
      expect(colSvg).toContain('data-orientation="landscape"');
      expect(colSvg).not.toContain("Vanilla v0.1");
      expect(colSvg).toContain("three-kilometer");
      expect(colSvg).toContain("stays behind.");

      // Utility Colony with rules text renders rules above flavor dynamically
      const utilColSvg = renderCardSvg(SAMPLE_COLONY);
      assertValidSvg(utilColSvg);
      expect(utilColSvg).toContain("Your starting Colony.");
    });

    it("renders 3mm default bleed and custom 2mm bleed viewBoxes for landscape and portrait when showBleed is true", () => {
      const cmdBleedSvg = renderCardSvg(SAMPLE_DIRECTOR, { showBleed: true, face: "COMMAND" });
      assertValidSvg(cmdBleedSvg);
      expect(cmdBleedSvg).toContain('viewBox="0 0 376 276"');
      expect(cmdBleedSvg).toContain("DEPLOY");

      const depBleedSvg = renderCardSvg(SAMPLE_DIRECTOR, { showBleed: true, face: "DEPLOYED" });
      assertValidSvg(depBleedSvg);
      expect(depBleedSvg).toContain('viewBox="0 0 276 376"');
      expect(depBleedSvg).toContain("DIR UNIT");

      const colBleedSvg = renderCardSvg(SAMPLE_COLONY, { showBleed: true });
      assertValidSvg(colBleedSvg);
      expect(colBleedSvg).toContain('viewBox="0 0 376 276"');

      // Custom 2mm bleed (US Letter 67x92mm cells -> 8 SVG units/side)
      const unit2mm = renderCardSvg(SAMPLE_SURFACE_UNIT, { showBleed: true, bleedMm: 2 });
      assertValidSvg(unit2mm);
      expect(unit2mm).toContain('viewBox="0 0 268 368"');
      expect(unit2mm).toContain('transform="translate(8,8)"');

      const col2mm = renderCardSvg(SAMPLE_COLONY, { showBleed: true, bleedMm: 2 });
      assertValidSvg(col2mm);
      expect(col2mm).toContain('viewBox="0 0 368 268"');
      expect(col2mm).toContain('transform="translate(8,8)"');

      const cmd2mm = renderCardSvg(SAMPLE_DIRECTOR, {
        showBleed: true,
        bleedMm: 2,
        face: "COMMAND",
      });
      assertValidSvg(cmd2mm);
      expect(cmd2mm).toContain('viewBox="0 0 368 268"');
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
      expect(html).toContain('class="kl-card kl-card--landscape"');
      expect(html).toContain('data-card-id="COL-01"');
      expect(html).toContain('data-orientation="landscape"');
      expect(html).toContain("<svg ");

      const compactHtml = renderCardHtml(SAMPLE_COLONY, { compact: true });
      expect(compactHtml).toContain("kl-card--compact");
      expect(compactHtml).toContain('width="264"');
      expect(compactHtml).toContain('height="189"');

      const unitCompactHtml = renderCardHtml(SAMPLE_SURFACE_UNIT, { compact: true });
      expect(unitCompactHtml).toContain('width="189"');
      expect(unitCompactHtml).toContain('height="264"');
    });
  });

  describe("3-channel aspect-combo frame system", () => {
    it("classifies all 8 FrameVariants deterministically via resolveFrameVariant", () => {
      expect(resolveFrameVariant([])).toEqual({
        variant: "NEUTRAL",
        doctrine: "NEUTRAL",
        secondaryDoctrine: null,
        stance: null,
      });
      expect(resolveFrameVariant(["DOMINION"])).toEqual({
        variant: "PURE_DOM",
        doctrine: "NEUTRAL",
        secondaryDoctrine: null,
        stance: "DOMINION",
      });
      expect(resolveFrameVariant(["SYMBIOSIS"])).toEqual({
        variant: "PURE_SYM",
        doctrine: "NEUTRAL",
        secondaryDoctrine: null,
        stance: "SYMBIOSIS",
      });
      expect(resolveFrameVariant(["KINETIC"])).toEqual({
        variant: "MONO",
        doctrine: "K",
        secondaryDoctrine: null,
        stance: null,
      });
      expect(resolveFrameVariant(["CYBERNETICS", "DOMINION"])).toEqual({
        variant: "DOCTRINE_DOM",
        doctrine: "C",
        secondaryDoctrine: null,
        stance: "DOMINION",
      });
      expect(resolveFrameVariant(["LOGISTICS", "SYMBIOSIS"])).toEqual({
        variant: "DOCTRINE_SYM",
        doctrine: "L",
        secondaryDoctrine: null,
        stance: "SYMBIOSIS",
      });
      expect(resolveFrameVariant(["SUBVERSION", "SUBVERSION"])).toEqual({
        variant: "DOUBLE_DOCTRINE",
        doctrine: "S",
        secondaryDoctrine: "S",
        stance: null,
      });
      expect(resolveFrameVariant(["KINETIC", "CYBERNETICS"])).toEqual({
        variant: "MULTI_DOCTRINE",
        doctrine: "K",
        secondaryDoctrine: "C",
        stance: null,
      });
    });

    it("emits data-doctrine, data-frame-variant, and distinct channel geometry for every variant", () => {
      const variants: Array<{
        aspects: Aspect[];
        expectedVariant: string;
        expectedDoctrine: string;
        mustContain: string[];
      }> = [
        {
          aspects: [],
          expectedVariant: "NEUTRAL",
          expectedDoctrine: "NEUTRAL",
          mustContain: ["#8B95A1", 'r="1.6"'], // brushed titanium + corner rivets
        },
        {
          aspects: ["DOMINION"],
          expectedVariant: "PURE_DOM",
          expectedDoctrine: "NEUTRAL",
          mustContain: ["#0B0A0A", "#D61F4B", "-hatch", "<polygon"], // obsidian + crimson-magenta chamfer + hatch
        },
        {
          aspects: ["SYMBIOSIS"],
          expectedVariant: "PURE_SYM",
          expectedDoctrine: "NEUTRAL",
          mustContain: ["#2EC4B6", "#7BF1E6", "-contour", 'rx="10"'], // frosted teal + contour + rounded
        },
        {
          aspects: ["KINETIC"],
          expectedVariant: "MONO",
          expectedDoctrine: "K",
          mustContain: ["#D94E34", "#1C1413"],
        },
        {
          aspects: ["KINETIC", "DOMINION"],
          expectedVariant: "DOCTRINE_DOM",
          expectedDoctrine: "K",
          mustContain: ["#D94E34", "#D61F4B", "#0B0A0A", "-hatch", "-tgrad", "<polygon"],
        },
        {
          aspects: ["LOGISTICS", "SYMBIOSIS"],
          expectedVariant: "DOCTRINE_SYM",
          expectedDoctrine: "L",
          mustContain: ["#3B8C5E", "#7BF1E6", "#2B3E46", "-contour", 'rx="10"'],
        },
        {
          aspects: ["CYBERNETICS", "CYBERNETICS"],
          expectedVariant: "DOUBLE_DOCTRINE",
          expectedDoctrine: "C",
          mustContain: ["#3A86C8", "#7CE0F9", 'opacity="0.07"'], // double-rail + watermark
        },
        {
          aspects: ["KINETIC", "CYBERNETICS"],
          expectedVariant: "MULTI_DOCTRINE",
          expectedDoctrine: "K",
          mustContain: ["#D94E34", "#3A86C8", "-bgrad", "-tgrad"], // 50/50 split + title gradient
        },
      ];

      for (const spec of variants) {
        const card: CardFull = {
          ...SAMPLE_SURFACE_UNIT,
          id: `VAR-${spec.expectedVariant}`,
          aspects: spec.aspects,
        };
        const fullSvg = renderCardSvg(card);
        assertValidSvg(fullSvg);
        expect(fullSvg).toContain(`data-doctrine="${spec.expectedDoctrine}"`);
        expect(fullSvg).toContain(`data-frame-variant="${spec.expectedVariant}"`);
        expect(fullSvg).not.toContain("var(--"); // immutable: no cockpit CSS variable bleed
        for (const token of spec.mustContain) {
          expect(fullSvg).toContain(token);
        }

        const tileSvg = renderBoardTileSvg(card, { atk: 3, maxHp: 4, damage: 1 });
        assertValidSvg(tileSvg);
        expect(tileSvg).toContain(`data-doctrine="${spec.expectedDoctrine}"`);
        expect(tileSvg).toContain(`data-frame-variant="${spec.expectedVariant}"`);
        expect(tileSvg).not.toContain("var(--");

        const html = renderCardHtml(card);
        expect(html).toContain(`data-doctrine="${spec.expectedDoctrine}"`);
        expect(html).toContain(`data-frame-variant="${spec.expectedVariant}"`);
      }
    });
  });
});
