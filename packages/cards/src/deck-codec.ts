import { canonicalize, sha256Hex } from "./jcs.js";
import type { DeckableCardMech, DeckList, FormatManifest } from "./types.js";

/** 16 hex chars = 64 bits of SHA-256(JCS(cardMech)) — compact for URLs, collision-safe for sets. */
export const CARD_MECH_HASH_LEN = 16;

export interface HashedDeckCardEntry {
  id: string;
  qty: number;
  mechHash: string;
}

export interface HashedDeckExport {
  v: 1;
  name: string;
  formatId: string;
  formatHash: string;
  colony: { id: string; mechHash: string };
  director: { id: string; mechHash: string };
  cards: HashedDeckCardEntry[];
}

export type DeckCardDriftReason = "RULES_CHANGED" | "MISSING_CARD" | "UNHASHED_IMPORT";

export interface DeckCardDriftItem {
  id: string;
  slot: "COLONY" | "DIRECTOR" | "MAIN";
  qty: number;
  reason: DeckCardDriftReason;
  expectedHash?: string;
  currentHash?: string;
}

export interface DeckImportVerification {
  deck: DeckList;
  exported: HashedDeckExport | null;
  status: "VERIFIED" | "NEEDS_REVIEW";
  formatHashMatched: boolean;
  importedFormatId?: string;
  importedFormatHash?: string;
  currentFormatHash: string;
  unhashedLegacy: boolean;
  driftedCards: DeckCardDriftItem[];
}

/**
 * Computes a deterministic per-card mechanical digest over canonical RFC 8785 JCS JSON.
 * Changes to flavor text, art, or card names (CardMeta) do NOT alter this hash;
 * any mechanical change (cost, stats, aspects, keywords, triggers, AST effects) DOES.
 */
export function computeCardMechHash(card: DeckableCardMech): string {
  return sha256Hex(canonicalize(card)).slice(0, CARD_MECH_HASH_LEN);
}

/**
 * Compares an exported card hash (16-char prefix or full 64-char SHA-256) against a current card.
 */
export function cardMechHashMatches(exportedHash: string, card: DeckableCardMech): boolean {
  const full = sha256Hex(canonicalize(card));
  const norm = exportedHash.trim().toLowerCase();
  if (norm.length < 8) return false;
  return full === norm || full.startsWith(norm);
}

/**
 * Builds a versioned HashedDeckExport containing formatHash plus per-card mechanical hashes
 * for the Colony, Director, and every unique card in the main deck.
 */
export function createHashedDeckExport(
  deck: DeckList,
  format: FormatManifest,
  mechCards: readonly DeckableCardMech[],
): HashedDeckExport {
  const mechById = new Map(mechCards.map((c) => [c.id, c]));

  const colonyCard = mechById.get(deck.colonyId);
  const directorCard = mechById.get(deck.directorId);

  const counts = new Map<string, number>();
  for (const id of deck.mainDeck) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const cards: HashedDeckCardEntry[] = [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, qty]) => {
      const card = mechById.get(id);
      return {
        id,
        qty,
        mechHash: card ? computeCardMechHash(card) : "unknown",
      };
    });

  return {
    v: 1,
    name: deck.name.trim() || "Custom Deck",
    formatId: format.formatId,
    formatHash: format.formatHash,
    colony: {
      id: deck.colonyId,
      mechHash: colonyCard ? computeCardMechHash(colonyCard) : "unknown",
    },
    director: {
      id: deck.directorId,
      mechHash: directorCard ? computeCardMechHash(directorCard) : "unknown",
    },
    cards,
  };
}

function isHashedDeckExport(val: unknown): val is HashedDeckExport {
  if (!val || typeof val !== "object") return false;
  const o = val as Record<string, unknown>;
  if (o.v !== 1) return false;
  if (typeof o.formatHash !== "string" || typeof o.formatId !== "string") return false;
  if (!o.colony || typeof o.colony !== "object") return false;
  if (!o.director || typeof o.director !== "object") return false;
  if (!Array.isArray(o.cards)) return false;
  const col = o.colony as Record<string, unknown>;
  const dir = o.director as Record<string, unknown>;
  if (typeof col.id !== "string" || typeof col.mechHash !== "string") return false;
  if (typeof dir.id !== "string" || typeof dir.mechHash !== "string") return false;
  for (const entry of o.cards) {
    if (!entry || typeof entry !== "object") return false;
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== "string" || typeof e.qty !== "number" || typeof e.mechHash !== "string") {
      return false;
    }
  }
  return true;
}

function isLegacyDeckList(val: unknown): val is DeckList {
  if (!val || typeof val !== "object") return false;
  const o = val as Record<string, unknown>;
  return (
    typeof o.colonyId === "string" &&
    typeof o.directorId === "string" &&
    Array.isArray(o.mainDeck) &&
    o.mainDeck.every((x) => typeof x === "string")
  );
}

