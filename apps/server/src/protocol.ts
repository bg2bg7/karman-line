import type {
  GameAction,
  MatchReplay,
  PlayerId,
  PlayerObservation,
} from "@game/engine";

export interface DeckPayload {
  colonyId: string;
  directorId: string;
  mainDeck: string[];
}

export interface ParticipantInfo {
  seat: PlayerId;
  playerName: string;
  displayName: string;
  isBot: boolean;
  botId?: string;
  badge?: string;
}

export interface HelloMessage {
  type: "HELLO";
  engineSemver: string;
  formatId: string;
  formatHash: string;
  playerName: string;
  isBot?: boolean;
  botId?: string;
  deck?: DeckPayload;
  roomId?: string;
  seed?: number;
  /** True for Rated queue (always Open Decklists); false for unrated Lobby Seek */
  rated?: boolean;
  /** Defaults to true; may only be false when rated === false (displays Hidden List badge) */
  openDecklists?: boolean;
}

export interface ActionMessage {
  type: "ACTION";
  action: GameAction;
}

export interface ListSeeksMessage {
  type: "LIST_SEEKS";
}

export type ClientMessage = HelloMessage | ActionMessage | ListSeeksMessage;

export interface LobbySeekInfo {
  roomId: string;
  creator: string;
  rated: boolean;
  openDecklists: boolean;
  badge?: "Hidden List";
}

export interface WelcomeMessage {
  type: "WELCOME";
  roomId: string;
  seat: PlayerId;
  displayName: string;
  formatHash: string;
  engineSemver: string;
  rated: boolean;
  openDecklists: boolean;
  participants: ParticipantInfo[];
}

export interface StateUpdateMessage {
  type: "STATE_UPDATE";
  observation: PlayerObservation;
  legalActions: GameAction[];
  participants: ParticipantInfo[];
}

export interface MatchOverMessage {
  type: "MATCH_OVER";
  winner: PlayerId;
  replay: MatchReplay;
  participants: ParticipantInfo[];
}

export interface SeeksListMessage {
  type: "SEEKS_LIST";
  seeks: LobbySeekInfo[];
}

export type ErrorCode =
  | "INVALID_JSON"
  | "INVALID_MESSAGE"
  | "ENGINE_VERSION_MISMATCH"
  | "FORMAT_ID_MISMATCH"
  | "FORMAT_HASH_MISMATCH"
  | "ROOM_FULL"
  | "NOT_JOINED"
  | "MATCH_NOT_STARTED"
  | "MATCH_OVER"
  | "NOT_YOUR_TURN"
  | "ILLEGAL_ACTION"
  | "INVALID_DECK"
  | "REPLAY_VERIFICATION_FAILED"
  | "INTERNAL_ERROR";

export interface ErrorMessage {
  type: "ERROR";
  code: string;
  message: string;
}

export type ServerMessage =
  | WelcomeMessage
  | StateUpdateMessage
  | MatchOverMessage
  | SeeksListMessage
  | ErrorMessage;

/**
 * Formats participant metadata and enforces explicit `[BOT: <botId>]` badging
 * for automated clients (Design Doc Section 18.2 / 19.3).
 */
