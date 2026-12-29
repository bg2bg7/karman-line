export type RouteName = "rules" | "cards" | "decks" | "play";

export interface ParsedRoute {
  route: RouteName;
  replayParam: string | null;
  deckParam: string | null;
  puzzleParam: string | null;
}

function matchRouteSegment(raw: string): RouteName | null {
  const cleaned = raw.replace(/^\/+|\/+$/g, "").toLowerCase();
  if (cleaned === "rules") return "rules";
  if (cleaned === "cards") return "cards";
  if (cleaned === "decks") return "decks";
  if (cleaned === "play") return "play";
  return null;
}

export function parseLocation(loc: Location = window.location): ParsedRoute {
  const hash = loc.hash || "";

  // 1. #replay=<base64url> opens /play in Replay Viewer mode
  const replayMatch = hash.match(/replay=([A-Za-z0-9_-]+)/);
  if (replayMatch && replayMatch[1]) {
    return {
      route: "play",
      replayParam: replayMatch[1],
      deckParam: null,
      puzzleParam: null,
    };
  }

  // 2. #puzzle=<id> opens /play in Ballistic Lock Puzzle mode
  const puzzleMatch = hash.match(/puzzle=([A-Za-z0-9_-]+)/);
  if (puzzleMatch && puzzleMatch[1]) {
    return {
      route: "play",
      replayParam: null,
      deckParam: null,
      puzzleParam: puzzleMatch[1],
    };
  }

  // 3. #deck=<base64url> opens /decks with imported deck
  const deckMatch = hash.match(/deck=([A-Za-z0-9_-]+)/);
  if (deckMatch && deckMatch[1]) {
    return {
      route: "decks",
      replayParam: null,
      deckParam: deckMatch[1],
      puzzleParam: null,
    };
  }

  // 4. Hash route (#/rules, #/cards, #/decks, #/play)
  if (hash.startsWith("#/")) {
    const hashPath = hash.slice(2).split("?")[0] ?? "";
    const matched = matchRouteSegment(hashPath);
    if (matched) {
      return { route: matched, replayParam: null, deckParam: null, puzzleParam: null };
    }
  }

  // 5. Pathname route (/rules, /cards, /decks, /play or /repo-subpath/play)
  const segments = loc.pathname.split("/").filter(Boolean);
  const lastSeg = segments[segments.length - 1] ?? "";
  const pathMatched = matchRouteSegment(lastSeg);
  if (pathMatched) {
    return { route: pathMatched, replayParam: null, deckParam: null, puzzleParam: null };
  }

  // 6. Default landing route
  return { route: "rules", replayParam: null, deckParam: null, puzzleParam: null };
}

export function navigateTo(route: RouteName, extraHash?: string): void {
  const targetHash = extraHash ? `#${extraHash}` : `#/${route}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }
}

export function buildReplayUrl(encodedReplay: string): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#replay=${encodedReplay}`;
}

export function buildDeckUrl(encodedDeck: string): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#deck=${encodedDeck}`;
}

export function buildPuzzleUrl(puzzleId: string): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#puzzle=${puzzleId}`;
}
