export type RouteName = "rules" | "cards" | "starters" | "decks" | "play";

export interface ParsedRoute {
  route: RouteName;
  replayParam: string | null;
  deckParam: string | null;
  puzzleParam: string | null;
  starterParam: string | null;
}

function matchRouteSegment(raw: string): RouteName | null {
  const cleaned = raw.replace(/^\/+|\/+$/g, "").toLowerCase();
  if (cleaned === "rules") return "rules";
  if (cleaned === "cards") return "cards";
  if (cleaned === "starters") return "starters";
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
      starterParam: null,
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
      starterParam: null,
    };
  }

  // 3. #deck=<base64url> opens /decks with imported deck
  const deckMatch = hash.match(/(?:^#|&)deck=([A-Za-z0-9_-]+)/);
  if (deckMatch && deckMatch[1]) {
    return {
      route: "decks",
      replayParam: null,
      deckParam: deckMatch[1],
      puzzleParam: null,
      starterParam: null,
    };
  }

  // 4. Hash route (#/rules, #/cards, #/starters, #/starters/<deckId>, #/decks, #/play)
  if (hash.startsWith("#/")) {
    const [rawPath = "", rawQuery = ""] = hash.slice(2).split("?");
    const parts = rawPath.split("/").filter(Boolean);
    const matched = matchRouteSegment(parts[0] ?? "");
    if (matched) {
      let starterParam: string | null = null;
      if (matched === "starters") {
        if (parts[1]) {
          starterParam = decodeURIComponent(parts[1]);
        } else if (rawQuery) {
          const params = new URLSearchParams(rawQuery);
          starterParam = params.get("deck");
        }
      }
      return {
        route: matched,
        replayParam: null,
        deckParam: null,
        puzzleParam: null,
        starterParam,
      };
    }
  }

  // 5. Pathname route (/rules, /cards, /starters, /decks, /play or /repo-subpath/starters)
  const segments = loc.pathname.split("/").filter(Boolean);
  const lastSeg = segments[segments.length - 1] ?? "";
  const pathMatched = matchRouteSegment(lastSeg);
  if (pathMatched) {
    return {
      route: pathMatched,
      replayParam: null,
      deckParam: null,
      puzzleParam: null,
      starterParam: null,
    };
  }

  // 6. Default landing route
  return {
    route: "rules",
    replayParam: null,
    deckParam: null,
    puzzleParam: null,
    starterParam: null,
  };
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