export function formatParticipant(
  seat: PlayerId,
  playerName: string,
  isBot?: boolean,
  botId?: string,
): ParticipantInfo {
  const trimmedName = playerName.trim();

  if (isBot === true) {
    const resolvedBotId = (botId?.trim() || trimmedName || "unknown").trim();
    const badge = `[BOT: ${resolvedBotId}]`;
    const displayName =
      !trimmedName || trimmedName === resolvedBotId || trimmedName === badge
        ? badge
        : `${badge} ${trimmedName}`;

    return {
      seat,
      playerName: trimmedName || resolvedBotId,
      displayName,
      isBot: true,
      botId: resolvedBotId,
      badge,
    };
  }

  const resolvedName = trimmedName || `Player ${seat + 1}`;
  return {
    seat,
    playerName: resolvedName,
    displayName: resolvedName,
    isBot: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidDeckPayload(value: unknown): value is DeckPayload {
  if (!isRecord(value)) return false;
  if (typeof value.colonyId !== "string" || typeof value.directorId !== "string") {
    return false;
  }
  if (!Array.isArray(value.mainDeck)) return false;
  for (const id of value.mainDeck) {
    if (typeof id !== "string") return false;
  }
  return true;
}

export type ParseClientMessageResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; code: ErrorCode; message: string };

/**
 * Parses and validates a raw JSON string from a client WebSocket.
 */
export function parseClientMessage(raw: string): ParseClientMessageResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, code: "INVALID_JSON", message: "Message is not valid JSON" };
  }

  if (!isRecord(parsed) || typeof parsed.type !== "string") {
    return {
      ok: false,
      code: "INVALID_MESSAGE",
      message: "Message must be a JSON object with a string 'type' field",
    };
  }

  if (parsed.type === "HELLO") {
    if (
      typeof parsed.engineSemver !== "string" ||
      typeof parsed.formatId !== "string" ||
      typeof parsed.formatHash !== "string" ||
      typeof parsed.playerName !== "string"
    ) {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "HELLO requires string fields: engineSemver, formatId, formatHash, playerName",
      };
    }

    if (parsed.isBot !== undefined && typeof parsed.isBot !== "boolean") {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "HELLO field 'isBot' must be a boolean when provided",
      };
    }

    if (parsed.botId !== undefined && typeof parsed.botId !== "string") {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "HELLO field 'botId' must be a string when provided",
      };
    }

    if (parsed.roomId !== undefined && typeof parsed.roomId !== "string") {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "HELLO field 'roomId' must be a string when provided",
      };
    }

    if (
      parsed.seed !== undefined &&
      (typeof parsed.seed !== "number" || !Number.isFinite(parsed.seed))
    ) {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "HELLO field 'seed' must be a finite number when provided",
      };
    }

    if (parsed.deck !== undefined && !isValidDeckPayload(parsed.deck)) {
      return {
        ok: false,
        code: "INVALID_DECK",
        message: "HELLO field 'deck' must contain colonyId, directorId, and string[] mainDeck",
      };
    }

    if (parsed.rated !== undefined && typeof parsed.rated !== "boolean") {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "HELLO field 'rated' must be a boolean when provided",
      };
    }

    if (parsed.openDecklists !== undefined && typeof parsed.openDecklists !== "boolean") {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "HELLO field 'openDecklists' must be a boolean when provided",
      };
    }

    const hello: HelloMessage = {
      type: "HELLO",
      engineSemver: parsed.engineSemver,
      formatId: parsed.formatId,
      formatHash: parsed.formatHash,
      playerName: parsed.playerName,
    };
    if (parsed.isBot !== undefined) hello.isBot = parsed.isBot;
    if (parsed.botId !== undefined) hello.botId = parsed.botId;
    if (parsed.deck !== undefined) hello.deck = parsed.deck;
    if (parsed.roomId !== undefined) hello.roomId = parsed.roomId;
    if (parsed.seed !== undefined) hello.seed = parsed.seed;
    if (parsed.rated !== undefined) hello.rated = parsed.rated;
    if (parsed.openDecklists !== undefined) hello.openDecklists = parsed.openDecklists;

    return { ok: true, message: hello };
  }

  if (parsed.type === "LIST_SEEKS") {
    return { ok: true, message: { type: "LIST_SEEKS" } };
  }

  if (parsed.type === "ACTION") {
    if (!isRecord(parsed.action) || typeof parsed.action.type !== "string") {
      return {
        ok: false,
        code: "INVALID_MESSAGE",
        message: "ACTION requires an 'action' object with a string 'type' field",
      };
    }

    return {
      ok: true,
      message: {
        type: "ACTION",
        action: parsed.action as unknown as GameAction,
      },
    };
  }

  return {
    ok: false,
    code: "INVALID_MESSAGE",
    message: `Unsupported message type: ${parsed.type}`,
  };
}
