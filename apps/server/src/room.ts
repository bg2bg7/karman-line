import { STARTER_DECKS } from "@game/cards";
import {
  canonicalJsonStringify,
  createMatch,
  getLegalActions,
  hashGameState,
  redactStateForPlayer,
  step,
  verifyReplay,
  type CompiledFormat,
  type GameAction,
  type GameState,
  type MatchDeckConfig,
  type MatchReplay,
  type PlayerId,
} from "@game/engine";
import { WebSocket } from "ws";
import {
  formatParticipant,
  type DeckPayload,
  type ErrorCode,
  type ErrorMessage,
  type HelloMessage,
  type MatchOverMessage,
  type ParticipantInfo,
  type ServerMessage,
  type StateUpdateMessage,
  type WelcomeMessage,
} from "./protocol.js";

interface SeatSlot {
  seat: PlayerId;
  socket: WebSocket;
  participant: ParticipantInfo;
  deckConfig: MatchDeckConfig;
}

export function sendServerMessage(socket: WebSocket, message: ServerMessage, onSent?: () => void): void {
  if (socket.readyState !== WebSocket.OPEN) {
    onSent?.();
    return;
  }
  const payload = JSON.stringify(message);
  if (onSent) {
    socket.send(payload, () => onSent());
  } else {
    socket.send(payload);
  }
}

export function rejectWithError(
  socket: WebSocket,
  code: ErrorCode,
  message: string,
  closeSocket: boolean,
): void {
  const err: ErrorMessage = { type: "ERROR", code, message };
  if (closeSocket) {
    sendServerMessage(socket, err, () => {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close(1008, code);
      }
    });
  } else {
    sendServerMessage(socket, err);
  }
}

/**
 * Validates that a deck payload references only known cards in the compiled format.
 */
function validateDeckPayload(
  deck: DeckPayload,
  format: CompiledFormat,
): { ok: true } | { ok: false; message: string } {
  const colonyNum = format.idToNumId[deck.colonyId];
  if (colonyNum === undefined || format.cardsByNumId[colonyNum]?.cardType !== "COLONY") {
    return { ok: false, message: `Unknown or invalid colonyId: ${deck.colonyId}` };
  }
  const directorNum = format.idToNumId[deck.directorId];
  if (directorNum === undefined || format.cardsByNumId[directorNum]?.cardType !== "DIRECTOR") {
    return { ok: false, message: `Unknown or invalid directorId: ${deck.directorId}` };
  }
  if (deck.mainDeck.length === 0) {
    return { ok: false, message: "mainDeck must not be empty" };
  }
  for (const cardId of deck.mainDeck) {
    const numId = format.idToNumId[cardId];
    const card = numId !== undefined ? format.cardsByNumId[numId] : undefined;
    if (!card || (card.cardType !== "UNIT" && card.cardType !== "EVENT")) {
      return { ok: false, message: `Invalid mainDeck card id: ${cardId}` };
    }
  }
  return { ok: true };
}

function getDefaultDeck(seat: PlayerId): DeckPayload {
  const starter = STARTER_DECKS[seat % STARTER_DECKS.length] ?? STARTER_DECKS[0];
  if (!starter) {
    throw new Error("No starter decks available");
  }
  return {
    colonyId: starter.colonyId,
    directorId: starter.directorId,
    mainDeck: [...starter.mainDeck],
  };
}

/**
 * Authoritative two-player match room running @game/engine.
 * Enforces handshake compatibility, strict action legality, redacted player
 * observations, explicit bot badging, and verified terminal replay export.
 */
export class MatchRoom {
  readonly roomId: string;
  readonly format: CompiledFormat;
  readonly rated: boolean;
  readonly openDecklists: boolean;
  private seed: number;
  private state: GameState | null = null;
  private readonly actionHistory: GameAction[] = [];
  private readonly seats: [SeatSlot | null, SeatSlot | null] = [null, null];
  private finalReplay: MatchReplay | null = null;

  constructor(
    roomId: string,
    format: CompiledFormat,
    seed?: number,
    options?: { rated?: boolean; openDecklists?: boolean },
  ) {
    this.roomId = roomId;
    this.format = format;
    this.rated = options?.rated ?? true;
    // Rated matches always enforce Open Decklists; unrated Lobby Seeks may opt into Hidden List
    this.openDecklists = this.rated ? true : (options?.openDecklists ?? true);
    this.seed = seed !== undefined ? (seed >>> 0) || 1 : ((Date.now() >>> 0) || 1);
  }

