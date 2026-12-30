/// <reference lib="webworker" />

import {
  analyzeReplayBallisticLock,
  determinizeObservation,
  GreedyHeuristicBot,
  HybridIsmctsBot,
  proveBallisticLock,
  RandomBot,
  type BotAgent,
} from "@game/bots";
import { ZERO_MARGIN_FORMAT, ZERO_MARGIN_MECH, ZERO_MARGIN_META, type CardMeta } from "@game/cards";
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
  type TargetRef,
  type UnitInstance,
} from "@game/engine";
import type {
  ActionLogEntry,
  BallisticLockAlert,
  BotKind,
  BotSpeed,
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

const META_BY_ID = new Map<string, CardMeta>(ZERO_MARGIN_META.map((m) => [m.id, m]));

interface UndoSnapshot {
  state: GameState;
  actionHistoryLen: number;
  actionLogLen: number;
  botStepCounter: number;
}

let currentState: GameState | null = null;
let currentConfig: MatchSetupConfig | null = null;
let actionHistory: GameAction[] = [];
let actionLog: ActionLogEntry[] = [];
let undoStack: UndoSnapshot[] = [];
let currentBot: BotAgent = new GreedyHeuristicBot();
let currentBotSpeed: BotSpeed = "paced";
let botStepCounter = 0;
let matchGeneration = 0;

// Replay viewer cache
let replayStates: GameState[] = [];
let replayActionLog: ActionLogEntry[] = [];
let replayVerification: ReplayVerificationInfo | null = null;

function createBot(kind: BotKind): BotAgent {
  if (kind === "random") return new RandomBot();
  if (kind === "ismcts") return new HybridIsmctsBot();
  return new GreedyHeuristicBot();
}

function cardIdByNum(cardNumId: number): string {
  const mech = FORMAT.cardsByNumId[cardNumId];
  return mech ? mech.id : `#${cardNumId}`;
}

function cardMetaByNum(cardNumId: number): CardMeta | undefined {
  const mech = FORMAT.cardsByNumId[cardNumId];
  return mech ? META_BY_ID.get(mech.id) : undefined;
}

function cardNameByNum(cardNumId: number): string {
  const meta = cardMetaByNum(cardNumId);
  if (meta) return meta.name;
  const mech = FORMAT.cardsByNumId[cardNumId];
  if (mech?.id === "TOK-DRONE") return "Drone";
  if (mech?.id === "TOK-MICROSAT") return "Microsat";
  return mech ? mech.id : `Card #${cardNumId}`;
}

function allUnitsWithOwner(state: GameState): Array<{ unit: UnitInstance; owner: PlayerId; arena: "Orbital" | "Surface" }> {
  const out: Array<{ unit: UnitInstance; owner: PlayerId; arena: "Orbital" | "Surface" }> = [];
  for (const pid of [0, 1] as const) {
    for (const u of state.players[pid].orbital) out.push({ unit: u, owner: pid, arena: "Orbital" });
    for (const u of state.players[pid].surface) out.push({ unit: u, owner: pid, arena: "Surface" });
  }
  return out;
}

function findUnitByUid(state: GameState, uid: number): { unit: UnitInstance; owner: PlayerId; arena: "Orbital" | "Surface" } | undefined {
  return allUnitsWithOwner(state).find((x) => x.unit.uid === uid);
}

function unitEffectiveStats(unit: UnitInstance): { atk: number; maxHp: number; remHp: number } {
  const mech = FORMAT.cardsByNumId[unit.cardNumId];
  const baseAtk = mech && "atk" in mech ? mech.atk : 0;
  const baseHp = mech && "hp" in mech ? mech.hp : 0;
  const atk = Math.max(0, baseAtk + unit.plusOneCounters + unit.tempAtkMod);
  const maxHp = Math.max(1, baseHp + unit.plusOneCounters + unit.tempHpMod);
  const remHp = Math.max(0, maxHp - unit.damage);
  return { atk, maxHp, remHp };
}

function formatColonyName(state: GameState, player: PlayerId): string {
  const colName = cardNameByNum(state.players[player].colonyCardNumId);
  return player === 0 ? `Your Colony (${colName})` : `Bot Colony (${colName})`;
}

function formatTargetRefName(state: GameState, ref: TargetRef): string {
  if (ref.kind === "COLONY") return formatColonyName(state, ref.player);
  if (ref.kind === "ENEMY_RESOURCE") return "Enemy Resource";
  const found = findUnitByUid(state, ref.uid);
  if (found) return cardNameByNum(found.unit.cardNumId);
  return `Unit #${ref.uid}`;
}

function computeStateDiffResults(prev: GameState, next: GameState, action: GameAction): string[] {
  const results: string[] = [];
  const actor = prev.activePlayer;
  const actorLabel = actor === 0 ? "You" : "Bot";

  // 1. Colony HP changes
  for (const pid of [0, 1] as const) {
    const colMech = FORMAT.cardsByNumId[next.players[pid].colonyCardNumId];
    const maxHp = colMech && "hp" in colMech ? colMech.hp : 30;
    const prevDmg = prev.players[pid].colonyDamage;
    const nextDmg = next.players[pid].colonyDamage;
    const delta = nextDmg - prevDmg;
    if (delta !== 0) {
      const rem = Math.max(0, maxHp - nextDmg);
      const who = pid === 0 ? "Your Colony" : "Bot Colony";
      if (delta > 0) results.push(`${who} -${delta} HP (${rem}/${maxHp})`);
      else results.push(`${who} +${-delta} HP (${rem}/${maxHp})`);
    }
  }

  // 2. Unit changes (deployed/spawned, destroyed/bounced, damaged/healed/shielded/buffed)
  const prevUnits = new Map(allUnitsWithOwner(prev).map((x) => [x.unit.uid, x]));
  const nextUnits = new Map(allUnitsWithOwner(next).map((x) => [x.unit.uid, x]));

  // New units on board
  for (const [uid, entry] of nextUnits) {
    if (!prevUnits.has(uid)) {
      const name = cardNameByNum(entry.unit.cardNumId);
      const st = unitEffectiveStats(entry.unit);
      const isPlayedCard = action.type === "PLAY_CARD" || action.type === "DEPLOY_DIRECTOR";
      const verb = isPlayedCard && entry.owner === actor && results.length === 0 ? "Deployed" : "Spawned";
      results.push(`${verb} ${name} (${st.atk}/${st.maxHp}, ${entry.arena})`);
    }
  }

  // Existing units modified
  for (const [uid, prevEntry] of prevUnits) {
    const nextEntry = nextUnits.get(uid);
    const name = cardNameByNum(prevEntry.unit.cardNumId);
    if (!nextEntry) {
      // Check if returned to hand vs destroyed
      const prevHandLen = prev.players[prevEntry.owner].hand.length;
      const nextHandLen = next.players[prevEntry.owner].hand.length;
      const inNextHand = next.players[prevEntry.owner].hand.includes(prevEntry.unit.cardNumId);
      const inNextDiscard = next.players[prevEntry.owner].discard.includes(prevEntry.unit.cardNumId);
      if (nextHandLen > prevHandLen && inNextHand && !inNextDiscard) {
        results.push(`Returned ${name} to hand`);
      } else {
        results.push(`Destroyed ${name}`);
      }
      continue;
    }

    const pu = prevEntry.unit;
    const nu = nextEntry.unit;
    const dmgDelta = nu.damage - pu.damage;
    const st = unitEffectiveStats(nu);
    if (dmgDelta > 0) results.push(`${name} took ${dmgDelta} dmg (${st.remHp}/${st.maxHp} HP)`);
    else if (dmgDelta < 0) results.push(`${name} healed ${-dmgDelta} (${st.remHp}/${st.maxHp} HP)`);

    if (pu.hasShield && !nu.hasShield) results.push(`${name} Shield stripped`);
    else if (!pu.hasShield && nu.hasShield) results.push(`${name} gained Shield`);

    const counterDelta = nu.plusOneCounters - pu.plusOneCounters;
    if (counterDelta > 0) results.push(`${name} +${counterDelta}/+${counterDelta}`);

    const tempAtkDelta = nu.tempAtkMod - pu.tempAtkMod;
    const tempHpDelta = nu.tempHpMod - pu.tempHpMod;
    if (tempAtkDelta !== 0 || tempHpDelta !== 0) {
      const aStr = tempAtkDelta >= 0 ? `+${tempAtkDelta}` : `${tempAtkDelta}`;
      const hStr = tempHpDelta >= 0 ? `+${tempHpDelta}` : `${tempHpDelta}`;
      results.push(`${name} ${aStr}/${hStr} this round`);
    }

    if (
      action.type !== "ATTACK" &&
      action.type !== "AMBUSH_ATTACK" &&
      !pu.exhausted &&
      nu.exhausted &&
      next.round === prev.round
    ) {
      results.push(`Exhausted ${name}`);
    } else if (pu.exhausted && !nu.exhausted && next.round === prev.round) {
      results.push(`Readied ${name}`);
    }
  }

  // 3. Capacitor / Delta-V / Ramp / Draws (only within same round to avoid regroup noise)
  if (next.round === prev.round) {
    const pSelf = prev.players[actor];
    const nSelf = next.players[actor];
    if (pSelf.capacitor === 1 && nSelf.capacitor === 0) results.push("Spent Capacitor");
    if (pSelf.hasDeltaVCell && !nSelf.hasDeltaVCell) results.push("Spent ΔV Cell (+1)");
    const resGain = nSelf.totalResources - pSelf.totalResources;
    if (resGain > 0 && action.type !== "SETUP_RESOURCE" && action.type !== "REGROUP_RESOURCE") {
      results.push(`${actorLabel} +${resGain} Resource`);
    }
    const drawn = pSelf.deck.length - nSelf.deck.length;
    if (
      drawn > 0 &&
      action.type !== "MULLIGAN" &&
      action.type !== "SETUP_RESOURCE" &&
      action.type !== "REGROUP_RESOURCE"
    ) {
      results.push(`${actorLabel} drew ${drawn} card${drawn === 1 ? "" : "s"}`);
    }
  } else if (next.round > prev.round) {
    results.push(`Regroup complete → Round ${next.round} begins`);
  }

  if (next.phase === "GAME_OVER" && next.winner !== null) {
    results.push(next.winner === 0 ? "VICTORY — Bot Colony destroyed" : "DEFEAT — Your Colony destroyed");
  }

  return results;
}

function buildActionLogEntry(
  prevState: GameState,
  nextState: GameState,
  action: GameAction,
  ply: number,
): ActionLogEntry {
  const player = prevState.activePlayer;
  const actor = prevState.players[player];
  const round = prevState.round;
  const results = computeStateDiffResults(prevState, nextState, action);

  let summary = "";
  let cardId: string | undefined;
  let cardName: string | undefined;
  let directorFace: "COMMAND" | "DEPLOYED" | undefined;
  let effectText: string | undefined;
  let targets: string[] | undefined;
  const highlightUidSet = new Set<number>();
  let highlightColony: PlayerId | undefined;

  // Track newly spawned units on board for visual pulse
  const prevUidSet = new Set(allUnitsWithOwner(prevState).map((x) => x.unit.uid));
  for (const nu of allUnitsWithOwner(nextState)) {
    if (!prevUidSet.has(nu.unit.uid)) {
      highlightUidSet.add(nu.unit.uid);
    }
  }

  const extractTargets = (tList?: TargetRef[], optCostUid?: number): string[] | undefined => {
    const list: string[] = [];
    if (optCostUid !== undefined) {
      highlightUidSet.add(optCostUid);
      const cu = findUnitByUid(prevState, optCostUid);
      list.push(`Cost: ${cu ? cardNameByNum(cu.unit.cardNumId) : `Unit #${optCostUid}`}`);
    }
    if (tList) {
      for (const t of tList) {
        if (t.kind === "UNIT") highlightUidSet.add(t.uid);
        else if (t.kind === "COLONY") highlightColony = t.player;
        list.push(formatTargetRefName(prevState, t));
      }
    }
    return list.length > 0 ? list : undefined;
  };

  switch (action.type) {
    case "KEEP_HAND":
      summary = "Kept opening hand";
      break;
    case "MULLIGAN": {
      const count = action.cardIndices ? action.cardIndices.length : 6;
      summary = `Mulliganed ${count} card${count === 1 ? "" : "s"}`;
      break;
    }
    case "SETUP_RESOURCE": {
      const c0 = actor.hand[action.cardIndices[0]];
      const c1 = actor.hand[action.cardIndices[1]];
      const n0 = c0 !== undefined ? cardNameByNum(c0) : `#${action.cardIndices[0]}`;
      const n1 = c1 !== undefined ? cardNameByNum(c1) : `#${action.cardIndices[1]}`;
      summary = `Resourced ${n0} & ${n1}`;
      break;
    }
    case "PLAY_CARD": {
      const cardNumId = actor.hand[action.handIndex];
      if (cardNumId !== undefined) {
        cardId = cardIdByNum(cardNumId);
        cardName = cardNameByNum(cardNumId);
        const meta = cardMetaByNum(cardNumId);
        if (meta?.rulesText) effectText = meta.rulesText;
      }
      targets = extractTargets(action.targets, action.optionalCostUid);
      const tSuffix = targets ? ` → ${targets.join(", ")}` : "";
      summary = `Played ${cardName ?? `Card #${action.handIndex}`}${tSuffix}`;
      break;
    }
    case "ATTACK": {
      highlightUidSet.add(action.attackerUid);
      const atkEntry = findUnitByUid(prevState, action.attackerUid);
      if (atkEntry) {
        cardId = cardIdByNum(atkEntry.unit.cardNumId);
        cardName = cardNameByNum(atkEntry.unit.cardNumId);
        const mech = FORMAT.cardsByNumId[atkEntry.unit.cardNumId];
        if (mech?.cardType === "DIRECTOR") directorFace = "DEPLOYED";
        const meta = cardMetaByNum(atkEntry.unit.cardNumId);
        if (meta?.rulesText && /On Attack|Salvo|Triage|Bypass|Breach/i.test(meta.rulesText)) {
          effectText = meta.rulesText;
        }
      }
      if (action.defender.kind === "UNIT") {
        highlightUidSet.add(action.defender.uid);
      } else {
        highlightColony = player === 0 ? 1 : 0;
      }
      const defenderName =
        action.defender.kind === "COLONY"
          ? formatColonyName(prevState, player === 0 ? 1 : 0)
          : formatTargetRefName(prevState, { kind: "UNIT", uid: action.defender.uid });
      const extraTargets = extractTargets(action.targets, action.optionalCostUid);
      targets = [defenderName, ...(extraTargets ?? [])];
      summary = `${cardName ?? `Unit #${action.attackerUid}`} attacked ${defenderName}`;
      break;
    }
    case "ACTIVATE_DIRECTOR": {
      cardId = cardIdByNum(actor.directorCardNumId);
      cardName = cardNameByNum(actor.directorCardNumId);
      directorFace = "COMMAND";
      const meta = cardMetaByNum(actor.directorCardNumId);
      if (meta?.commandText) effectText = `COMMAND: ${meta.commandText}`;
      targets = extractTargets(action.targets, action.optionalCostUid);
      const tSuffix = targets ? ` → ${targets.join(", ")}` : "";
      summary = `Director Command: ${cardName}${tSuffix}`;
      break;
    }
    case "DEPLOY_DIRECTOR": {
      cardId = cardIdByNum(actor.directorCardNumId);
      cardName = cardNameByNum(actor.directorCardNumId);
      directorFace = "DEPLOYED";
      const meta = cardMetaByNum(actor.directorCardNumId);
      if (meta?.rulesText) effectText = meta.rulesText;
      summary = `Deployed Director ${cardName}`;
      break;
    }
    case "CLAIM_PRIORITY":
      summary = "Claimed Priority for next round";
      break;
    case "PASS":
      summary = "Passed";
      break;
    case "AMBUSH_ATTACK": {
      highlightUidSet.add(action.defenderUid);
      const defName = formatTargetRefName(prevState, { kind: "UNIT", uid: action.defenderUid });
      const extraTargets = extractTargets(action.targets, action.optionalCostUid);
      targets = [defName, ...(extraTargets ?? [])];
      summary = `Hot-Drop attacked ${defName}`;
      break;
    }
    case "SKIP_AMBUSH":
      summary = "Skipped Hot-Drop attack";
      break;
    case "DISCARD_CARD": {
      const cardNumId = actor.hand[action.handIndex];
      if (cardNumId !== undefined) {
        cardId = cardIdByNum(cardNumId);
        cardName = cardNameByNum(cardNumId);
      }
      summary = `Discarded ${cardName ?? `Card #${action.handIndex}`}`;
      break;
    }
    case "REGROUP_RESOURCE": {
      const cardNumId = actor.hand[action.handIndex];
      if (cardNumId !== undefined) {
        cardId = cardIdByNum(cardNumId);
        cardName = cardNameByNum(cardNumId);
      }
      summary = `Resourced ${cardName ?? `Card #${action.handIndex}`}`;
      break;
    }
    case "SKIP_RESOURCE":
      summary = "Skipped Regroup resource";
      break;
  }

  const entry: ActionLogEntry = {
    ply,
    round,
    player,
    actionType: action.type,
    summary,
  };
  if (cardId !== undefined) entry.cardId = cardId;
  if (cardName !== undefined) entry.cardName = cardName;
  if (directorFace !== undefined) entry.directorFace = directorFace;
  if (effectText !== undefined) entry.effectText = effectText;
  if (targets !== undefined) entry.targets = targets;
  if (results.length > 0) entry.results = results;
  if (highlightUidSet.size > 0) entry.highlightUids = [...highlightUidSet];
  if (highlightColony !== undefined) entry.highlightColony = highlightColony;
  return entry;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

  let ballisticLock: BallisticLockAlert | undefined;
  if (
    !botThinking &&
    currentState.activePlayer === 0 &&
    (currentState.phase === "ACTION" || currentState.phase === "PENDING_AMBUSH")
  ) {
    try {
      const res = proveBallisticLock(obs, FORMAT, { maxPlies: 5, maxMs: 35 });
      if (res.isBallisticLock) {
        ballisticLock = { detected: true, plies: res.winningLine.length };
      }
    } catch {
      // Non-fatal solver guard
    }
  }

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
    canUndo: undoStack.length > 0,
  };
  if (ballisticLock !== undefined) out.ballisticLock = ballisticLock;
  if (terminalStateHash !== undefined) out.terminalStateHash = terminalStateHash;
  if (replayEncoded !== undefined) out.replayEncoded = replayEncoded;
  postMessageOut(out);
}

async function runBotLoopIfNeeded(gen: number): Promise<void> {
  if (!currentState || !currentConfig) return;

  let guard = 0;
  while (
    gen === matchGeneration &&
    currentState &&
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

    const prevState = currentState;
    const nextState = step(prevState, chosen, FORMAT);
    currentState = nextState;
    actionHistory.push(chosen);
    actionLog.push(buildActionLogEntry(prevState, nextState, chosen, prevState.ply + 1));

    const stillBotTurn =
      currentState.phase !== "GAME_OVER" && currentState.activePlayer === 1;
    await emitLiveState(stillBotTurn);

    // Pace bot actions when Bot Speed is 350ms; run zero-delay when Instant
    if (stillBotTurn && currentBotSpeed === "paced") {
      const isSubstantive =
        chosen.type === "PLAY_CARD" ||
        chosen.type === "ATTACK" ||
        chosen.type === "ACTIVATE_DIRECTOR" ||
        chosen.type === "DEPLOY_DIRECTOR" ||
        chosen.type === "AMBUSH_ATTACK";
      await sleep(isSubstantive ? 350 : 140);
    }
  }

  if (gen === matchGeneration) {
    await emitLiveState(false);
  }
}

async function handleStartMatch(
  config: MatchSetupConfig,
  botKind: BotKind,
  botSpeed?: BotSpeed,
): Promise<void> {
  const gen = ++matchGeneration;
  replayStates = [];
  replayActionLog = [];
  replayVerification = null;
  undoStack = [];

  if (botSpeed) currentBotSpeed = botSpeed;
  currentConfig = config;
  currentBot = createBot(botKind);
  botStepCounter = 0;
  actionHistory = [];
  actionLog = [];
  currentState = createMatch(FORMAT, config);

  await runBotLoopIfNeeded(gen);
}

async function handleLoadPuzzle(observation: PlayerObservation): Promise<void> {
  matchGeneration++;
  replayStates = [];
  replayActionLog = [];
  replayVerification = null;
  undoStack = [];

  const detState = determinizeObservation(observation, FORMAT, 0x50555a5a);
  currentState = detState;
  currentConfig = {
    seed: 0x50555a5a,
    openDecklists: observation.openDecklists,
    players: [
      {
        name: "Commander (Puzzle)",
        isBot: false,
        colonyId: cardIdByNum(detState.players[0].colonyCardNumId),
        directorId: cardIdByNum(detState.players[0].directorCardNumId),
        mainDeck: detState.players[0].startingDeck.map(cardIdByNum),
      },
      {
        name: "Adversary (Puzzle)",
        isBot: true,
        botId: "ismcts",
        colonyId: cardIdByNum(detState.players[1].colonyCardNumId),
        directorId: cardIdByNum(detState.players[1].directorCardNumId),
        mainDeck: detState.players[1].startingDeck.map(cardIdByNum),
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

  // Save snapshot for Undo [Z] before committing human action
  undoStack.push({
    state: structuredClone(currentState),
    actionHistoryLen: actionHistory.length,
    actionLogLen: actionLog.length,
    botStepCounter,
  });
  if (undoStack.length > 64) {
    undoStack.shift();
  }

  const gen = matchGeneration;
  const prevState = currentState;
  const nextState = step(prevState, action, FORMAT);
  currentState = nextState;
  actionHistory.push(action);
  actionLog.push(buildActionLogEntry(prevState, nextState, action, prevState.ply + 1));

  if (currentState.phase !== "GAME_OVER" && currentState.activePlayer === 1) {
    await emitLiveState(true);
    if (currentBotSpeed === "paced") {
      await sleep(160);
    }
    await runBotLoopIfNeeded(gen);
  } else {
    await emitLiveState(false);
  }
}

async function handleUndoAction(): Promise<void> {
  if (!currentConfig || undoStack.length === 0) return;
  matchGeneration++; // Cancel any in-flight bot loop
  const snap = undoStack.pop()!;
  currentState = snap.state;
  actionHistory = actionHistory.slice(0, snap.actionHistoryLen);
  actionLog = actionLog.slice(0, snap.actionLogLen);
  botStepCounter = snap.botStepCounter;
  await emitLiveState(false);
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
    canUndo: false,
    terminalStateHash: replayVerification.computedTerminalHash,
    replayInfo: {
      ...replayVerification,
      currentPly: clamped,
    },
  });
}

async function handleLoadReplay(encoded: string, viewer: PlayerId): Promise<void> {
  matchGeneration++;
  undoStack = [];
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
    try {
      const prevState = state;
      state = step(prevState, act, FORMAT);
      states.push(state);
      logs.push(buildActionLogEntry(prevState, state, act, i + 1));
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
          await handleStartMatch(msg.config, msg.botKind, msg.botSpeed);
          break;
        case "SET_BOT_SPEED":
          currentBotSpeed = msg.speed;
          break;
        case "UNDO_ACTION":
          await handleUndoAction();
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
