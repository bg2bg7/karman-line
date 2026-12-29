/// <reference lib="webworker" />

import {
  analyzeReplayBallisticLock,
  determinizeObservation,
  GreedyHeuristicBot,
  HybridIsmctsBot,
  RandomBot,
  type BotAgent,
} from "@game/bots";
import { ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH } from "@game/cards";
import {
  compileFormat,
  computeEffectiveCost,
  createMatch,
  decodeReplayFromBase64Url,
  encodeReplayToBase64Url,
  getLegalActions,
  hashGameState,
  redactStateForPlayer,
  step,
  verifyReplay,
  type CompiledFormat,
  type GameAction,
  type GameState,
  type MatchReplay,
  type MatchSetupConfig,
  type PlayerId,
  type PlayerObservation,
} from "@game/engine";
import type {
  ActionLogEntry,
  BotKind,
  ReplayVerificationInfo,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from "./protocol";

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

const FORMAT: CompiledFormat = compileFormat({
  formatId: ZERO_MARGIN_FORMAT.formatId,
  formatHash: ZERO_MARGIN_FORMAT.formatHash,
  rulesFlags: ZERO_MARGIN_FORMAT.rulesFlags,
  cards: ZERO_MARGIN_MECH,
});

let currentState: GameState | null = null;
let currentConfig: MatchSetupConfig | null = null;
let actionHistory: GameAction[] = [];
let actionLog: ActionLogEntry[] = [];
let currentBot: BotAgent = new GreedyHeuristicBot();
let botStepCounter = 0;

// Replay viewer cache
let replayStates: GameState[] = [];
let replayActionLog: ActionLogEntry[] = [];
let replayVerification: ReplayVerificationInfo | null = null;

function createBot(kind: BotKind): BotAgent {
  if (kind === "random") return new RandomBot();
  if (kind === "ismcts") return new HybridIsmctsBot();
  return new GreedyHeuristicBot();
}

function cardLabel(cardNumId: number): string {
  const mech = FORMAT.cardsByNumId[cardNumId];
  return mech ? mech.id : `#${cardNumId}`;
}

function formatActionSummary(state: GameState, action: GameAction): string {
  const actor = state.players[state.activePlayer];
  switch (action.type) {
    case "KEEP_HAND":
      return "Kept opening hand";
    case "MULLIGAN": {
      const count = action.cardIndices ? action.cardIndices.length : 6;
      return `Mulliganed ${count} card${count === 1 ? "" : "s"}`;
    }
    case "SETUP_RESOURCE":
      return `Resourced 2 starting cards (${action.cardIndices.join(", ")})`;
    case "PLAY_CARD": {
      const cardNumId = actor.hand[action.handIndex];
      const label = cardNumId !== undefined ? cardLabel(cardNumId) : `hand[${action.handIndex}]`;
      return `Played ${label}`;
    }
    case "ATTACK": {
      const targetStr =
        action.defender.kind === "COLONY" ? "Enemy Colony" : `Unit #${action.defender.uid}`;
      return `Attacked ${targetStr} with Unit #${action.attackerUid}`;
    }
    case "ACTIVATE_DIRECTOR":
      return `Activated Director (${cardLabel(actor.directorCardNumId)})`;
    case "DEPLOY_DIRECTOR":
      return `Deployed Director (${cardLabel(actor.directorCardNumId)})`;
    case "CLAIM_PRIORITY":
      return "Claimed Priority";
    case "PASS":
      return "Passed";
    case "AMBUSH_ATTACK":
      return `Hot-Drop attacked Unit #${action.defenderUid}`;
    case "SKIP_AMBUSH":
      return "Skipped Hot-Drop";
    case "DISCARD_CARD": {
      const cardNumId = actor.hand[action.handIndex];
      return `Discarded ${cardNumId !== undefined ? cardLabel(cardNumId) : `hand[${action.handIndex}]`}`;
    }
    case "REGROUP_RESOURCE": {
      const cardNumId = actor.hand[action.handIndex];
      return `Resourced ${cardNumId !== undefined ? cardLabel(cardNumId) : `hand[${action.handIndex}]`}`;
    }
    case "SKIP_RESOURCE":
      return "Skipped Regroup resource";
  }
}

function computeHandEffectiveCosts(state: GameState, viewer: PlayerId): Record<number, number> {
  const costs: Record<number, number> = {};
  const hand = state.players[viewer].hand;
  for (let i = 0; i < hand.length; i++) {
    const numId = hand[i]!;
    costs[numId] = computeEffectiveCost(state, viewer, numId, FORMAT);
  }
  return costs;
}

function postMessageOut(msg: WorkerOutboundMessage): void {
  ctx.postMessage(msg);
}

async function emitLiveState(botThinking: boolean): Promise<void> {
  if (!currentState || !currentConfig) return;
  const obs = redactStateForPlayer(currentState, 0);
  const legalActions =
    currentState.phase !== "GAME_OVER" && currentState.activePlayer === 0
      ? getLegalActions(currentState, FORMAT)
      : [];
  const effectiveCosts = computeHandEffectiveCosts(currentState, 0);

  let terminalStateHash: string | undefined;
  let replayEncoded: string | undefined;
  if (currentState.phase === "GAME_OVER") {
    terminalStateHash = hashGameState(currentState);
    const replay: MatchReplay = {
      v: 1,
      engineSemver: FORMAT.engineSemver,
      formatId: FORMAT.formatId,
      formatHash: FORMAT.formatHash,
      seed: currentConfig.seed,
      players: currentConfig.players,
      actions: actionHistory,
      terminalStateHash,
    };
    try {
      replayEncoded = await encodeReplayToBase64Url(replay);
    } catch {
      // CompressionStream fallback ignored if unavailable
    }
  }

  const out: WorkerOutboundMessage = {
    type: "STATE_UPDATE",
    obs,
    legalActions,
    effectiveCosts,
    actionLog: actionLog.slice(-120),
    botThinking,
  };
  if (terminalStateHash !== undefined) out.terminalStateHash = terminalStateHash;
  if (replayEncoded !== undefined) out.replayEncoded = replayEncoded;
  postMessageOut(out);
}

async function runBotLoopIfNeeded(): Promise<void> {
  if (!currentState || !currentConfig) return;

  let guard = 0;
  while (
    currentState.phase !== "GAME_OVER" &&
    currentState.activePlayer === 1 &&
    guard < 128
  ) {
    guard++;
    const botLegal = getLegalActions(currentState, FORMAT);
    if (botLegal.length === 0) break;

    const botObs = redactStateForPlayer(currentState, 1);
    const seed = ((currentConfig.seed + ++botStepCounter * 7919) >>> 0) || 1;
    const chosen = currentBot.chooseAction(
      botObs,
      botLegal,
      { maxIterations: 96, maxMs: 120, seed },
      FORMAT,
    );

    const summary = formatActionSummary(currentState, chosen);
    const prevRound = currentState.round;
    const prevPlayer = currentState.activePlayer;
    const prevPly = currentState.ply;

    currentState = step(currentState, chosen, FORMAT);
    actionHistory.push(chosen);
    actionLog.push({
      ply: prevPly + 1,
      round: prevRound,
      player: prevPlayer,
      summary,
    });
  }

  await emitLiveState(false);
}

async function handleStartMatch(config: MatchSetupConfig, botKind: BotKind): Promise<void> {
  replayStates = [];
  replayActionLog = [];
  replayVerification = null;

  currentConfig = config;
  currentBot = createBot(botKind);
  botStepCounter = 0;
  actionHistory = [];
  actionLog = [];
  currentState = createMatch(FORMAT, config);

  await runBotLoopIfNeeded();
}

async function handleLoadPuzzle(observation: PlayerObservation): Promise<void> {
  replayStates = [];
  replayActionLog = [];
  replayVerification = null;

  const detState = determinizeObservation(observation, FORMAT, 0x50555a5a);
  currentState = detState;
  currentConfig = {
    seed: 0x50555a5a,
    openDecklists: observation.openDecklists,
    players: [
      {
        name: "Commander (Puzzle)",
        isBot: false,
        colonyId: cardLabel(detState.players[0].colonyCardNumId),
        directorId: cardLabel(detState.players[0].directorCardNumId),
        mainDeck: detState.players[0].startingDeck.map(cardLabel),
      },
      {
        name: "Adversary (Puzzle)",
        isBot: true,
        botId: "ismcts",
        colonyId: cardLabel(detState.players[1].colonyCardNumId),
        directorId: cardLabel(detState.players[1].directorCardNumId),
        mainDeck: detState.players[1].startingDeck.map(cardLabel),
      },
    ],
  };
  currentBot = new HybridIsmctsBot();
  botStepCounter = 0;
  actionHistory = [];
  actionLog = [];

  await emitLiveState(false);
}

async function handleHumanAction(action: GameAction): Promise<void> {
  if (!currentState || !currentConfig) {
    throw new Error("No active match running.");
  }
  if (currentState.phase === "GAME_OVER") {
    return;
  }
  if (currentState.activePlayer !== 0) {
    return;
  }

  const summary = formatActionSummary(currentState, action);
  const prevRound = currentState.round;
  const prevPlayer = currentState.activePlayer;
  const prevPly = currentState.ply;

  currentState = step(currentState, action, FORMAT);
  actionHistory.push(action);
  actionLog.push({
    ply: prevPly + 1,
    round: prevRound,
    player: prevPlayer,
    summary,
  });

  if (currentState.phase !== "GAME_OVER" && currentState.activePlayer === 1) {
    await emitLiveState(true);
    await runBotLoopIfNeeded();
  } else {
    await emitLiveState(false);
  }
}

async function handleExportReplay(): Promise<void> {
  if (!currentState || !currentConfig) {
    throw new Error("No active match to export.");
  }
  const terminalStateHash = hashGameState(currentState);
  const replay: MatchReplay = {
    v: 1,
    engineSemver: FORMAT.engineSemver,
    formatId: FORMAT.formatId,
    formatHash: FORMAT.formatHash,
    seed: currentConfig.seed,
    openDecklists: currentState.openDecklists,
    players: currentConfig.players,
    actions: actionHistory,
    terminalStateHash,
  };
  const encoded = await encodeReplayToBase64Url(replay);
  postMessageOut({
    type: "REPLAY_EXPORTED",
    encoded,
    terminalStateHash,
  });
}

function emitReplayPly(ply: number, viewer: PlayerId): void {
  if (replayStates.length === 0 || !replayVerification) return;
  const clamped = Math.max(0, Math.min(replayStates.length - 1, ply));
  const state = replayStates[clamped]!;
  const obs = redactStateForPlayer(state, viewer);
  const effectiveCosts = computeHandEffectiveCosts(state, viewer);

  postMessageOut({
    type: "STATE_UPDATE",
    obs,
    legalActions: [],
    effectiveCosts,
    actionLog: replayActionLog.slice(0, clamped),
    botThinking: false,
    terminalStateHash: replayVerification.computedTerminalHash,
    replayInfo: {
      ...replayVerification,
      currentPly: clamped,
    },
  });
}

async function handleLoadReplay(encoded: string, viewer: PlayerId): Promise<void> {
  const replay = await decodeReplayFromBase64Url(encoded);
  const verification = verifyReplay(replay, FORMAT);

  const states: GameState[] = [];
  const logs: ActionLogEntry[] = [];
  let state = createMatch(FORMAT, {
    seed: replay.seed,
    openDecklists: replay.openDecklists ?? true,
    players: replay.players,
  });
  states.push(state);

  for (let i = 0; i < replay.actions.length; i++) {
    const act = replay.actions[i]!;
    const summary = formatActionSummary(state, act);
    const prevRound = state.round;
    const prevPlayer = state.activePlayer;
    try {
      state = step(state, act, FORMAT);
      states.push(state);
      logs.push({
        ply: i + 1,
        round: prevRound,
        player: prevPlayer,
        summary,
      });
    } catch {
      break;
    }
  }

  let analysis: ReplayVerificationInfo["analysis"];
  try {
    analysis = analyzeReplayBallisticLock(replay, FORMAT, {
      maxPlies: 6,
      maxMsPerPly: 50,
      fullScan: true,
    });
  } catch {
    // Non-fatal if replay is truncated or incompatible
  }

  replayStates = states;
  replayActionLog = logs;
  const info: ReplayVerificationInfo = {
    ok: verification.ok,
    formatHashMatch: replay.formatHash === FORMAT.formatHash,
    expectedTerminalHash: replay.terminalStateHash,
    computedTerminalHash: verification.computedHash,
    totalPlies: states.length - 1,
    currentPly: states.length - 1,
  };
  if (verification.error !== undefined) {
    info.error = verification.error;
  }
  if (analysis !== undefined) {
    info.analysis = analysis;
  }
  replayVerification = info;

  emitReplayPly(states.length - 1, viewer);
}

ctx.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  void (async () => {
    try {
      switch (msg.type) {
        case "START_MATCH":
          await handleStartMatch(msg.config, msg.botKind);
          break;
        case "LOAD_PUZZLE":
          await handleLoadPuzzle(msg.observation);
          break;
        case "HUMAN_ACTION":
          await handleHumanAction(msg.action);
          break;
        case "EXPORT_REPLAY":
          await handleExportReplay();
          break;
        case "LOAD_REPLAY":
          await handleLoadReplay(msg.encoded, msg.viewer);
          break;
        case "SEEK_REPLAY":
          emitReplayPly(msg.ply, msg.viewer);
          break;
      }
    } catch (err) {
      postMessageOut({
        type: "ERROR",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  })();
};