  toLobbySeekInfo() {
    const creator = this.seats[0]?.participant.displayName ?? "Open Seat";
    return {
      roomId: this.roomId,
      creator,
      rated: this.rated,
      openDecklists: this.openDecklists,
      ...(!this.openDecklists ? { badge: "Hidden List" as const } : {}),
    };
  }

  getState(): GameState | null {
    return this.state;
  }

  getActions(): readonly GameAction[] {
    return this.actionHistory;
  }

  getReplay(): MatchReplay | null {
    return this.finalReplay;
  }

  getParticipants(): ParticipantInfo[] {
    const list: ParticipantInfo[] = [];
    if (this.seats[0]) list.push(this.seats[0].participant);
    if (this.seats[1]) list.push(this.seats[1].participant);
    return list;
  }

  isWaitingForPlayers(): boolean {
    return this.state === null && (this.seats[0] === null || this.seats[1] === null);
  }

  isEmpty(): boolean {
    return this.seats[0] === null && this.seats[1] === null;
  }

  /**
   * Validates handshake fields against this room's authoritative CompiledFormat.
   */
  validateHandshake(hello: HelloMessage): { ok: true } | { ok: false; code: ErrorCode; message: string } {
    if (hello.engineSemver !== this.format.engineSemver) {
      return {
        ok: false,
        code: "ENGINE_VERSION_MISMATCH",
        message: `Engine semver mismatch: client=${hello.engineSemver}, server=${this.format.engineSemver}`,
      };
    }

    if (hello.formatHash !== this.format.formatHash) {
      return {
        ok: false,
        code: "FORMAT_HASH_MISMATCH",
        message: `Format hash mismatch: client=${hello.formatHash}, server=${this.format.formatHash}`,
      };
    }

    if (hello.formatId !== this.format.formatId) {
      return {
        ok: false,
        code: "FORMAT_ID_MISMATCH",
        message: `Format ID mismatch: client=${hello.formatId}, server=${this.format.formatId}`,
      };
    }

    return { ok: true };
  }

  /**
   * Joins a client socket to the next available seat (0 or 1).
   * Starts the match and broadcasts initial redacted state when both seats are filled.
   */
  join(socket: WebSocket, hello: HelloMessage): PlayerId | null {
    const handshake = this.validateHandshake(hello);
    if (!handshake.ok) {
      rejectWithError(socket, handshake.code, handshake.message, true);
      return null;
    }

    const seat: PlayerId | null =
      this.seats[0] === null ? 0 : this.seats[1] === null ? 1 : null;
    if (seat === null) {
      rejectWithError(socket, "ROOM_FULL", `Room ${this.roomId} already has 2 players`, true);
      return null;
    }

    const deck = hello.deck ?? getDefaultDeck(seat);
    const deckCheck = validateDeckPayload(deck, this.format);
    if (!deckCheck.ok) {
      rejectWithError(socket, "INVALID_DECK", deckCheck.message, true);
      return null;
    }

    if (seat === 0 && hello.seed !== undefined) {
      this.seed = (hello.seed >>> 0) || 1;
    }

    const participant = formatParticipant(seat, hello.playerName, hello.isBot, hello.botId);
    const deckConfig: MatchDeckConfig = {
      name: participant.displayName,
      isBot: participant.isBot,
      colonyId: deck.colonyId,
      directorId: deck.directorId,
      mainDeck: [...deck.mainDeck],
    };
    if (participant.botId !== undefined) {
      deckConfig.botId = participant.botId;
    }

    this.seats[seat] = {
      seat,
      socket,
      participant,
      deckConfig,
    };

    const welcome: WelcomeMessage = {
      type: "WELCOME",
      roomId: this.roomId,
      seat,
      displayName: participant.displayName,
      formatHash: this.format.formatHash,
      engineSemver: this.format.engineSemver,
      rated: this.rated,
      openDecklists: this.openDecklists,
      participants: this.getParticipants(),
    };
    sendServerMessage(socket, welcome);

    if (this.seats[0] !== null && this.seats[1] !== null && this.state === null) {
      this.startMatch();
    }

    return seat;
  }