/**
 * Verifies an imported deck payload (either v1 HashedDeckExport or legacy unhashed DeckList)
 * against the active format and mechanical card database.
 * Any changed card mechHash, missing card, formatHash mismatch, or missing hashes triggers
 * status: "NEEDS_REVIEW" with an exact list of drifted cards to double-check.
 */
export function verifyDeckImport(
  raw: unknown,
  format: FormatManifest,
  mechCards: readonly DeckableCardMech[],
): DeckImportVerification | { error: string } {
  const mechById = new Map(mechCards.map((c) => [c.id, c]));

  if (isHashedDeckExport(raw)) {
    const driftedCards: DeckCardDriftItem[] = [];

    const checkSlot = (
      id: string,
      qty: number,
      expectedHash: string,
      slot: "COLONY" | "DIRECTOR" | "MAIN",
    ) => {
      const current = mechById.get(id);
      if (!current) {
        driftedCards.push({
          id,
          slot,
          qty,
          reason: "MISSING_CARD",
          expectedHash,
        });
        return;
      }
      if (!cardMechHashMatches(expectedHash, current)) {
        driftedCards.push({
          id,
          slot,
          qty,
          reason: "RULES_CHANGED",
          expectedHash,
          currentHash: computeCardMechHash(current),
        });
      }
    };

    checkSlot(raw.colony.id, 1, raw.colony.mechHash, "COLONY");
    checkSlot(raw.director.id, 1, raw.director.mechHash, "DIRECTOR");

    const mainDeck: string[] = [];
    for (const entry of raw.cards) {
      const safeQty = Math.max(0, Math.min(99, Math.floor(entry.qty)));
      if (safeQty === 0) continue;
      checkSlot(entry.id, safeQty, entry.mechHash, "MAIN");
      for (let i = 0; i < safeQty; i++) {
        mainDeck.push(entry.id);
      }
    }

    const formatHashMatched =
      raw.formatHash.trim().toLowerCase() === format.formatHash.toLowerCase() ||
      format.formatHash.toLowerCase().startsWith(raw.formatHash.trim().toLowerCase());

    const needsReview = driftedCards.length > 0 || !formatHashMatched;
    const slug = (raw.name || "imported-deck").toLowerCase().replace(/[^a-z0-9]+/g, "-");

    return {
      deck: {
        id: `custom-${slug}`,
        name: raw.name || "Imported Deck",
        colonyId: raw.colony.id,
        directorId: raw.director.id,
        mainDeck,
      },
      exported: raw,
      status: needsReview ? "NEEDS_REVIEW" : "VERIFIED",
      formatHashMatched,
      importedFormatId: raw.formatId,
      importedFormatHash: raw.formatHash,
      currentFormatHash: format.formatHash,
      unhashedLegacy: false,
      driftedCards,
    };
  }

  if (isLegacyDeckList(raw)) {
    const driftedCards: DeckCardDriftItem[] = [];
    if (!mechById.has(raw.colonyId)) {
      driftedCards.push({ id: raw.colonyId, slot: "COLONY", qty: 1, reason: "MISSING_CARD" });
    }
    if (!mechById.has(raw.directorId)) {
      driftedCards.push({ id: raw.directorId, slot: "DIRECTOR", qty: 1, reason: "MISSING_CARD" });
    }
    const counts = new Map<string, number>();
    for (const id of raw.mainDeck) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const [id, qty] of counts.entries()) {
      if (!mechById.has(id)) {
        driftedCards.push({ id, slot: "MAIN", qty, reason: "MISSING_CARD" });
      }
    }

    return {
      deck: {
        id: raw.id || "custom-imported",
        name: raw.name || "Legacy Imported Deck",
        colonyId: raw.colonyId,
        directorId: raw.directorId,
        mainDeck: [...raw.mainDeck],
      },
      exported: null,
      status: "NEEDS_REVIEW",
      formatHashMatched: false,
      currentFormatHash: format.formatHash,
      unhashedLegacy: true,
      driftedCards,
    };
  }

  return { error: "Unrecognized deck format. Expected v1 HashedDeckExport JSON or share code." };
}

/** Browser + Node safe base64url encoder for HashedDeckExport. */
export function encodeHashedDeckToBase64Url(exported: HashedDeckExport): string {
  const json = canonicalize(exported);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Browser + Node safe base64url decoder for HashedDeckExport or legacy DeckList. */
export function decodeDeckPayloadFromBase64Url(encoded: string): unknown | null {
  try {
    const clean = encoded.trim().replace(/^.*deck=/, "");
    const padded = clean.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

/** Parses either raw JSON text or a shareable `#deck=` URL / base64url code. */
export function parseDeckImportText(input: string): unknown | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return null;
    }
  }
  return decodeDeckPayloadFromBase64Url(trimmed);
}
