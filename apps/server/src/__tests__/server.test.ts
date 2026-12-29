import { STARTER_DECKS } from "@game/cards";
import { verifyReplay, type GameAction, type MatchReplay } from "@game/engine";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  createDefaultFormat,
  createMatchServer,
  type MatchServerHandle,
  type ServerMessage,
  type StateUpdateMessage,
} from "../index.js";

function openClient(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.once("open", () => resolve(ws));
    ws.once("error", (err) => reject(err));
  });
}

function createMessageQueue(ws: WebSocket): {
  next(timeoutMs?: number): Promise<ServerMessage>;
  waitClose(timeoutMs?: number): Promise<{ code: number; reason: string }>;
} {
  const buffer: ServerMessage[] = [];
  const waiters: Array<(msg: ServerMessage) => void> = [];
  let closed = false;
  let closeInfo: { code: number; reason: string } | null = null;
  const closeWaiters: Array<(info: { code: number; reason: string }) => void> = [];

  ws.on("message", (data) => {
    const text = typeof data === "string" ? data : data.toString("utf8");
    const parsed = JSON.parse(text) as ServerMessage;
    const waiter = waiters.shift();
    if (waiter) {
      waiter(parsed);
    } else {
      buffer.push(parsed);
    }
  });

  ws.on("close", (code, reasonBuf) => {
    closed = true;
    closeInfo = { code, reason: reasonBuf.toString("utf8") };
    while (closeWaiters.length > 0) {
      closeWaiters.shift()!(closeInfo);
    }
  });

  return {
    next(timeoutMs = 5000): Promise<ServerMessage> {
      const queued = buffer.shift();
      if (queued) return Promise.resolve(queued);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onMsg);
          if (idx >= 0) waiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
        }, timeoutMs);
        const onMsg = (msg: ServerMessage): void => {
          clearTimeout(timer);
          resolve(msg);
        };
        waiters.push(onMsg);
      });
    },
    waitClose(timeoutMs = 5000): Promise<{ code: number; reason: string }> {
      if (closed && closeInfo) return Promise.resolve(closeInfo);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = closeWaiters.indexOf(onClose);
          if (idx >= 0) closeWaiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for WebSocket close after ${timeoutMs}ms`));
        }, timeoutMs);
        const onClose = (info: { code: number; reason: string }): void => {
          clearTimeout(timer);
          resolve(info);
        };
        closeWaiters.push(onClose);
      });
    },
  };
}

function assertStrictlyRedacted(update: StateUpdateMessage, expectedSeat: 0 | 1): void {
  const obs = update.observation as unknown as Record<string, unknown>;
  expect(obs.viewer).toBe(expectedSeat);
  expect("rng" in obs).toBe(false);
  expect("players" in obs).toBe(false);

  const self = obs.self as Record<string, unknown>;
  const opponent = obs.opponent as Record<string, unknown>;

  expect("deck" in self).toBe(false);
  expect(typeof self.deckCount).toBe("number");
  expect(Array.isArray(self.hand)).toBe(true);

  expect("deck" in opponent).toBe(false);
  expect("hand" in opponent).toBe(false);
  expect(Array.isArray(opponent.resourcedCardNumIds)).toBe(true);
  expect("nextPlayDiscount" in opponent).toBe(false);
  expect(typeof opponent.handCount).toBe("number");
  expect(typeof opponent.deckCount).toBe("number");

  if (update.observation.phase === "GAME_OVER") {
    expect(update.legalActions).toEqual([]);
  } else if (update.observation.activePlayer === expectedSeat) {
    expect(update.legalActions.length).toBeGreaterThan(0);
  } else {
    expect(update.legalActions).toEqual([]);
  }
}

describe("Authoritative WebSocket Match Server", () => {
  let server: MatchServerHandle | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("rejects clients with mismatched formatHash and closes socket", async () => {
    const format = createDefaultFormat();
    server = await createMatchServer({ port: 0, format });

    const ws = await openClient(server.port);
    const q = createMessageQueue(ws);

    ws.send(
      JSON.stringify({
        type: "HELLO",
        engineSemver: format.engineSemver,
        formatId: format.formatId,
        formatHash: "0000000000000000000000000000000000000000000000000000000000000000",
        playerName: "BadClient",
      }),
    );

    const msg = await q.next();
    expect(msg.type).toBe("ERROR");
    if (msg.type === "ERROR") {
      expect(msg.code).toBe("FORMAT_HASH_MISMATCH");
    }

    const close = await q.waitClose();
    expect(close.code).toBe(1008);
  });

  it("rejects clients with mismatched engineSemver and closes socket", async () => {
    const format = createDefaultFormat();
    server = await createMatchServer({ port: 0, format });

    const ws = await openClient(server.port);
    const q = createMessageQueue(ws);

    ws.send(
      JSON.stringify({
        type: "HELLO",
        engineSemver: "9.9.9",
        formatId: format.formatId,
        formatHash: format.formatHash,
        playerName: "OldClient",
      }),
    );

    const msg = await q.next();
    expect(msg.type).toBe("ERROR");
    if (msg.type === "ERROR") {
      expect(msg.code).toBe("ENGINE_VERSION_MISMATCH");
    }

    const close = await q.waitClose();
    expect(close.code).toBe(1008);
  });

  it("runs a full redacted human-vs-badged-bot match to GAME_OVER and exports a verified replay", async () => {
    const format = createDefaultFormat();
    server = await createMatchServer({ port: 0, format });

    const deck0 = STARTER_DECKS[0]!;
    const deck1 = STARTER_DECKS[1]!;

    const ws0 = await openClient(server.port);
    const ws1 = await openClient(server.port);
    const q0 = createMessageQueue(ws0);
    const q1 = createMessageQueue(ws1);

    ws0.send(
      JSON.stringify({
        type: "HELLO",
        engineSemver: format.engineSemver,
        formatId: format.formatId,
        formatHash: format.formatHash,
        playerName: "Alice",
        isBot: false,
        roomId: "test-room-1",
        seed: 424242,
        deck: {
          colonyId: deck0.colonyId,
          directorId: deck0.directorId,
          mainDeck: deck0.mainDeck,
        },
      }),
    );

    const welcome0 = await q0.next();
    expect(welcome0.type).toBe("WELCOME");
    if (welcome0.type === "WELCOME") {
      expect(welcome0.seat).toBe(0);
      expect(welcome0.displayName).toBe("Alice");
      expect(welcome0.formatHash).toBe(format.formatHash);
    }

    ws1.send(
      JSON.stringify({
        type: "HELLO",
        engineSemver: format.engineSemver,
        formatId: format.formatId,
        formatHash: format.formatHash,
        playerName: "RandomBot",
        isBot: true,
        botId: "random-v0.1",
        roomId: "test-room-1",
        deck: {
          colonyId: deck1.colonyId,
          directorId: deck1.directorId,
          mainDeck: deck1.mainDeck,
        },
      }),
    );

    const welcome1 = await q1.next();
    expect(welcome1.type).toBe("WELCOME");
    if (welcome1.type === "WELCOME") {
      expect(welcome1.seat).toBe(1);
      expect(welcome1.displayName).toBe("[BOT: random-v0.1] RandomBot");
      const botParticipant = welcome1.participants.find((p) => p.seat === 1);
      expect(botParticipant).toBeDefined();
      expect(botParticipant?.isBot).toBe(true);
      expect(botParticipant?.badge).toBe("[BOT: random-v0.1]");
    }

    // Play the complete match to GAME_OVER
    let prng = 1337;
    const nextRand = (): number => {
      prng = (Math.imul(prng, 1664525) + 1013904223) >>> 0;
      return prng;
    };

    let stateUpdatesSeen = 0;
    let replay0: MatchReplay | null = null;
    let replay1: MatchReplay | null = null;
    let winner0: 0 | 1 | null = null;
    let winner1: 0 | 1 | null = null;

    // Test out-of-turn rejection once on initial state
    let testedOutOfTurn = false;

    for (let stepCount = 0; stepCount < 2000; stepCount++) {
      const [m0, m1] = await Promise.all([q0.next(), q1.next()]);

      if (m0.type === "MATCH_OVER" && m1.type === "MATCH_OVER") {
        replay0 = m0.replay;
        replay1 = m1.replay;
        winner0 = m0.winner;
        winner1 = m1.winner;
        break;
      }

      expect(m0.type).toBe("STATE_UPDATE");
      expect(m1.type).toBe("STATE_UPDATE");
      if (m0.type !== "STATE_UPDATE" || m1.type !== "STATE_UPDATE") {
        throw new Error("Expected STATE_UPDATE for both seats");
      }

      stateUpdatesSeen++;

      // Verify bot badge is present in participants on every update
      const botP = m0.participants.find((p) => p.seat === 1);
      expect(botP?.isBot).toBe(true);
      expect(botP?.badge).toBe("[BOT: random-v0.1]");

      // Verify strict state redaction on every update for both seats
      assertStrictlyRedacted(m0, 0);
      assertStrictlyRedacted(m1, 1);

      if (m0.observation.phase === "GAME_OVER") {
        // Next message pair will be MATCH_OVER
        continue;
      }

      const activeSeat = m0.observation.activePlayer;
      const activeWs = activeSeat === 0 ? ws0 : ws1;
      const inactiveWs = activeSeat === 0 ? ws1 : ws0;
      const inactiveQ = activeSeat === 0 ? q1 : q0;
      const legalActions: GameAction[] =
        activeSeat === 0 ? m0.legalActions : m1.legalActions;

      if (!testedOutOfTurn) {
        testedOutOfTurn = true;
        inactiveWs.send(JSON.stringify({ type: "ACTION", action: { type: "PASS" } }));
        const errMsg = await inactiveQ.next();
        expect(errMsg.type).toBe("ERROR");
        if (errMsg.type === "ERROR") {
          expect(errMsg.code).toBe("NOT_YOUR_TURN");
        }
      }

      const chosen = legalActions[nextRand() % legalActions.length]!;
      activeWs.send(JSON.stringify({ type: "ACTION", action: chosen }));
    }

    expect(stateUpdatesSeen).toBeGreaterThan(5);
    expect(replay0).not.toBeNull();
    expect(replay1).not.toBeNull();
    expect(winner0).toBe(winner1);
    expect(replay0).toEqual(replay1);

    const verified = verifyReplay(replay0!, format);
    expect(verified.ok).toBe(true);
    expect(verified.computedHash).toBe(replay0!.terminalStateHash);
    expect(verified.finalState.phase).toBe("GAME_OVER");
    expect(verified.finalState.winner).toBe(winner0);
    expect(replay0!.players[1].isBot).toBe(true);
    expect(replay0!.players[1].botId).toBe("random-v0.1");
    expect(replay0!.players[1].name).toContain("[BOT: random-v0.1]");

    ws0.close();
    ws1.close();
  }, 30000);
});