  /**
   * Handles a socket disconnecting from this room.
   */
  leave(seat: PlayerId): void {
    if (this.state === null) {
      this.seats[seat] = null;
    }
  }

  /**
   * Validates and applies an incoming ACTION from the given seat.
   */
  handleAction(seat: PlayerId, action: GameAction): void {
    const slot = this.seats[seat];
    if (!slot) return;

    if (this.state === null) {
      rejectWithError(slot.socket, "MATCH_NOT_STARTED", "Match has not started yet", false);
      return;
    }

    if (this.state.phase === "GAME_OVER") {
      rejectWithError(slot.socket, "MATCH_OVER", "Match is already over", false);
      return;
    }

    if (this.state.activePlayer !== seat) {
      rejectWithError(
        slot.socket,
        "NOT_YOUR_TURN",
        `It is player ${this.state.activePlayer}'s turn, not player ${seat}'s`,
        false,
      );
      return;
    }

    const legalActions = getLegalActions(this.state, this.format);
    const incomingCanonical = canonicalJsonStringify(action);
    const matchedAction = legalActions.find(
      (candidate) => canonicalJsonStringify(candidate) === incomingCanonical,
    );

    if (!matchedAction) {
      rejectWithError(
        slot.socket,
        "ILLEGAL_ACTION",
        `Action ${action.type} is not legal in current state (phase=${this.state.phase})`,
        false,
      );
      return;
    }

    this.state = step(this.state, matchedAction, this.format);
    this.actionHistory.push(matchedAction);

    this.broadcastState();

    if (this.state.phase === "GAME_OVER") {
      this.finalizeMatch();
    }
  }

  private startMatch(): void {
    const seat0 = this.seats[0];
    const seat1 = this.seats[1];
    if (!seat0 || !seat1) return;

    this.actionHistory.length = 0;
    this.finalReplay = null;
    this.state = createMatch(this.format, {
      seed: this.seed,
      players: [seat0.deckConfig, seat1.deckConfig],
      openDecklists: this.openDecklists,
    });

    this.broadcastState();
  }

  private broadcastState(): void {
    if (this.state === null) return;

    const participants = this.getParticipants();
    const activeLegalActions =
      this.state.phase === "GAME_OVER" ? [] : getLegalActions(this.state, this.format);

    for (const seat of [0, 1] as const) {
      const slot = this.seats[seat];
      if (!slot) continue;

      const observation = redactStateForPlayer(this.state, seat, this.openDecklists);
      const legalActions =
        this.state.phase !== "GAME_OVER" && this.state.activePlayer === seat
          ? activeLegalActions
          : [];

      const update: StateUpdateMessage = {
        type: "STATE_UPDATE",
        observation,
        legalActions,
        participants,
      };
      sendServerMessage(slot.socket, update);
    }
  }

  private finalizeMatch(): void {
    const seat0 = this.seats[0];
    const seat1 = this.seats[1];
    if (this.state === null || !seat0 || !seat1) return;

    const replay: MatchReplay = {
      v: 1,
      engineSemver: this.format.engineSemver,
      formatId: this.format.formatId,
      formatHash: this.format.formatHash,
      openDecklists: this.openDecklists,
      seed: this.seed,
      players: [seat0.deckConfig, seat1.deckConfig],
      actions: this.actionHistory.slice(),
      terminalStateHash: hashGameState(this.state),
    };

    const verification = verifyReplay(replay, this.format);
    if (!verification.ok) {
      const errMsg = verification.error ?? "Replay verification failed";
      rejectWithError(seat0.socket, "REPLAY_VERIFICATION_FAILED", errMsg, false);
      rejectWithError(seat1.socket, "REPLAY_VERIFICATION_FAILED", errMsg, false);
      return;
    }

    this.finalReplay = replay;
    const winner: PlayerId = this.state.winner ?? 0;
    const participants = this.getParticipants();
    const over: MatchOverMessage = {
      type: "MATCH_OVER",
      winner,
      replay,
      participants,
    };

    sendServerMessage(seat0.socket, over);
    sendServerMessage(seat1.socket, over);
  }
}
