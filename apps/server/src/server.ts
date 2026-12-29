import { ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH } from "@game/cards";
import { compileFormat, type CompiledFormat, type PlayerId } from "@game/engine";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import { parseClientMessage } from "./protocol.js";
import { MatchRoom, rejectWithError } from "./room.js";

export interface MatchServerOptions {
  port?: number;
  host?: string;
  format?: CompiledFormat;
}

export interface MatchServerHandle {
  wss: WebSocketServer;
  port: number;
  rooms: Map<string, MatchRoom>;
  close(): Promise<void>;
}

interface ClientSession {
  room: MatchRoom;
  seat: PlayerId;
}

/**
 * Compiles the default Zero Margin v0.1 format from @game/cards.
 */
export function createDefaultFormat(): CompiledFormat {
  return compileFormat({
    formatId: ZERO_MARGIN_FORMAT.formatId,
    formatHash: ZERO_MARGIN_FORMAT.formatHash,
    rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
    cards: ZERO_MARGIN_MECH,
  });
}

function rawDataToString(data: RawData): string {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data).toString("utf8");
}

/**
 * Starts an authoritative Karman Line WebSocket match server.
 * Supports `port: 0` for ephemeral OS-assigned port binding in tests.
 */
export async function createMatchServer(
  options?: MatchServerOptions,
): Promise<MatchServerHandle> {
  const format = options?.format ?? createDefaultFormat();
  const requestedPort = options?.port ?? 8787;
  const host = options?.host ?? "127.0.0.1";
  const rooms = new Map<string, MatchRoom>();
  let nextRoomSeq = 1;

  const wss = new WebSocketServer({ port: requestedPort, host });

  await new Promise<void>((resolve, reject) => {
    const onListening = (): void => {
      wss.off("error", onError);
      resolve();
    };
    const onError = (err: Error): void => {
      wss.off("listening", onListening);
      reject(err);
    };
    wss.once("listening", onListening);
    wss.once("error", onError);
  });

  const addr = wss.address();
  const boundPort = typeof addr === "object" && addr !== null ? addr.port : requestedPort;

  function findOrCreateRoom(
    requestedRoomId?: string,
    seed?: number,
    opts?: { rated?: boolean; openDecklists?: boolean },
  ): MatchRoom {
    if (requestedRoomId !== undefined && requestedRoomId.trim().length > 0) {
      const existing = rooms.get(requestedRoomId);
      if (existing) return existing;
      const created = new MatchRoom(requestedRoomId, format, seed, opts);
      rooms.set(requestedRoomId, created);
      return created;
    }

    const wantRated = opts?.rated ?? true;
    for (const room of rooms.values()) {
      if (room.isWaitingForPlayers() && room.rated === wantRated) {
        return room;
      }
    }

    const roomId = `room-${nextRoomSeq++}`;
    const created = new MatchRoom(roomId, format, seed, opts);
    rooms.set(roomId, created);
    return created;
  }

  wss.on("connection", (socket: WebSocket) => {
    let session: ClientSession | null = null;

    socket.on("message", (raw: RawData) => {
      const parsed = parseClientMessage(rawDataToString(raw));
      if (!parsed.ok) {
        rejectWithError(socket, parsed.code, parsed.message, false);
        return;
      }

      const msg = parsed.message;

      if (msg.type === "LIST_SEEKS") {
        const seeks = Array.from(rooms.values())
          .filter((r) => r.isWaitingForPlayers() && !r.rated)
          .map((r) => r.toLobbySeekInfo());
        socket.send(JSON.stringify({ type: "SEEKS_LIST", seeks }));
        return;
      }

      if (msg.type === "HELLO") {
        if (session !== null) {
          rejectWithError(socket, "INVALID_MESSAGE", "Client has already sent HELLO", false);
          return;
        }

        // Validate handshake before creating or modifying any room.
        if (msg.engineSemver !== format.engineSemver) {
          rejectWithError(
            socket,
            "ENGINE_VERSION_MISMATCH",
            `Engine semver mismatch: client=${msg.engineSemver}, server=${format.engineSemver}`,
            true,
          );
          return;
        }
        if (msg.formatHash !== format.formatHash) {
          rejectWithError(
            socket,
            "FORMAT_HASH_MISMATCH",
            `Format hash mismatch: client=${msg.formatHash}, server=${format.formatHash}`,
            true,
          );
          return;
        }
        if (msg.formatId !== format.formatId) {
          rejectWithError(
            socket,
            "FORMAT_ID_MISMATCH",
            `Format ID mismatch: client=${msg.formatId}, server=${format.formatId}`,
            true,
          );
          return;
        }

        const room = findOrCreateRoom(msg.roomId, msg.seed, {
          ...(msg.rated !== undefined ? { rated: msg.rated } : {}),
          ...(msg.openDecklists !== undefined ? { openDecklists: msg.openDecklists } : {}),
        });
        const seat = room.join(socket, msg);
        if (seat !== null) {
          session = { room, seat };
        }
        return;
      }

      if (msg.type === "ACTION") {
        if (session === null) {
          rejectWithError(socket, "NOT_JOINED", "Must complete HELLO handshake before sending ACTION", false);
          return;
        }
        session.room.handleAction(session.seat, msg.action);
      }
    });

    socket.on("close", () => {
      if (session !== null) {
        session.room.leave(session.seat);
        if (session.room.isEmpty()) {
          rooms.delete(session.room.roomId);
        }
        session = null;
      }
    });
  });

  async function close(): Promise<void> {
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve, reject) => {
      wss.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  return {
    wss,
    port: boundPort,
    rooms,
    close,
  };
}
