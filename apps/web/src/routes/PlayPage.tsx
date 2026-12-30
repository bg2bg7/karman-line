import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CardFull, DeckList, Primitive } from "@game/cards";
import { getCardOrientation, type DirectorFace } from "@game/card-renderer";
import {
  KEYWORD_BITS,
  type GameAction,
  type MatchSetupConfig,
  type PlayerId,
  type PlayerObservation,
  type TargetRef,
  type UnitInstance,
} from "@game/engine";
import { BattlefieldTile } from "../components/BattlefieldTile";
import { CardView } from "../components/CardView";
import { ResourceManifestChips } from "../components/ResourceManifestChips";
import {
  getCardFull,
  getCardFullByNumId,
  loadSavedCustomDeck,
  STARTER_DECKS,
  ZERO_MARGIN_COMPILED_FORMAT,
  ZERO_MARGIN_MANIFEST,
} from "../lib/cards";
import {
  computeColonyCombatPreview,
  computeUnitCombatPreview,
} from "../lib/combatPreview";
import {
  buildOpponentManifestRows,
  buildPreMulliganBriefing,
  findPuzzleById,
  PLAYABLE_PUZZLES,
  type CuratedPuzzle,
} from "../lib/puzzles";
import {
  buildPuzzleUrl,
  buildReplayUrl,
  navigateTo,
  type RouteName,
} from "../lib/router";
import type {
  ActionLogEntry,
  BallisticLockAlert,
  BotKind,
  BotSpeed,
  ReplayVerificationInfo,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from "../worker/protocol";

export interface PlayPageProps {
  replayParam?: string | null;
  puzzleParam?: string | null;
  onNavigate?: (route: RouteName) => void;
}

interface InspectedCardState {
  card: CardFull;
  face?: DirectorFace;
  label?: string;
  summary?: string;
}

function getUnitDisplayStats(unit: UnitInstance) {
  const card = getCardFullByNumId(unit.cardNumId, ZERO_MARGIN_COMPILED_FORMAT);
  const baseAtk =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.atk
      : 0;
  const baseHp =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.hp
      : 0;
  const atk = Math.max(0, baseAtk + unit.plusOneCounters + unit.tempAtkMod);
  const maxHp = Math.max(1, baseHp + unit.plusOneCounters + unit.tempHpMod);
  const remHp = Math.max(0, maxHp - unit.damage);

  const basePrimitives: readonly Primitive[] =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.primitives
      : [];

  let armor = unit.tempArmorMod;
  for (const p of basePrimitives) {
    if (p === "ARMOR_1") armor += 1;
    if (p === "ARMOR_2") armor += 2;
  }

  const keywords: Primitive[] = [...basePrimitives];
  if (
    (unit.tempKeywordsMask & KEYWORD_BITS.OVERWHELM) !== 0 &&
    !keywords.includes("OVERWHELM")
  ) {
    keywords.push("OVERWHELM");
  }

  return { card, atk, maxHp, remHp, armor, keywords };
}

function formatTargetRef(ref: TargetRef, obs: PlayerObservation): string {
  if (ref.kind === "COLONY") {
    return ref.player === obs.viewer ? "Your Colony" : "Enemy Colony";
  }
  if (ref.kind === "ENEMY_RESOURCE") {
    return "Enemy Resource";
  }
  const allUnits = [
    ...obs.self.orbital,
    ...obs.self.surface,
    ...obs.opponent.orbital,
    ...obs.opponent.surface,
  ];
  const found = allUnits.find((u) => u.uid === ref.uid);
  if (found) {
    const card = getCardFullByNumId(found.cardNumId);
    return `${card.name} (#${found.uid})`;
  }
  return `Unit #${ref.uid}`;
}

function describeAction(action: GameAction, obs: PlayerObservation): string {
  switch (action.type) {
    case "KEEP_HAND":
      return "Keep Hand";
    case "MULLIGAN":
      return "Mulligan Hand";
    case "SETUP_RESOURCE": {
      const n0 = obs.self.hand[action.cardIndices[0]];
      const n1 = obs.self.hand[action.cardIndices[1]];
      const c0 = n0 !== undefined ? getCardFullByNumId(n0).name : `#${action.cardIndices[0]}`;
      const c1 = n1 !== undefined ? getCardFullByNumId(n1).name : `#${action.cardIndices[1]}`;
      return `Resource [${c0}] + [${c1}]`;
    }
    case "PLAY_CARD": {
      const numId = obs.self.hand[action.handIndex];
      const name =
        numId !== undefined ? getCardFullByNumId(numId).name : `Card ${action.handIndex}`;
      const targetStr =
        action.targets && action.targets.length > 0
          ? ` → ${action.targets.map((t) => formatTargetRef(t, obs)).join(", ")}`
          : "";
      const optStr =
        action.optionalCostUid !== undefined ? ` (cost #${action.optionalCostUid})` : "";
      return `Play ${name}${targetStr}${optStr}`;
    }
    case "ATTACK": {
      const attacker = [...obs.self.orbital, ...obs.self.surface].find(
        (u) => u.uid === action.attackerUid,
      );
      const atkName = attacker
        ? getCardFullByNumId(attacker.cardNumId).name
        : `#${action.attackerUid}`;
      const defStr =
        action.defender.kind === "COLONY"
          ? "Enemy Colony"
          : formatTargetRef({ kind: "UNIT", uid: action.defender.uid }, obs);
      return `Attack: ${atkName} → ${defStr}`;
    }
    case "ACTIVATE_DIRECTOR": {
      const dir = getCardFullByNumId(obs.self.directorCardNumId);
      const targetStr =
        action.targets && action.targets.length > 0
          ? ` → ${action.targets.map((t) => formatTargetRef(t, obs)).join(", ")}`
          : "";
      return `Command: ${dir.name}${targetStr}`;
    }
    case "DEPLOY_DIRECTOR": {
      const dir = getCardFullByNumId(obs.self.directorCardNumId);
      return `Deploy Director: ${dir.name}`;
    }
    case "CLAIM_PRIORITY":
      return "Claim Priority";
    case "PASS":
      return "Pass";
    case "AMBUSH_ATTACK":
      return `Hot-Drop → ${formatTargetRef({ kind: "UNIT", uid: action.defenderUid }, obs)}`;
    case "SKIP_AMBUSH":
      return "Skip Hot-Drop";
    case "DISCARD_CARD": {
      const numId = obs.self.hand[action.handIndex];
      const name =
        numId !== undefined ? getCardFullByNumId(numId).name : `#${action.handIndex}`;
      return `Discard ${name}`;
    }
    case "REGROUP_RESOURCE": {
      const numId = obs.self.hand[action.handIndex];
      const name =
        numId !== undefined ? getCardFullByNumId(numId).name : `#${action.handIndex}`;
      return `Resource ${name}`;
    }
    case "SKIP_RESOURCE":
      return "Skip Resource";
  }
}

type PendingAction =
  | {
      kind: "PLAY_CARD";
      handIndex: number;
      cardName: string;
      pickedOptionalCost: boolean;
      optionalCostUid?: number | undefined;
      targets: TargetRef[];
    }
  | {
      kind: "ACTIVATE_DIRECTOR";
      cardName: string;
      pickedOptionalCost: boolean;
      optionalCostUid?: number | undefined;
      targets: TargetRef[];
    }
  | {
      kind: "ATTACK";
      attackerUid: number;
      attackerName: string;
      defender?: { kind: "UNIT"; uid: number } | { kind: "COLONY" } | undefined;
      pickedOptional: boolean;
      takeOptional?: boolean | undefined;
      pickedOptionalCost: boolean;
      optionalCostUid?: number | undefined;
      targets: TargetRef[];
    }
  | {
      kind: "AMBUSH_ATTACK";
      defenderUid: number;
      defenderName: string;
      pickedOptional: boolean;
      takeOptional?: boolean | undefined;
      pickedOptionalCost: boolean;
      optionalCostUid?: number | undefined;
      targets: TargetRef[];
    };

function targetRefKey(t: TargetRef): string {
  if (t.kind === "UNIT") return `UNIT:${t.uid}`;
  if (t.kind === "COLONY") return `COLONY:${t.player}`;
  return "ENEMY_RESOURCE";
}

function subtractPickedTargets(
  actionTargets: readonly TargetRef[] | undefined,
  picked: readonly TargetRef[],
): TargetRef[] | null {
  const pool = [...(actionTargets ?? [])];
  for (const p of picked) {
    const pk = targetRefKey(p);
    const idx = pool.findIndex((t) => targetRefKey(t) === pk);
    if (idx === -1) return null;
    pool.splice(idx, 1);
  }
  return pool;
}

interface ResolvedPendingStage {
  stage:
    | "PICK_DEFENDER"
    | "PICK_OPTIONAL_TRIGGER"
    | "PICK_OPTIONAL_COST"
    | "PICK_TARGETS"
    | "READY";
  validDefenderUnitUids: Set<number>;
  canHitEnemyColony: boolean;
  validOptionalCostUids: Set<number>;
  canSkipOptionalCost: boolean;
  validEffectUnitUids: Set<number>;
  canTargetSelfColony: boolean;
  canTargetEnemyColony: boolean;
  canTargetEnemyResource: boolean;
  exactAction: GameAction | null;
  hasMoreTargets: boolean;
  minTotalTargets: number;
  maxTotalTargets: number;
}

function resolvePendingStage(
  pending: PendingAction | null,
  legalActions: GameAction[],
  viewer: PlayerId,
): ResolvedPendingStage | null {
  if (!pending) return null;

  const empty: ResolvedPendingStage = {
    stage: "READY",
    validDefenderUnitUids: new Set(),
    canHitEnemyColony: false,
    validOptionalCostUids: new Set(),
    canSkipOptionalCost: false,
    validEffectUnitUids: new Set(),
    canTargetSelfColony: false,
    canTargetEnemyColony: false,
    canTargetEnemyResource: false,
    exactAction: null,
    hasMoreTargets: false,
    minTotalTargets: 0,
    maxTotalTargets: 0,
  };

  let candidates = legalActions.filter((a) => {
    if (pending.kind === "PLAY_CARD") {
      return a.type === "PLAY_CARD" && a.handIndex === pending.handIndex;
    }
    if (pending.kind === "ACTIVATE_DIRECTOR") {
      return a.type === "ACTIVATE_DIRECTOR";
    }
    if (pending.kind === "ATTACK") {
      return a.type === "ATTACK" && a.attackerUid === pending.attackerUid;
    }
    return a.type === "AMBUSH_ATTACK" && a.defenderUid === pending.defenderUid;
  });

  if (candidates.length === 0) return empty;

  // Step 1: Attack defender
  if (pending.kind === "ATTACK") {
    if (!pending.defender) {
      const unitUids = new Set<number>();
      let canHitColony = false;
      for (const a of candidates) {
        if (a.type !== "ATTACK") continue;
        if (a.defender.kind === "COLONY") canHitColony = true;
        else unitUids.add(a.defender.uid);
      }
      return {
        ...empty,
        stage: "PICK_DEFENDER",
        validDefenderUnitUids: unitUids,
        canHitEnemyColony: canHitColony,
      };
    }
    candidates = candidates.filter((a) => {
      if (a.type !== "ATTACK") return false;
      if (pending.defender!.kind === "COLONY") return a.defender.kind === "COLONY";
      return a.defender.kind === "UNIT" && a.defender.uid === pending.defender!.uid;
    });
  }

  // Step 2: Optional On Attack trigger (takeOptional true vs false)
  if (pending.kind === "ATTACK" || pending.kind === "AMBUSH_ATTACK") {
    const hasTrue = candidates.some(
      (a) => (a.type === "ATTACK" || a.type === "AMBUSH_ATTACK") && a.takeOptional === true,
    );
    const hasFalse = candidates.some(
      (a) => (a.type === "ATTACK" || a.type === "AMBUSH_ATTACK") && !a.takeOptional,
    );
    if (!pending.pickedOptional && hasTrue && hasFalse) {
      return { ...empty, stage: "PICK_OPTIONAL_TRIGGER" };
    }
    if (pending.pickedOptional) {
      candidates = candidates.filter((a) => {
        if (a.type !== "ATTACK" && a.type !== "AMBUSH_ATTACK") return false;
        return Boolean(a.takeOptional) === Boolean(pending.takeOptional);
      });
    }
  }

  // Step 3: Optional cost unit (optionalCostUid)
  const costUids = new Set<number>();
  let hasNoCost = false;
  for (const a of candidates) {
    if (
      a.type === "PLAY_CARD" ||
      a.type === "ACTIVATE_DIRECTOR" ||
      a.type === "ATTACK" ||
      a.type === "AMBUSH_ATTACK"
    ) {
      if (a.optionalCostUid !== undefined) costUids.add(a.optionalCostUid);
      else hasNoCost = true;
    }
  }
  if (!pending.pickedOptionalCost && costUids.size > 0) {
    return {
      ...empty,
      stage: "PICK_OPTIONAL_COST",
      validOptionalCostUids: costUids,
      canSkipOptionalCost: hasNoCost,
    };
  }
  if (pending.pickedOptionalCost) {
    candidates = candidates.filter((a) => {
      if (
        a.type === "PLAY_CARD" ||
        a.type === "ACTIVATE_DIRECTOR" ||
        a.type === "ATTACK" ||
        a.type === "AMBUSH_ATTACK"
      ) {
        return a.optionalCostUid === pending.optionalCostUid;
      }
      return false;
    });
  }

  // Step 4: Target picking (order-independent multiset matching)
  let exactAction: GameAction | null = null;
  const validUnitUids = new Set<number>();
  let canSelfColony = false;
  let canOppColony = false;
  let canOppRes = false;
  let hasMore = false;
  let minTotal = Infinity;
  let maxTotal = 0;

  for (const a of candidates) {
    const tList =
      a.type === "PLAY_CARD" ||
      a.type === "ACTIVATE_DIRECTOR" ||
      a.type === "ATTACK" ||
      a.type === "AMBUSH_ATTACK"
        ? a.targets
        : undefined;
    const rem = subtractPickedTargets(tList, pending.targets);
    if (rem === null) continue;
    const totalLen = tList?.length ?? 0;
    if (totalLen < minTotal) minTotal = totalLen;
    if (totalLen > maxTotal) maxTotal = totalLen;
    if (rem.length === 0) {
      if (!exactAction) exactAction = a;
    } else {
      hasMore = true;
      for (const t of rem) {
        if (t.kind === "UNIT") validUnitUids.add(t.uid);
        else if (t.kind === "COLONY") {
          if (t.player === viewer) canSelfColony = true;
          else canOppColony = true;
        } else if (t.kind === "ENEMY_RESOURCE") {
          canOppRes = true;
        }
      }
    }
  }

  return {
    ...empty,
    stage: hasMore ? "PICK_TARGETS" : "READY",
    validEffectUnitUids: validUnitUids,
    canTargetSelfColony: canSelfColony,
    canTargetEnemyColony: canOppColony,
    canTargetEnemyResource: canOppRes,
    exactAction,
    hasMoreTargets: hasMore,
    minTotalTargets: Number.isFinite(minTotal) ? minTotal : 0,
    maxTotalTargets: maxTotal,
  };
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

const COMPACT_NAV_ITEMS: Array<{ route: RouteName; label: string }> = [
  { route: "rules", label: "RULES" },
  { route: "cards", label: "CARDS" },
  { route: "decks", label: "DECKS" },
  { route: "play", label: "PLAY" },
];

export function PlayPage({ replayParam, puzzleParam, onNavigate }: PlayPageProps) {
  const workerRef = useRef<Worker | null>(null);

  const availableDecks: DeckList[] = useMemo(() => {
    const custom = loadSavedCustomDeck();
    return custom ? [custom, ...STARTER_DECKS] : [...STARTER_DECKS];
  }, []);

  const [playerDeckId, setPlayerDeckId] = useState<string>(availableDecks[0]!.id);
  const [botDeckId, setBotDeckId] = useState<string>(
    (STARTER_DECKS[1] ?? STARTER_DECKS[0]!).id,
  );
  const [botKind, setBotKind] = useState<BotKind>("greedy");
  const [botSpeed, setBotSpeed] = useState<BotSpeed>("paced");
  const [seedInput, setSeedInput] = useState<number>(42);
  const [openDecklists, setOpenDecklists] = useState<boolean>(true);
  const [setupOpen, setSetupOpen] = useState<boolean>(false);
  const [rightTab, setRightTab] = useState<"manifest" | "log" | "actions">("manifest");
  const [activePuzzle, setActivePuzzle] = useState<CuratedPuzzle | null>(null);
  const [selectedLockLine, setSelectedLockLine] = useState<{
    label: string;
    actions: GameAction[];
  } | null>(null);

  const [obs, setObs] = useState<PlayerObservation | null>(null);
  const [legalActions, setLegalActions] = useState<GameAction[]>([]);
  const [effectiveCosts, setEffectiveCosts] = useState<Record<number, number>>({});
  const [actionLog, setActionLog] = useState<ActionLogEntry[]>([]);
  const [botThinking, setBotThinking] = useState<boolean>(false);
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [ballisticLock, setBallisticLock] = useState<BallisticLockAlert | null>(null);
  const [terminalHash, setTerminalHash] = useState<string | undefined>(undefined);
  const [replayEncoded, setReplayEncoded] = useState<string | undefined>(undefined);
  const [replayInfo, setReplayInfo] = useState<ReplayVerificationInfo | null>(null);
  const [replayViewer, setReplayViewer] = useState<PlayerId>(0);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Interactive staging & ergonomics states
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [mulliganSelection, setMulliganSelection] = useState<number[]>([]);
  const [setupResourceSelection, setSetupResourceSelection] = useState<number[]>([]);
  const [confirmingPriority, setConfirmingPriority] = useState<boolean>(false);
  const [hoveredInspect, setHoveredInspect] = useState<InspectedCardState | null>(null);
  const [pinnedLogInspect, setPinnedLogInspect] = useState<InspectedCardState | null>(null);
  const [hoveredDefenderUid, setHoveredDefenderUid] = useState<number | null>(null);
  const [hoveredEnemyColony, setHoveredEnemyColony] = useState<boolean>(false);

  // Paced bot visual pulse state
  const [botPulseUids, setBotPulseUids] = useState<Set<number>>(new Set());
  const [botPulseColony, setBotPulseColony] = useState<PlayerId | null>(null);
  const lastBotPulsePlyRef = useRef<number>(0);

  const postToWorker = useCallback((msg: WorkerInboundMessage) => {
    workerRef.current?.postMessage(msg);
  }, []);

  const handleNav = useCallback(
    (route: RouteName) => {
      if (onNavigate) onNavigate(route);
      else navigateTo(route);
    },
    [onNavigate],
  );

  // Auto-dismiss transient toast notifications
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Trigger accent pulse ring when bot performs an action in 350ms paced mode
  useEffect(() => {
    if (botSpeed !== "paced") {
      setBotPulseUids(new Set());
      setBotPulseColony(null);
      return;
    }
    const latest = actionLog[actionLog.length - 1];
    if (!latest || latest.player !== 1 || latest.ply === lastBotPulsePlyRef.current) return;
    lastBotPulsePlyRef.current = latest.ply;

    const uids = new Set<number>(latest.highlightUids ?? []);
    const colony = latest.highlightColony ?? null;
    if (uids.size === 0 && colony === null) return;

    setBotPulseUids(uids);
    setBotPulseColony(colony);
    const timer = window.setTimeout(() => {
      setBotPulseUids(new Set());
      setBotPulseColony(null);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [actionLog, botSpeed]);

  const inspectHover = useCallback(
    (card: CardFull | null, face?: DirectorFace, label?: string, summary?: string) => {
      if (!card) {
        setHoveredInspect(null);
        return;
      }
      const next: InspectedCardState = { card };
      if (face !== undefined) next.face = face;
      if (label !== undefined) next.label = label;
      if (summary !== undefined) next.summary = summary;
      setHoveredInspect(next);
    },
    [],
  );

  const loadPuzzle = useCallback(
    (puzzle: CuratedPuzzle) => {
      setActivePuzzle(puzzle);
      setSelectedLockLine(null);
      setPendingAction(null);
      setConfirmingPriority(false);
      setMulliganSelection([]);
      setSetupResourceSelection([]);
      setPinnedLogInspect(null);
      setWorkerError(null);
      setReplayInfo(null);
      setReplayEncoded(undefined);
      setTerminalHash(undefined);
      postToWorker({ type: "LOAD_PUZZLE", observation: puzzle.observation });
    },
    [postToWorker],
  );

  const startMatch = useCallback(
    (
      pDeckId = playerDeckId,
      bDeckId = botDeckId,
      bKind = botKind,
      seed = seedInput,
      isOpenDecklists = openDecklists,
      speed = botSpeed,
    ) => {
      const pDeck = availableDecks.find((d) => d.id === pDeckId) ?? STARTER_DECKS[0]!;
      const bDeck =
        availableDecks.find((d) => d.id === bDeckId) ?? STARTER_DECKS[1] ?? STARTER_DECKS[0]!;

      const config: MatchSetupConfig = {
        seed: Number.isFinite(seed) ? Math.floor(seed) : 42,
        openDecklists: isOpenDecklists,
        players: [
          {
            name: `Human (${pDeck.name})`,
            isBot: false,
            colonyId: pDeck.colonyId,
            directorId: pDeck.directorId,
            mainDeck: [...pDeck.mainDeck],
          },
          {
            name: `Bot [${bKind.toUpperCase()}] (${bDeck.name})`,
            isBot: true,
            botId: bKind,
            colonyId: bDeck.colonyId,
            directorId: bDeck.directorId,
            mainDeck: [...bDeck.mainDeck],
          },
        ],
      };

      setSeedInput(config.seed);
      setActivePuzzle(null);
      setSelectedLockLine(null);
      setPendingAction(null);
      setConfirmingPriority(false);
      setMulliganSelection([]);
      setSetupResourceSelection([]);
      setPinnedLogInspect(null);
      setWorkerError(null);
      setReplayInfo(null);
      setReplayEncoded(undefined);
      setTerminalHash(undefined);

      postToWorker({ type: "START_MATCH", config, botKind: bKind, botSpeed: speed });
    },
    [availableDecks, botDeckId, botKind, botSpeed, openDecklists, playerDeckId, postToWorker, seedInput],
  );

  const toggleBotSpeed = useCallback(() => {
    setBotSpeed((prev) => {
      const next: BotSpeed = prev === "paced" ? "instant" : "paced";
      postToWorker({ type: "SET_BOT_SPEED", speed: next });
      return next;
    });
  }, [postToWorker]);

  // Initialize Web Worker
  useEffect(() => {
    const worker = new Worker(new URL("../worker/sim.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (msg.type === "STATE_UPDATE") {
        setObs(msg.obs);
        setLegalActions(msg.legalActions);
        setEffectiveCosts(msg.effectiveCosts);
        setActionLog(msg.actionLog);
        setBotThinking(msg.botThinking);
        setCanUndo(msg.canUndo);
        setBallisticLock(msg.ballisticLock ?? null);
        setTerminalHash(msg.terminalStateHash);
        if (msg.replayEncoded) setReplayEncoded(msg.replayEncoded);
        setReplayInfo(msg.replayInfo ?? null);
        setPendingAction(null);
        setConfirmingPriority(false);
        setMulliganSelection([]);
        setSetupResourceSelection([]);
        setHoveredDefenderUid(null);
        setHoveredEnemyColony(false);
      } else if (msg.type === "REPLAY_EXPORTED") {
        setReplayEncoded(msg.encoded);
        setTerminalHash(msg.terminalStateHash);
        const url = buildReplayUrl(msg.encoded);
        navigator.clipboard
          ?.writeText(url)
          .then(() => setToast("Copied #replay= URL to clipboard!"))
          .catch(() => setToast(`Replay URL ready (${url.length} chars)`));
      } else if (msg.type === "ERROR") {
        setWorkerError(msg.message);
        setBotThinking(false);
      }
    };

    worker.onerror = (err) => {
      setWorkerError(err.message || "Web Worker runtime error");
      setBotThinking(false);
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Expose deterministic observation loader hook for automated layout/stress verification
  useEffect(() => {
    const win = window as unknown as {
      __KL_LOAD_OBSERVATION__?: (observation: PlayerObservation) => void;
    };
    win.__KL_LOAD_OBSERVATION__ = (observation: PlayerObservation) => {
      setActivePuzzle(null);
      setPendingAction(null);
      setConfirmingPriority(false);
      setReplayInfo(null);
      postToWorker({ type: "LOAD_PUZZLE", observation });
    };
    return () => {
      delete win.__KL_LOAD_OBSERVATION__;
    };
  }, [postToWorker]);

  // Boot match, load puzzle, or load replay when worker is ready / URL hash changes
  useEffect(() => {
    if (!workerRef.current) return;
    if (replayParam) {
      setActivePuzzle(null);
      setSelectedLockLine(null);
      setWorkerError(null);
      postToWorker({ type: "LOAD_REPLAY", encoded: replayParam, viewer: 0 });
    } else if (puzzleParam) {
      const found = findPuzzleById(puzzleParam);
      if (found) {
        loadPuzzle(found);
      } else {
        setWorkerError(`Unknown puzzle ID: "${puzzleParam}"`);
      }
    } else {
      startMatch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayParam, puzzleParam]);

  const sendAction = useCallback(
    (action: GameAction) => {
      if (botThinking || replayInfo) return;
      setPendingAction(null);
      setConfirmingPriority(false);
      setMulliganSelection([]);
      setSetupResourceSelection([]);
      setHoveredDefenderUid(null);
      setHoveredEnemyColony(false);
      setPinnedLogInspect(null);
      postToWorker({ type: "HUMAN_ACTION", action });
    },
    [botThinking, postToWorker, replayInfo],
  );

  const handleUndoLastAction = useCallback(() => {
    if (!canUndo || replayInfo) return;
    setPendingAction(null);
    setConfirmingPriority(false);
    postToWorker({ type: "UNDO_ACTION" });
  }, [canUndo, postToWorker, replayInfo]);

  const handleCopyReplay = useCallback(() => {
    if (replayEncoded) {
      const url = buildReplayUrl(replayEncoded);
      navigator.clipboard
        ?.writeText(url)
        .then(() => setToast("Copied #replay= URL to clipboard!"))
        .catch(() => setToast(`Replay URL ready (${url.length} chars)`));
    } else {
      postToWorker({ type: "EXPORT_REPLAY" });
    }
  }, [postToWorker, replayEncoded]);

  const handleSeekReplay = (ply: number, viewer: PlayerId = replayViewer) => {
    setReplayViewer(viewer);
    postToWorker({ type: "SEEK_REPLAY", ply, viewer });
  };

  const playableHandIndices = useMemo(() => {
    const set = new Set<number>();
    for (const a of legalActions) {
      if (
        a.type === "PLAY_CARD" ||
        a.type === "DISCARD_CARD" ||
        a.type === "REGROUP_RESOURCE"
      ) {
        set.add(a.handIndex);
      }
    }
    return set;
  }, [legalActions]);

  const attackingUnitUids = useMemo(() => {
    const set = new Set<number>();
    for (const a of legalActions) {
      if (a.type === "ATTACK") {
        set.add(a.attackerUid);
      }
    }
    return set;
  }, [legalActions]);

  const resolvedPending = useMemo(
    () => (obs ? resolvePendingStage(pendingAction, legalActions, obs.viewer) : null),
    [legalActions, obs, pendingAction],
  );

  const commitOrStage = useCallback(
    (next: PendingAction) => {
      if (!obs) return;
      const res = resolvePendingStage(next, legalActions, obs.viewer);
      if (res && res.stage === "READY" && res.exactAction && !res.hasMoreTargets) {
        sendAction(res.exactAction);
      } else {
        setPendingAction(next);
        setConfirmingPriority(false);
      }
    },
    [legalActions, obs, sendAction],
  );

  const undoPendingStep = useCallback(() => {
    if (!pendingAction) return;
    if (pendingAction.targets.length > 0) {
      setPendingAction({
        ...pendingAction,
        targets: pendingAction.targets.slice(0, -1),
      });
      return;
    }
    if (pendingAction.pickedOptionalCost) {
      setPendingAction({
        ...pendingAction,
        pickedOptionalCost: false,
        optionalCostUid: undefined,
      });
      return;
    }
    if (
      (pendingAction.kind === "ATTACK" || pendingAction.kind === "AMBUSH_ATTACK") &&
      pendingAction.pickedOptional
    ) {
      setPendingAction({
        ...pendingAction,
        pickedOptional: false,
        takeOptional: undefined,
      });
      return;
    }
    if (pendingAction.kind === "ATTACK" && pendingAction.defender) {
      setPendingAction({
        ...pendingAction,
        defender: undefined,
      });
      return;
    }
    setPendingAction(null);
  }, [pendingAction]);

  const handleHandCardClick = useCallback(
    (handIndex: number) => {
      if (!obs || botThinking || replayInfo) return;
      if (handIndex < 0 || handIndex >= obs.self.hand.length) return;
      setConfirmingPriority(false);

      if (obs.phase === "SETUP_MULLIGAN") {
        setMulliganSelection((prev) =>
          prev.includes(handIndex) ? prev.filter((i) => i !== handIndex) : [...prev, handIndex],
        );
        return;
      }

      if (obs.phase === "SETUP_RESOURCES") {
        setSetupResourceSelection((prev) => {
          if (prev.includes(handIndex)) return prev.filter((i) => i !== handIndex);
          if (prev.length >= 2) return [prev[1]!, handIndex];
          return [...prev, handIndex];
        });
        return;
      }

      if (pendingAction?.kind === "PLAY_CARD" && pendingAction.handIndex === handIndex) {
        setPendingAction(null);
        return;
      }

      const matching = legalActions.filter(
        (a) =>
          (a.type === "PLAY_CARD" ||
            a.type === "DISCARD_CARD" ||
            a.type === "REGROUP_RESOURCE") &&
          a.handIndex === handIndex,
      );
      if (matching.length === 1) {
        sendAction(matching[0]!);
      } else if (matching.length > 1) {
        const numId = obs.self.hand[handIndex];
        const cardName =
          numId !== undefined ? getCardFullByNumId(numId).name : `Card #${handIndex + 1}`;
        commitOrStage({
          kind: "PLAY_CARD",
          handIndex,
          cardName,
          pickedOptionalCost: false,
          targets: [],
        });
      }
    },
    [botThinking, commitOrStage, legalActions, obs, pendingAction, replayInfo, sendAction],
  );

  const handleConfirmMulligan = () => {
    if (mulliganSelection.length === 0) {
      sendAction({ type: "KEEP_HAND" });
    } else {
      const sorted = [...mulliganSelection].sort((a, b) => a - b);
      sendAction({ type: "MULLIGAN", cardIndices: sorted });
    }
    setMulliganSelection([]);
  };

  const handleConfirmSetupResources = () => {
    if (setupResourceSelection.length !== 2) return;
    const sorted = [...setupResourceSelection].sort((a, b) => a - b) as [number, number];
    const match = legalActions.find(
      (a) =>
        a.type === "SETUP_RESOURCE" &&
        a.cardIndices[0] === sorted[0] &&
        a.cardIndices[1] === sorted[1],
    );
    if (match) sendAction(match);
  };

  const handleTargetRefPick = useCallback(
    (ref: TargetRef) => {
      if (!pendingAction || !resolvedPending) return;
      const key = targetRefKey(ref);

      const existingIdx = pendingAction.targets.findIndex((t) => targetRefKey(t) === key);
      const isValidNext =
        (ref.kind === "UNIT" && resolvedPending.validEffectUnitUids.has(ref.uid)) ||
        (ref.kind === "COLONY" &&
          obs &&
          (ref.player === obs.viewer
            ? resolvedPending.canTargetSelfColony
            : resolvedPending.canTargetEnemyColony)) ||
        (ref.kind === "ENEMY_RESOURCE" && resolvedPending.canTargetEnemyResource);

      if (existingIdx !== -1 && !isValidNext) {
        setPendingAction({
          ...pendingAction,
          targets: pendingAction.targets.filter((_, i) => i !== existingIdx),
        });
        return;
      }

      if (!isValidNext) return;
      commitOrStage({
        ...pendingAction,
        targets: [...pendingAction.targets, ref],
      });
    },
    [commitOrStage, obs, pendingAction, resolvedPending],
  );

  const handleUnitClick = (unit: UnitInstance, isFriendly: boolean) => {
    if (!obs || botThinking || replayInfo) return;
    setConfirmingPriority(false);

    if (pendingAction && resolvedPending) {
      if (
        pendingAction.kind === "ATTACK" &&
        resolvedPending.stage === "PICK_DEFENDER" &&
        !isFriendly &&
        resolvedPending.validDefenderUnitUids.has(unit.uid)
      ) {
        commitOrStage({
          ...pendingAction,
          defender: { kind: "UNIT", uid: unit.uid },
        });
        return;
      }

      if (
        resolvedPending.stage === "PICK_OPTIONAL_COST" &&
        resolvedPending.validOptionalCostUids.has(unit.uid)
      ) {
        commitOrStage({
          ...pendingAction,
          pickedOptionalCost: true,
          optionalCostUid: unit.uid,
        });
        return;
      }

      if (resolvedPending.stage === "PICK_TARGETS") {
        const ref: TargetRef = { kind: "UNIT", uid: unit.uid };
        const alreadyPicked = pendingAction.targets.some(
          (t) => t.kind === "UNIT" && t.uid === unit.uid,
        );
        if (resolvedPending.validEffectUnitUids.has(unit.uid) || alreadyPicked) {
          handleTargetRefPick(ref);
          return;
        }
      }

      if (pendingAction.kind === "ATTACK" && pendingAction.attackerUid === unit.uid) {
        setPendingAction(null);
        return;
      }
    }

    if (!isFriendly && obs.phase === "PENDING_AMBUSH") {
      const ambushMatches = legalActions.filter(
        (a) => a.type === "AMBUSH_ATTACK" && a.defenderUid === unit.uid,
      );
      if (ambushMatches.length === 1) {
        sendAction(ambushMatches[0]!);
      } else if (ambushMatches.length > 1) {
        const defCard = getCardFullByNumId(unit.cardNumId);
        commitOrStage({
          kind: "AMBUSH_ATTACK",
          defenderUid: unit.uid,
          defenderName: defCard.name,
          pickedOptional: false,
          pickedOptionalCost: false,
          targets: [],
        });
      }
      return;
    }

    if (isFriendly && attackingUnitUids.has(unit.uid)) {
      const atkCard = getCardFullByNumId(unit.cardNumId);
      setPendingAction({
        kind: "ATTACK",
        attackerUid: unit.uid,
        attackerName: atkCard.name,
        pickedOptional: false,
        pickedOptionalCost: false,
        targets: [],
      });
    }
  };

  const handleColonyClick = (isEnemy: boolean) => {
    if (!obs || botThinking || replayInfo || !pendingAction || !resolvedPending) return;
    if (
      isEnemy &&
      pendingAction.kind === "ATTACK" &&
      resolvedPending.stage === "PICK_DEFENDER" &&
      resolvedPending.canHitEnemyColony
    ) {
      commitOrStage({
        ...pendingAction,
        defender: { kind: "COLONY" },
      });
      return;
    }
    if (resolvedPending.stage === "PICK_TARGETS") {
      const targetPlayer: PlayerId = isEnemy ? (obs.viewer === 0 ? 1 : 0) : obs.viewer;
      const canHit = isEnemy
        ? resolvedPending.canTargetEnemyColony
        : resolvedPending.canTargetSelfColony;
      const alreadyPicked = pendingAction.targets.some(
        (t) => t.kind === "COLONY" && t.player === targetPlayer,
      );
      if (canHit || alreadyPicked) {
        handleTargetRefPick({ kind: "COLONY", player: targetPlayer });
      }
    }
  };

  const deployAction = legalActions.find((a) => a.type === "DEPLOY_DIRECTOR");
  const directorActions = legalActions.filter((a) => a.type === "ACTIVATE_DIRECTOR");
  const claimPriorityAction = legalActions.find((a) => a.type === "CLAIM_PRIORITY");
  const passAction = legalActions.find((a) => a.type === "PASS");
  const skipResourceAction = legalActions.find((a) => a.type === "SKIP_RESOURCE");
  const skipAmbushAction = legalActions.find((a) => a.type === "SKIP_AMBUSH");

  const handleClaimPriorityPress = useCallback(() => {
    if (!claimPriorityAction || botThinking || replayInfo) return;
    if (confirmingPriority) {
      sendAction(claimPriorityAction);
    } else {
      setPendingAction(null);
      setConfirmingPriority(true);
    }
  }, [botThinking, claimPriorityAction, confirmingPriority, replayInfo, sendAction]);

  const handleDirectorCommandClick = () => {
    if (!obs || botThinking || replayInfo || directorActions.length === 0) return;
    setConfirmingPriority(false);
    if (pendingAction?.kind === "ACTIVATE_DIRECTOR") {
      setPendingAction(null);
      return;
    }
    if (directorActions.length === 1) {
      sendAction(directorActions[0]!);
    } else {
      const dir = getCardFullByNumId(obs.self.directorCardNumId);
      commitOrStage({
        kind: "ACTIVATE_DIRECTOR",
        cardName: dir.name,
        pickedOptionalCost: false,
        targets: [],
      });
    }
  };

  // Global Keyboard Shortcuts (1-7, Space, P, Z, Escape — ignored when typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      if (e.key === "Escape") {
        if (setupOpen) setSetupOpen(false);
        else if (confirmingPriority) setConfirmingPriority(false);
        else if (pendingAction) setPendingAction(null);
        else if (mulliganSelection.length > 0) setMulliganSelection([]);
        else if (setupResourceSelection.length > 0) setSetupResourceSelection([]);
        return;
      }

      if (setupOpen) return;

      if (e.key >= "1" && e.key <= "7") {
        e.preventDefault();
        handleHandCardClick(Number(e.key) - 1);
        return;
      }

      if (e.code === "Space" || e.key === " ") {
        if (passAction && !botThinking && !replayInfo) {
          e.preventDefault();
          sendAction(passAction);
        }
        return;
      }

      if (e.key === "p" || e.key === "P") {
        if (claimPriorityAction && !botThinking && !replayInfo) {
          e.preventDefault();
          handleClaimPriorityPress();
        }
        return;
      }

      if (e.key === "z" || e.key === "Z") {
        if (canUndo && !replayInfo) {
          e.preventDefault();
          handleUndoLastAction();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    botThinking,
    canUndo,
    claimPriorityAction,
    confirmingPriority,
    handleClaimPriorityPress,
    handleHandCardClick,
    handleUndoLastAction,
    mulliganSelection.length,
    passAction,
    pendingAction,
    replayInfo,
    sendAction,
    setupOpen,
    setupResourceSelection.length,
  ]);

  const opponentManifestRows = useMemo(
    () => (obs ? buildOpponentManifestRows(obs) : []),
    [obs],
  );
  const opponentRemainingCount = useMemo(
    () => opponentManifestRows.reduce((s, r) => s + r.remainingCopies, 0),
    [opponentManifestRows],
  );
  const preMulliganBriefing = useMemo(
    () => (obs && obs.phase === "SETUP_MULLIGAN" ? buildPreMulliganBriefing(obs) : null),
    [obs],
  );

  // Active selected attacker unit (for live combat math preview)
  const selectedAttackerUnit = useMemo(() => {
    if (!obs || pendingAction?.kind !== "ATTACK" || resolvedPending?.stage !== "PICK_DEFENDER") {
      return null;
    }
    return (
      [...obs.self.orbital, ...obs.self.surface].find(
        (u) => u.uid === pendingAction.attackerUid,
      ) ?? null
    );
  }, [obs, pendingAction, resolvedPending]);

  const selfColony = obs ? getCardFullByNumId(obs.self.colonyCardNumId) : null;
  const selfColonyMaxHp = selfColony?.cardType === "COLONY" ? selfColony.hp : 30;
  const selfColonyHp = obs ? Math.max(0, selfColonyMaxHp - obs.self.colonyDamage) : 30;
  const selfDirector = obs ? getCardFullByNumId(obs.self.directorCardNumId) : null;
  const selfDirectorDeployThreshold =
    selfDirector?.cardType === "DIRECTOR"
      ? selfDirector.deployCost + (obs?.self.directorDeployCount === 1 ? 2 : 0)
      : 0;

  const oppColony = obs ? getCardFullByNumId(obs.opponent.colonyCardNumId) : null;
  const oppColonyMaxHp = oppColony?.cardType === "COLONY" ? oppColony.hp : 30;
  const oppColonyHp = obs ? Math.max(0, oppColonyMaxHp - obs.opponent.colonyDamage) : 30;
  const oppDirector = obs ? getCardFullByNumId(obs.opponent.directorCardNumId) : null;
  const oppDirectorDeployThreshold =
    oppDirector?.cardType === "DIRECTOR"
      ? oppDirector.deployCost + (obs?.opponent.directorDeployCount === 1 ? 2 : 0)
      : 0;

  const isPlayerTurn = Boolean(obs && obs.activePlayer === obs.viewer && obs.phase !== "GAME_OVER");
  const isOpponentTurn = Boolean(
    obs && obs.activePlayer !== obs.viewer && obs.phase !== "GAME_OVER",
  );

  const enemyColonyAttackable = Boolean(
    pendingAction?.kind === "ATTACK" &&
      resolvedPending?.stage === "PICK_DEFENDER" &&
      resolvedPending.canHitEnemyColony,
  );
  const enemyColonyEffectTargetable = Boolean(
    resolvedPending?.stage === "PICK_TARGETS" && resolvedPending.canTargetEnemyColony,
  );
  const selfColonyEffectTargetable = Boolean(
    resolvedPending?.stage === "PICK_TARGETS" && resolvedPending.canTargetSelfColony,
  );

  const enemyColonyCombatPreview = useMemo(() => {
    if (!obs || !selectedAttackerUnit || !enemyColonyAttackable || !hoveredEnemyColony) {
      return null;
    }
    return computeColonyCombatPreview(selectedAttackerUnit, obs);
  }, [enemyColonyAttackable, hoveredEnemyColony, obs, selectedAttackerUnit]);

  // Default Inspector fallback: Last Played / Last Bot Action card + 1-line summary
  const lastActionInspect = useMemo<InspectedCardState | null>(() => {
    for (let i = actionLog.length - 1; i >= 0; i--) {
      const entry = actionLog[i]!;
      if (entry.cardId) {
        const card = getCardFull(entry.cardId);
        if (card) {
          const actorTag = entry.player === 0 ? "YOU" : "BOT";
          const next: InspectedCardState = {
            card,
            label: `LAST ACTION · R${entry.round} #${entry.ply} (${actorTag})`,
            summary: entry.summary,
          };
          if (entry.directorFace !== undefined) next.face = entry.directorFace;
          return next;
        }
      }
    }
    if (selfDirector) {
      return {
        card: selfDirector,
        face: "COMMAND",
        label: "COMMAND DIRECTOR",
        summary: "Hover any card, unit, colony, or manifest entry to inspect.",
      };
    }
    return null;
  }, [actionLog, selfDirector]);

  const activeInspector = hoveredInspect ?? pinnedLogInspect ?? lastActionInspect;

  const latestActionTicker = useMemo(() => {
    const latest = actionLog[actionLog.length - 1];
    if (!latest) return null;
    const who = latest.player === 0 ? "YOU" : "BOT";
    const resultStr =
      latest.results && latest.results.length > 0 ? ` — ${latest.results[0]}` : "";
    return `[R${latest.round}] ${who}: ${latest.summary}${resultStr}`;
  }, [actionLog]);

  const pendingSummary = useMemo(() => {
    if (!pendingAction || !resolvedPending || !obs) return null;
    const label =
      pendingAction.kind === "PLAY_CARD"
        ? `Playing ${pendingAction.cardName}`
        : pendingAction.kind === "ACTIVATE_DIRECTOR"
          ? `Command: ${pendingAction.cardName}`
          : pendingAction.kind === "ATTACK"
            ? `Attacking with ${pendingAction.attackerName}`
            : `Hot-Drop → ${pendingAction.defenderName}`;

    let stepText = "";
    if (resolvedPending.stage === "PICK_DEFENDER") {
      stepText = "Click a highlighted enemy unit or Colony";
    } else if (resolvedPending.stage === "PICK_OPTIONAL_TRIGGER") {
      stepText = "Trigger optional On Attack ability?";
    } else if (resolvedPending.stage === "PICK_OPTIONAL_COST") {
      stepText = resolvedPending.canSkipOptionalCost
        ? "Click a highlighted unit to pay cost, or Skip"
        : "Click a highlighted unit to pay cost";
    } else if (resolvedPending.stage === "PICK_TARGETS") {
      const pickedCount = pendingAction.targets.length;
      const totalStr =
        resolvedPending.minTotalTargets === resolvedPending.maxTotalTargets
          ? `${pickedCount + 1} of ${resolvedPending.maxTotalTargets}`
          : `${pickedCount + 1} (up to ${resolvedPending.maxTotalTargets})`;
      stepText = `Click target ${totalStr}`;
    } else {
      stepText = "Ready to confirm";
    }

    const pickedNames = pendingAction.targets.map((t) => formatTargetRef(t, obs));
    return { label, stepText, pickedNames };
  }, [obs, pendingAction, resolvedPending]);

  const phasePrompt = useMemo(() => {
    if (!obs) return "Initializing simulation…";
    if (obs.phase === "GAME_OVER") {
      return obs.winner === obs.viewer
        ? "Victory — Enemy Colony neutralized"
        : "Defeat — Colony lost";
    }
    if (botThinking) return "Bot computing tactical response…";
    if (confirmingPriority) return "Claim Priority ends your round — press P or click to confirm";
    if (pendingSummary) return `${pendingSummary.label} — ${pendingSummary.stepText}`;
    switch (obs.phase) {
      case "SETUP_MULLIGAN":
        return "Click cards (#1–#6) to redraw, then Keep / Mulligan";
      case "SETUP_RESOURCES":
        return `Pick 2 cards to resource face-up (${setupResourceSelection.length}/2)`;
      case "REGROUP_RESOURCE":
        return "Click 1 card to resource face-up, or Skip Resource";
      case "PENDING_DISCARD":
      case "REGROUP_DISCARD":
        return `Discard ${obs.pendingDiscardCount} card(s) from hand`;
      case "PENDING_AMBUSH":
        return "Hot-Drop: click an enemy unit to attack, or Skip";
      default:
        return isPlayerTurn
          ? "Play card [1-7], attack with unit, Pass [Space], or Claim [P]"
          : "Waiting for opponent…";
    }
  }, [botThinking, confirmingPriority, isPlayerTurn, obs, pendingSummary, setupResourceSelection.length]);

  const renderUnitTile = (unit: UnitInstance, isFriendly: boolean) => {
    const { card, atk, maxHp, armor, keywords } = getUnitDisplayStats(unit);
    const canAttack = !pendingAction && isFriendly && attackingUnitUids.has(unit.uid);
    const isSelectedAttacker =
      isFriendly && pendingAction?.kind === "ATTACK" && pendingAction.attackerUid === unit.uid;
    const isValidAttackTarget =
      !isFriendly &&
      ((pendingAction?.kind === "ATTACK" &&
        resolvedPending?.stage === "PICK_DEFENDER" &&
        resolvedPending.validDefenderUnitUids.has(unit.uid)) ||
        (!pendingAction &&
          obs?.phase === "PENDING_AMBUSH" &&
          legalActions.some((a) => a.type === "AMBUSH_ATTACK" && a.defenderUid === unit.uid)));
    const isValidCostTarget =
      resolvedPending?.stage === "PICK_OPTIONAL_COST" &&
      resolvedPending.validOptionalCostUids.has(unit.uid);
    const isValidEffectTarget =
      resolvedPending?.stage === "PICK_TARGETS" &&
      resolvedPending.validEffectUnitUids.has(unit.uid);
    const pickedTargetIdx = pendingAction
      ? pendingAction.targets.findIndex((t) => t.kind === "UNIT" && t.uid === unit.uid)
      : -1;
    const isPickedCost =
      Boolean(pendingAction?.pickedOptionalCost && pendingAction.optionalCostUid === unit.uid);

    const combatPreview =
      obs &&
      !isFriendly &&
      isValidAttackTarget &&
      selectedAttackerUnit &&
      hoveredDefenderUid === unit.uid
        ? computeUnitCombatPreview(selectedAttackerUnit, unit, obs)
        : null;

    return (
      <BattlefieldTile
        key={unit.uid}
        card={card}
        uid={unit.uid}
        atk={atk}
        maxHp={maxHp}
        damage={unit.damage}
        hasShield={unit.hasShield}
        armor={armor}
        exhausted={unit.exhausted}
        keywords={keywords}
        canAttack={canAttack}
        isSelectedAttacker={isSelectedAttacker}
        isValidAttackTarget={isValidAttackTarget}
        isValidEffectTarget={isValidEffectTarget}
        isValidCostTarget={isValidCostTarget}
        pickedTargetIdx={pickedTargetIdx}
        isPickedCost={isPickedCost}
        isBotPulse={botPulseUids.has(unit.uid)}
        combatPreview={combatPreview}
        onClick={() => handleUnitClick(unit, isFriendly)}
        onMouseEnter={() => {
          inspectHover(
            card,
            card.cardType === "DIRECTOR" ? "DEPLOYED" : undefined,
            isFriendly ? "YOUR UNIT" : "ENEMY UNIT",
          );
          if (!isFriendly && isValidAttackTarget) setHoveredDefenderUid(unit.uid);
        }}
        onMouseLeave={() => {
          inspectHover(null);
          if (hoveredDefenderUid === unit.uid) setHoveredDefenderUid(null);
        }}
      />
    );
  };

  // Group action log entries by round (newest round first) for clean round dividers
  const logByRoundNewestFirst = useMemo(() => {
    const reversed = [...actionLog].reverse();
    const groups: Array<{ round: number; entries: ActionLogEntry[] }> = [];
    for (const entry of reversed) {
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.round === entry.round) {
        lastGroup.entries.push(entry);
      } else {
        groups.push({ round: entry.round, entries: [entry] });
      }
    }
    return groups;
  }, [actionLog]);

  const handLength = obs?.self.hand.length ?? 0;
  const handIsTight = handLength >= 7;

  return (
    <div className="play-desktop-shell" data-testid="play-desktop-shell">
      {/* SINGLE MERGED TOP BAR */}
      <header className="play-top-bar">
        <div className="play-top-left">
          <button
            type="button"
            className="play-brand-btn"
            onClick={() => handleNav("rules")}
            title="Karman Line — Rulebook"
          >
            <span className="brand-mark">KL</span>
          </button>

          <nav className="play-compact-nav" aria-label="Primary navigation">
            {COMPACT_NAV_ITEMS.map((item) => (
              <button
                key={item.route}
                type="button"
                className={`play-nav-btn ${item.route === "play" ? "active" : ""}`}
                onClick={() => handleNav(item.route)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="play-top-divider" />

          <span className="badge badge-cyan" data-testid="round-indicator">
            R{obs ? obs.round : "—"}
          </span>
          <span className="badge badge-amber" data-testid="phase-indicator">
            {obs ? obs.phase : "INIT"}
          </span>
          {obs && (
            <span
              className={`priority-pill mono ${
                obs.priorityPlayer === obs.viewer ? "is-you" : "is-opp"
              }`}
              data-testid="priority-indicator"
            >
              PRIORITY: {obs.priorityPlayer === obs.viewer ? "YOU" : "OPP"}
            </span>
          )}
          {obs && !obs.openDecklists && (
            <span className="badge badge-amber" title="Unrated Hidden List custom match">
              HIDDEN LIST
            </span>
          )}
          {botThinking && <span className="badge badge-amber">BOT THINKING…</span>}
        </div>

        <div className="play-top-right">
          <button
            type="button"
            className={`btn btn-sm ${setupOpen ? "btn-primary" : ""}`}
            onClick={() => setSetupOpen((v) => !v)}
            data-testid="drawer-setup-btn"
          >
            Setup &amp; Puzzles
          </button>
          <button
            type="button"
            className={`btn btn-sm ${botSpeed === "instant" ? "btn-amber" : ""}`}
            onClick={toggleBotSpeed}
            data-testid="bot-speed-toggle"
            title="Toggle bot action pacing (Instant vs 350ms)"
          >
            Bot: {botSpeed === "instant" ? "Instant" : "350ms"}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (replayParam || puzzleParam) navigateTo("play");
              startMatch(playerDeckId, botDeckId, botKind, seedInput, openDecklists, botSpeed);
            }}
          >
            New Match
          </button>
          <button type="button" className="btn btn-sm" onClick={handleCopyReplay}>
            Copy Replay URL
          </button>
          <div
            className="telemetry-pill play-hash-pill"
            title={`mechHash: ${ZERO_MARGIN_MANIFEST.mechHash}`}
          >
            <span className="telemetry-dot" />
            <span>{ZERO_MARGIN_MANIFEST.setId}</span>
          </div>
        </div>
      </header>

      {/* TWO-COLUMN MASTER BODY: LEFT STAGE | RIGHT INSPECTOR & TELEMETRY RAIL */}
      <div className="play-master-grid">
        {/* LEFT MAIN STAGE (4 Vertical Rows) */}
        <div className="play-main-stage">
          {/* Floating Conditional Banners (Puzzle / Replay / Error / Toast — never breaks 100vh lock) */}
          {(activePuzzle || replayInfo || workerError || toast) && (
            <div className="play-floating-banners">
              {activePuzzle && (
                <div className="play-compact-banner play-banner-amber" data-testid="puzzle-banner">
                  <div className="play-hud-group">
                    <span className="badge badge-amber">
                      BALLISTIC LOCK ≤ {activePuzzle.maxActions}
                    </span>
                    <strong className="mono" style={{ fontSize: "12px" }}>
                      {activePuzzle.title}
                    </strong>
                    <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                      — {activePuzzle.description}
                    </span>
                  </div>
                  <div className="play-hud-group">
                    <button
                      type="button"
                      className="btn btn-amber btn-sm"
                      onClick={() => loadPuzzle(activePuzzle)}
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const url = buildPuzzleUrl(activePuzzle.id);
                        navigator.clipboard
                          ?.writeText(url)
                          .then(() => setToast("Copied #puzzle= URL!"))
                          .catch(() => setToast(url));
                      }}
                    >
                      Copy Link
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        navigateTo("play");
                        startMatch();
                      }}
                    >
                      Exit
                    </button>
                  </div>
                </div>
              )}

              {replayInfo && (
                <div className="play-compact-banner play-banner-cyan">
                  <div className="play-hud-group">
                    <span className="badge badge-cyan">REPLAY</span>
                    <span
                      className={`badge ${
                        replayInfo.ok && replayInfo.formatHashMatch
                          ? "badge-emerald"
                          : "badge-crimson"
                      }`}
                    >
                      {replayInfo.ok && replayInfo.formatHashMatch ? "VERIFIED" : "MISMATCH"}
                    </span>
                    <span className="mono" style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                      PLY {replayInfo.currentPly}/{replayInfo.totalPlies}
                    </span>
                    {replayInfo.analysis?.pointOfNoReturnPly !== null &&
                      replayInfo.analysis?.pointOfNoReturnPly !== undefined && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{
                            borderColor: "var(--accent-emerald)",
                            color: "var(--accent-emerald)",
                          }}
                          onClick={() => {
                            const ply = replayInfo.analysis!.pointOfNoReturnPly!;
                            handleSeekReplay(ply, replayInfo.analysis!.winner ?? replayViewer);
                            setSelectedLockLine({
                              label: `Point of No Return (#${ply})`,
                              actions: replayInfo.analysis!.winningLineAtPointOfNoReturn,
                            });
                          }}
                        >
                          ◆ Lock #{replayInfo.analysis.pointOfNoReturnPly}
                        </button>
                      )}
                  </div>
                  <div className="play-hud-group">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleSeekReplay(0)}
                      disabled={replayInfo.currentPly <= 0}
                    >
                      |&lt;
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleSeekReplay(replayInfo.currentPly - 1)}
                      disabled={replayInfo.currentPly <= 0}
                    >
                      &lt;
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={replayInfo.totalPlies}
                      value={replayInfo.currentPly}
                      onChange={(e) => handleSeekReplay(Number(e.target.value))}
                      aria-label="Replay ply scrubber"
                      style={{ width: "120px" }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleSeekReplay(replayInfo.currentPly + 1)}
                      disabled={replayInfo.currentPly >= replayInfo.totalPlies}
                    >
                      &gt;
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleSeekReplay(replayInfo.totalPlies)}
                      disabled={replayInfo.currentPly >= replayInfo.totalPlies}
                    >
                      &gt;|
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        handleSeekReplay(replayInfo.currentPly, replayViewer === 0 ? 1 : 0)
                      }
                    >
                      P{replayViewer + 1}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        navigateTo("play");
                        startMatch();
                      }}
                    >
                      Exit
                    </button>
                  </div>
                  {selectedLockLine && selectedLockLine.actions.length > 0 && obs && (
                    <div
                      className="mono"
                      style={{ width: "100%", fontSize: "11px", color: "var(--text-secondary)" }}
                    >
                      <strong>{selectedLockLine.label}:</strong>{" "}
                      {selectedLockLine.actions.map((a) => describeAction(a, obs)).join(" → ")}
                    </div>
                  )}
                </div>
              )}

              {workerError && (
                <div
                  className="play-compact-banner play-banner-crimson mono"
                  style={{ fontSize: "11px" }}
                >
                  <span>WORKER ERROR: {workerError}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setWorkerError(null)}
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {toast && (
                <div
                  className="play-compact-banner play-banner-emerald mono"
                  style={{ fontSize: "11px" }}
                >
                  <span>{toast}</span>
                  <button type="button" className="btn btn-sm" onClick={() => setToast(null)}>
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ROW 1: OPPONENT TELEMETRY & PUBLIC MANIFEST STRIP */}
          <div className={`play-econ-strip opp-econ ${isOpponentTurn ? "is-active" : ""}`}>
            <div className="play-econ-stats">
              <span className="econ-owner-tag mono">OPP</span>
              <span className="badge badge-cyan">
                RES {obs ? `${obs.opponent.readyResources}/${obs.opponent.totalResources}` : "—"}
              </span>
              <span
                className={`badge ${obs?.opponent.capacitor === 1 ? "badge-emerald" : ""}`}
                title="Opponent One-Slot Capacitor (Events / Command Actions only)"
              >
                CAP [{obs ? obs.opponent.capacitor : 0}]
              </span>
              {obs?.opponent.hasDeltaVCell && (
                <span className="badge badge-amber" title="Single-use +1 Delta-V Cell">
                  ΔV +1
                </span>
              )}
              <span className="badge">HAND {obs ? obs.opponent.handCount : 0}</span>
              <span className="badge">DECK {obs ? obs.opponent.deckCount : 0}</span>
              <span className="badge">DISC {obs ? obs.opponent.discard.length : 0}</span>
            </div>

            {obs && (
              <ResourceManifestChips
                resourcedCardNumIds={obs.opponent.resourcedCardNumIds}
                ownerLabel="OPP"
                maxVisible={5}
                popoverDirection="down"
                onHoverCard={(c) => inspectHover(c, undefined, "OPP RESOURCE")}
              />
            )}
          </div>

          {/* ROW 2: BATTLEFIELD GRID (ORBITAL | COMMAND COLUMN | SURFACE) */}
          <div className="play-battlefield-grid" data-testid="play-table">
            {/* LEFT: ORBITAL ARENA */}
            <section className="arena-column orbital" data-testid="arena-orbital">
              <div className="arena-half arena-half-opp" data-testid="arena-orbital-opp">
                {obs && obs.opponent.orbital.length > 0 ? (
                  obs.opponent.orbital.map((u) => renderUnitTile(u, false))
                ) : (
                  <span className="arena-empty-label">OPP ORBITAL CLEAR</span>
                )}
              </div>
              <div className="arena-midline orbital">
                <span>ORBITAL ARENA</span>
                <span>
                  {obs
                    ? `${obs.opponent.orbital.length}/6 · ${obs.self.orbital.length}/6`
                    : "0/6"}
                </span>
              </div>
              <div className="arena-half arena-half-self" data-testid="arena-orbital-self">
                {obs && obs.self.orbital.length > 0 ? (
                  obs.self.orbital.map((u) => renderUnitTile(u, true))
                ) : (
                  <span className="arena-empty-label">YOUR ORBITAL CLEAR</span>
                )}
              </div>
            </section>

            {/* CENTER: COMMAND COLUMN */}
            <aside className="command-column">
              {/* Opponent Colony Card Bar */}
              {obs && (
                <div
                  className={`colony-plate opp-colony ${
                    enemyColonyAttackable ? "valid-target" : ""
                  } ${enemyColonyEffectTargetable ? "valid-effect-target" : ""} ${
                    botPulseColony === (obs.viewer === 0 ? 1 : 0) ? "bot-pulse" : ""
                  }`}
                  data-testid="opp-colony-plate"
                  onClick={() => handleColonyClick(true)}
                  onMouseEnter={() => {
                    if (oppColony) inspectHover(oppColony, undefined, "ENEMY COLONY");
                    setHoveredEnemyColony(true);
                  }}
                  onMouseLeave={() => {
                    inspectHover(null);
                    setHoveredEnemyColony(false);
                  }}
                >
                  <div className="colony-plate-head">
                    <span className="colony-plate-name">{oppColony?.name ?? "Enemy Colony"}</span>
                    <span className="colony-plate-hp mono">
                      {oppColonyHp}/{oppColonyMaxHp}
                    </span>
                  </div>
                  <div className="colony-hp-bar">
                    <div
                      className="colony-hp-fill"
                      style={{ width: `${Math.round((oppColonyHp / oppColonyMaxHp) * 100)}%` }}
                    />
                  </div>
                  {enemyColonyAttackable && (
                    <div className="colony-attack-cta mono">CLICK TO ATTACK COLONY</div>
                  )}
                  {enemyColonyEffectTargetable && (
                    <div className="colony-effect-cta mono">CLICK TO TARGET COLONY</div>
                  )}
                  {enemyColonyCombatPreview && (
                    <div
                      className={`combat-math-pill combat-math-colony mono ${
                        enemyColonyCombatPreview.colonyLethal ? "is-lethal" : ""
                      }`}
                      data-testid="combat-math-pill"
                    >
                      COLONY {enemyColonyCombatPreview.colonyBeforeHp}→
                      {enemyColonyCombatPreview.colonyAfterHp} (-{enemyColonyCombatPreview.damage})
                      {enemyColonyCombatPreview.colonyLethal ? " LETHAL!" : ""}
                    </div>
                  )}
                </div>
              )}

              {/* Opponent Director Status / Command Card */}
              {obs && (
                <div
                  className={`director-plate opp-director ${
                    obs.opponent.directorExhausted ? "exhausted" : ""
                  }`}
                  onMouseEnter={() =>
                    oppDirector &&
                    inspectHover(
                      oppDirector,
                      obs.opponent.directorInCommand ? "COMMAND" : "DEPLOYED",
                      "ENEMY DIRECTOR",
                    )
                  }
                  onMouseLeave={() => inspectHover(null)}
                >
                  <div className="director-plate-info">
                    <span className="director-plate-name">{oppDirector?.name ?? "Director"}</span>
                    <span className="director-plate-sub mono">
                      {obs.opponent.directorInCommand
                        ? `DEPLOY ${oppDirectorDeployThreshold} RES`
                        : "DEPLOYED ON BOARD"}
                    </span>
                  </div>
                  <span className="badge" style={{ fontSize: "9px" }}>
                    {obs.opponent.directorInCommand
                      ? obs.opponent.directorExhausted
                        ? "CMD EXH"
                        : "CMD RDY"
                      : "ON BOARD"}
                  </span>
                </div>
              )}

              {/* MIDDLE: TURN / STATUS HUB or GAME_OVER LABBING BAR */}
              <div className={`turn-hub ${isPlayerTurn ? "is-player" : ""}`}>
                {obs && obs.phase === "GAME_OVER" ? (
                  <div className="labbing-bar" data-testid="labbing-bar">
                    <div
                      className={`labbing-outcome mono ${
                        obs.winner === obs.viewer ? "is-win" : "is-loss"
                      }`}
                    >
                      {obs.winner === obs.viewer ? "VICTORY" : "DEFEAT"}
                    </div>
                    {terminalHash && (
                      <div className="labbing-hash mono">#{terminalHash.slice(0, 14)}</div>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        startMatch(
                          playerDeckId,
                          botDeckId,
                          botKind,
                          seedInput,
                          openDecklists,
                          botSpeed,
                        )
                      }
                    >
                      Rematch (Same Seed)
                    </button>
                    <button
                      type="button"
                      className="btn btn-amber btn-sm"
                      onClick={() =>
                        startMatch(
                          playerDeckId,
                          botDeckId,
                          botKind,
                          seedInput + 1,
                          openDecklists,
                          botSpeed,
                        )
                      }
                    >
                      Rematch (New Seed)
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleNav("decks")}
                    >
                      Edit Deck
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleCopyReplay}>
                      Copy Replay URL
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="turn-hub-status mono">
                      {botThinking
                        ? "BOT THINKING…"
                        : isPlayerTurn
                          ? "YOUR ACTION"
                          : "OPPONENT TURN"}
                    </div>

                    {ballisticLock?.detected && (
                      <div
                        className="ballistic-lock-alert mono"
                        data-testid="ballistic-lock-badge"
                        title="Solver detected forced lethal line from this board state"
                      >
                        ◆ BALLISTIC LOCK ({ballisticLock.plies} PLY)
                      </div>
                    )}

                    <div className="turn-hub-prompt">{phasePrompt}</div>

                    <div className="turn-hub-buttons">
                      {isPlayerTurn && !botThinking && obs?.phase === "SETUP_MULLIGAN" && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          data-testid="turn-hub-mulligan-btn"
                          onClick={handleConfirmMulligan}
                        >
                          {mulliganSelection.length === 0
                            ? "Keep Hand"
                            : `Mulligan (${mulliganSelection.length})`}
                        </button>
                      )}
                      {isPlayerTurn && !botThinking && obs?.phase === "SETUP_RESOURCES" && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          data-testid="turn-hub-confirm-res-btn"
                          disabled={setupResourceSelection.length !== 2}
                          onClick={handleConfirmSetupResources}
                        >
                          Confirm 2 Res ({setupResourceSelection.length}/2)
                        </button>
                      )}
                      {passAction && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="turn-hub-pass-btn"
                          onClick={() => sendAction(passAction)}
                        >
                          Pass [Space]
                        </button>
                      )}
                      {claimPriorityAction && (
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            confirmingPriority ? "btn-amber" : "btn-primary"
                          }`}
                          data-testid="turn-hub-priority-btn"
                          onClick={handleClaimPriorityPress}
                        >
                          {confirmingPriority ? "Confirm Priority? [P]" : "Claim Priority [P]"}
                        </button>
                      )}
                      {skipResourceAction && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="turn-hub-skip-res-btn"
                          onClick={() => sendAction(skipResourceAction)}
                        >
                          Skip Resource
                        </button>
                      )}
                      {skipAmbushAction && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="turn-hub-skip-ambush-btn"
                          onClick={() => sendAction(skipAmbushAction)}
                        >
                          Skip Hot-Drop
                        </button>
                      )}
                      {!replayInfo && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="turn-hub-undo-btn"
                          disabled={!canUndo || botThinking}
                          onClick={handleUndoLastAction}
                        >
                          Undo [Z]
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Player Director Status / Command Card */}
              {obs && (
                <div
                  className={`director-plate self-director ${
                    obs.self.directorExhausted ? "exhausted" : ""
                  } ${deployAction || directorActions.length > 0 ? "actionable" : ""} ${
                    pendingAction?.kind === "ACTIVATE_DIRECTOR" ? "is-staged" : ""
                  }`}
                  onClick={() => {
                    if (directorActions.length > 0) handleDirectorCommandClick();
                    else if (deployAction) sendAction(deployAction);
                  }}
                  onMouseEnter={() =>
                    selfDirector &&
                    inspectHover(
                      selfDirector,
                      obs.self.directorInCommand ? "COMMAND" : "DEPLOYED",
                      "YOUR DIRECTOR",
                    )
                  }
                  onMouseLeave={() => inspectHover(null)}
                >
                  <div className="director-plate-top">
                    <div className="director-plate-info">
                      <span className="director-plate-name">{selfDirector?.name ?? "Director"}</span>
                      <span className="director-plate-sub mono">
                        {obs.self.directorInCommand
                          ? `${obs.self.directorDeployCount === 1 ? "REDEPLOY" : "DEPLOY"} ${selfDirectorDeployThreshold} RES (${obs.self.totalResources}/${selfDirectorDeployThreshold})`
                          : "DEPLOYED ON BOARD"}
                      </span>
                    </div>
                    <span className="badge badge-amber" style={{ fontSize: "9px" }}>
                      {obs.self.directorInCommand
                        ? obs.self.directorExhausted
                          ? "CMD EXH"
                          : "CMD RDY"
                        : "ON BOARD"}
                    </span>
                  </div>

                  {(directorActions.length > 0 || deployAction) && (
                    <div className="director-plate-actions">
                      {directorActions.length > 0 && (
                        <button
                          type="button"
                          className={`btn btn-xs ${
                            pendingAction?.kind === "ACTIVATE_DIRECTOR" ? "btn-amber" : ""
                          }`}
                          data-testid="turn-hub-command-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDirectorCommandClick();
                          }}
                        >
                          Command
                        </button>
                      )}
                      {deployAction && (
                        <button
                          type="button"
                          className="btn btn-amber btn-xs"
                          data-testid="turn-hub-deploy-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            sendAction(deployAction);
                          }}
                        >
                          {obs.self.directorDeployCount === 1
                            ? `Redeploy (${selfDirectorDeployThreshold})`
                            : `Deploy (${selfDirectorDeployThreshold})`}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Player Colony Card Bar */}
              {obs && (
                <div
                  className={`colony-plate self-colony ${
                    selfColonyEffectTargetable ? "valid-effect-target" : ""
                  } ${botPulseColony === obs.viewer ? "bot-pulse" : ""}`}
                  onClick={() => handleColonyClick(false)}
                  onMouseEnter={() =>
                    selfColony && inspectHover(selfColony, undefined, "YOUR COLONY")
                  }
                  onMouseLeave={() => inspectHover(null)}
                >
                  <div className="colony-plate-head">
                    <span className="colony-plate-name">{selfColony?.name ?? "Your Colony"}</span>
                    <span className="colony-plate-hp mono">
                      {selfColonyHp}/{selfColonyMaxHp}
                    </span>
                  </div>
                  <div className="colony-hp-bar">
                    <div
                      className="colony-hp-fill"
                      style={{ width: `${Math.round((selfColonyHp / selfColonyMaxHp) * 100)}%` }}
                    />
                  </div>
                  {selfColonyEffectTargetable && (
                    <div className="colony-effect-cta mono">CLICK TO TARGET COLONY</div>
                  )}
                </div>
              )}
            </aside>

            {/* RIGHT: SURFACE ARENA */}
            <section className="arena-column surface" data-testid="arena-surface">
              <div className="arena-half arena-half-opp" data-testid="arena-surface-opp">
                {obs && obs.opponent.surface.length > 0 ? (
                  obs.opponent.surface.map((u) => renderUnitTile(u, false))
                ) : (
                  <span className="arena-empty-label">OPP SURFACE CLEAR</span>
                )}
              </div>
              <div className="arena-midline surface">
                <span>SURFACE ARENA</span>
                <span>
                  {obs
                    ? `${obs.opponent.surface.length}/6 · ${obs.self.surface.length}/6`
                    : "0/6"}
                </span>
              </div>
              <div className="arena-half arena-half-self" data-testid="arena-surface-self">
                {obs && obs.self.surface.length > 0 ? (
                  obs.self.surface.map((u) => renderUnitTile(u, true))
                ) : (
                  <span className="arena-empty-label">YOUR SURFACE CLEAR</span>
                )}
              </div>
            </section>
          </div>

          {/* ROW 3: PLAYER TELEMETRY & PUBLIC MANIFEST STRIP */}
          <div className={`play-econ-strip self-econ ${isPlayerTurn ? "is-active" : ""}`}>
            <div className="play-econ-stats">
              <span className="econ-owner-tag is-self mono">YOU</span>
              <span className="badge badge-cyan">
                RES {obs ? `${obs.self.readyResources}/${obs.self.totalResources}` : "—"}
              </span>
              <span
                className={`badge ${obs?.self.capacitor === 1 ? "badge-emerald" : ""}`}
                title="One-Slot Capacitor (auto-spent first on Events & Command Actions)"
              >
                CAP [{obs ? obs.self.capacitor : 0}]
              </span>
              {obs?.self.hasDeltaVCell && (
                <span className="badge badge-amber" title="Single-use +1 Delta-V Cell">
                  ΔV +1
                </span>
              )}
              <span className="badge">HAND {obs ? obs.self.hand.length : 0}</span>
              <span className="badge">DECK {obs ? obs.self.deckCount : 0}</span>
              <span className="badge">DISC {obs ? obs.self.discard.length : 0}</span>
              {obs && (
                <ResourceManifestChips
                  resourcedCardNumIds={obs.self.resourcedCardNumIds}
                  ownerLabel="YOUR"
                  maxVisible={4}
                  popoverDirection="up"
                  onHoverCard={(c) => inspectHover(c, undefined, "YOUR RESOURCE")}
                />
              )}
            </div>

            <div className="play-ticker-text mono">
              {preMulliganBriefing ? (
                <span
                  data-testid="pre-mulligan-briefing"
                  style={{ display: "inline-flex", gap: "6px", alignItems: "center" }}
                >
                  <span style={{ color: "var(--accent-cyan)", fontWeight: 700 }}>OPP DECK:</span>
                  <span>0-2:{preMulliganBriefing.lowCostCount}</span>
                  <span>3-4:{preMulliganBriefing.midCostCount}</span>
                  <span>5+:{preMulliganBriefing.highCostCount}</span>
                  <span style={{ color: "var(--accent-amber)" }}>
                    REM:{preMulliganBriefing.removalCount}
                  </span>
                  <span style={{ color: "var(--accent-crimson)" }}>
                    SWP:{preMulliganBriefing.sweeperCount}
                  </span>
                  <span style={{ color: "var(--accent-emerald)" }}>
                    HEAL:{preMulliganBriefing.healingCount}
                  </span>
                </span>
              ) : (
                latestActionTicker ?? phasePrompt
              )}
            </div>
          </div>

          {/* ROW 4: PLAYER HAND DOCK */}
          <div className="play-hand-dock" data-testid="play-hand-dock">
            {/* Floating Interactive Action Staging Bar (anchored cleanly above dock, zero height shift) */}
            {obs &&
              (pendingSummary ||
                (obs.phase === "SETUP_MULLIGAN" && mulliganSelection.length > 0) ||
                (obs.phase === "SETUP_RESOURCES" && setupResourceSelection.length > 0)) && (
                <div className="action-staging-bar" data-testid="action-staging-bar">
                  {pendingAction && pendingSummary && resolvedPending ? (
                    <>
                      <div className="play-hud-group">
                        <span className="badge badge-cyan">{pendingSummary.label}</span>
                        <span
                          className="mono"
                          style={{ fontSize: "11px", color: "var(--text-primary)" }}
                        >
                          {pendingSummary.stepText}
                        </span>
                        {pendingSummary.pickedNames.length > 0 && (
                          <span
                            className="mono"
                            style={{ fontSize: "10px", color: "var(--accent-emerald)" }}
                          >
                            Picked:{" "}
                            {pendingSummary.pickedNames
                              .map((n, i) => `#${i + 1} ${n}`)
                              .join(" · ")}
                          </span>
                        )}
                      </div>
                      <div className="play-hud-group">
                        {resolvedPending.stage === "PICK_OPTIONAL_TRIGGER" &&
                          (pendingAction.kind === "ATTACK" ||
                            pendingAction.kind === "AMBUSH_ATTACK") && (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() =>
                                  commitOrStage({
                                    ...pendingAction,
                                    pickedOptional: true,
                                    takeOptional: true,
                                  })
                                }
                              >
                                Use Optional Ability
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() =>
                                  commitOrStage({
                                    ...pendingAction,
                                    pickedOptional: true,
                                    takeOptional: false,
                                  })
                                }
                              >
                                Skip Optional
                              </button>
                            </>
                          )}
                        {resolvedPending.stage === "PICK_OPTIONAL_COST" &&
                          resolvedPending.canSkipOptionalCost && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                commitOrStage({
                                  ...pendingAction,
                                  pickedOptionalCost: true,
                                  optionalCostUid: undefined,
                                })
                              }
                            >
                              Skip Optional Cost
                            </button>
                          )}
                        {resolvedPending.stage === "PICK_TARGETS" &&
                          resolvedPending.canTargetEnemyResource && (
                            <button
                              type="button"
                              className="btn btn-amber btn-sm"
                              onClick={() => handleTargetRefPick({ kind: "ENEMY_RESOURCE" })}
                            >
                              Target Enemy Resource
                            </button>
                          )}
                        {resolvedPending.exactAction && resolvedPending.hasMoreTargets && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            data-testid="staging-confirm-btn"
                            onClick={() => sendAction(resolvedPending.exactAction!)}
                          >
                            Confirm ({pendingAction.targets.length} target
                            {pendingAction.targets.length === 1 ? "" : "s"})
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="staging-undo-btn"
                          onClick={undoPendingStep}
                        >
                          ↩ Undo
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          data-testid="staging-cancel-btn"
                          onClick={() => setPendingAction(null)}
                        >
                          ✕ Cancel
                        </button>
                      </div>
                    </>
                  ) : obs.phase === "SETUP_MULLIGAN" ? (
                    <>
                      <span
                        className="mono"
                        style={{ fontSize: "11px", color: "var(--text-primary)" }}
                      >
                        Partial Mulligan: {mulliganSelection.length} card
                        {mulliganSelection.length === 1 ? "" : "s"} marked to redraw
                      </span>
                      <div className="play-hud-group">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={handleConfirmMulligan}
                        >
                          Confirm Mulligan ({mulliganSelection.length})
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="staging-undo-btn"
                          onClick={() => setMulliganSelection((prev) => prev.slice(0, -1))}
                        >
                          ↩ Undo
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          data-testid="staging-cancel-btn"
                          onClick={() => setMulliganSelection([])}
                        >
                          ✕ Clear
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <span
                        className="mono"
                        style={{ fontSize: "11px", color: "var(--text-primary)" }}
                      >
                        Initial Public Manifest: {setupResourceSelection.length}/2 cards selected
                      </span>
                      <div className="play-hud-group">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={setupResourceSelection.length !== 2}
                          onClick={handleConfirmSetupResources}
                        >
                          Confirm 2 Resources
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="staging-undo-btn"
                          onClick={() => setSetupResourceSelection((prev) => prev.slice(0, -1))}
                        >
                          ↩ Undo
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          data-testid="staging-cancel-btn"
                          onClick={() => setSetupResourceSelection([])}
                        >
                          ✕ Clear
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

            <div className={`play-hand-row ${handIsTight ? "hand-tight" : ""}`}>
              {!obs || obs.self.hand.length === 0 ? (
                <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  [Hand Empty]
                </span>
              ) : (
                obs.self.hand.map((numId, idx) => {
                  const card = getCardFullByNumId(numId);
                  const effCost =
                    effectiveCosts[numId] ??
                    (card.cardType === "UNIT" || card.cardType === "EVENT" ? card.cost : 0);
                  const isPlayable =
                    playableHandIndices.has(idx) ||
                    obs.phase === "SETUP_RESOURCES" ||
                    obs.phase === "SETUP_MULLIGAN";
                  const isMarkedMulligan =
                    obs.phase === "SETUP_MULLIGAN" && mulliganSelection.includes(idx);
                  const isMarkedResource =
                    obs.phase === "SETUP_RESOURCES" && setupResourceSelection.includes(idx);
                  const isStagedCard =
                    pendingAction?.kind === "PLAY_CARD" && pendingAction.handIndex === idx;
                  const isSelected = isStagedCard || isMarkedResource || isMarkedMulligan;

                  return (
                    <div
                      key={`${numId}-${idx}`}
                      className={`play-hand-card ${isPlayable ? "playable" : ""} ${
                        isSelected ? "selected" : ""
                      }`}
                      data-testid={`hand-card-${idx}`}
                      onClick={() => handleHandCardClick(idx)}
                      onMouseEnter={() =>
                        inspectHover(card, undefined, `HAND #${idx + 1} · COST ${effCost}`)
                      }
                      onMouseLeave={() => inspectHover(null)}
                    >
                      <div className="play-hand-card-art">
                        <CardView card={card} />
                      </div>
                      <div className="play-hand-card-foot">
                        <span
                          className={`badge ${
                            isMarkedMulligan || isMarkedResource || isStagedCard
                              ? "badge-amber"
                              : "badge-cyan"
                          }`}
                          style={{ fontSize: "10px", padding: "1px 6px" }}
                        >
                          {isMarkedMulligan
                            ? "REDRAW"
                            : isMarkedResource
                              ? "RES"
                              : isStagedCard
                                ? "TARGETING"
                                : `COST ${effCost}`}
                        </span>
                        <span className="hand-hotkey-badge mono">#{idx + 1}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* RIGHT TELEMETRY & INSPECTOR RAIL (Full Height) */}
        <aside className="play-right-rail" data-testid="play-right-rail">
          {/* TOP PANEL: PINNED CARD INSPECTOR (max-height: 48%) */}
          <section className="inspector-panel" data-testid="pinned-card-inspector">
            <div className="inspector-head mono">
              <span className="inspector-tag">
                {activeInspector?.label ?? "CARD INSPECTOR"}
              </span>
              {pinnedLogInspect && !hoveredInspect && (
                <button
                  type="button"
                  className="inspector-unpin"
                  onClick={() => setPinnedLogInspect(null)}
                >
                  Unpin
                </button>
              )}
            </div>

            <div className="inspector-body">
              {activeInspector ? (() => {
                const isLandscape =
                  getCardOrientation(activeInspector.card, activeInspector.face) === "LANDSCAPE";
                return (
                  <div
                    className={`inspector-card-frame ${
                      isLandscape ? "is-landscape" : "is-portrait"
                    }`}
                  >
                    <CardView
                      card={activeInspector.card}
                      {...(activeInspector.face !== undefined
                        ? { face: activeInspector.face }
                        : {})}
                    />
                  </div>
                );
              })() : (
                <div className="inspector-empty mono">Hover any card to inspect</div>
              )}
            </div>

            <div
              className="inspector-summary mono"
              title={activeInspector?.summary ?? activeInspector?.card.name ?? ""}
            >
              {activeInspector?.summary ??
                (activeInspector
                  ? `${activeInspector.card.name} · ${activeInspector.card.id}`
                  : "Hover any card, unit, colony, or manifest entry")}
            </div>
          </section>

          {/* BOTTOM PANEL: TABBED LIVE TELEMETRY (Opp Manifest | Log | Actions) */}
          <section className="telemetry-panel">
            <div className="telemetry-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "manifest"}
                className={`telemetry-tab mono ${rightTab === "manifest" ? "active" : ""}`}
                data-testid="tab-manifest"
                onClick={() => setRightTab("manifest")}
              >
                Opp Manifest ({opponentRemainingCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "log"}
                className={`telemetry-tab mono ${rightTab === "log" ? "active" : ""}`}
                data-testid="tab-log"
                onClick={() => setRightTab("log")}
              >
                Log ({actionLog.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "actions"}
                className={`telemetry-tab mono ${rightTab === "actions" ? "active" : ""}`}
                data-testid="tab-actions"
                onClick={() => setRightTab("actions")}
              >
                Actions ({legalActions.length})
              </button>
            </div>

            <div className="telemetry-scroll">
              {rightTab === "manifest" && obs && (
                <div className="manifest-tab-body" data-testid="opp-manifest-panel">
                  {!obs.openDecklists || opponentManifestRows.length === 0 ? (
                    <div className="telemetry-empty mono">
                      Open decklist telemetry disabled (Hidden List mode).
                    </div>
                  ) : (
                    <>
                      <div className="manifest-tab-meta mono">
                        <span>
                          OPP POOL: {obs.opponent.readyResources} RES
                          {obs.opponent.capacitor > 0 ? ` + ${obs.opponent.capacitor} CAP` : ""}
                          {obs.opponent.hasDeltaVCell ? " + ΔV" : ""}
                        </span>
                        <span className="manifest-affordable-key">● Threat</span>
                      </div>
                      {opponentManifestRows.map((row) => (
                        <div
                          key={row.cardNumId}
                          className={`manifest-row mono ${
                            row.affordableNow ? "is-affordable" : ""
                          } ${row.remainingCopies === 0 ? "is-exhausted" : ""}`}
                          onMouseEnter={() =>
                            inspectHover(
                              row.card,
                              undefined,
                              `OPP MANIFEST · ${row.remainingCopies}/${row.totalCopies} UNSEEN`,
                            )
                          }
                          onMouseLeave={() => inspectHover(null)}
                        >
                          <span className="manifest-row-cost">{row.effectiveCost}</span>
                          <span className="manifest-row-name">{row.card.name}</span>
                          <span className="manifest-row-qty">
                            {row.remainingCopies}/{row.totalCopies}
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}

              {rightTab === "log" && (
                <div className="log-tab-body" data-testid="log-panel">
                  {logByRoundNewestFirst.length === 0 ? (
                    <div className="telemetry-empty mono">
                      Match initialized. Awaiting opening decisions.
                    </div>
                  ) : (
                    logByRoundNewestFirst.map((group) => (
                      <div key={group.round} className="log-round-group">
                        <div className="log-round-divider mono">
                          <span>ROUND {group.round}</span>
                        </div>
                        {group.entries.map((entry) => {
                          const linkedCard = entry.cardId
                            ? getCardFull(entry.cardId)
                            : undefined;
                          return (
                            <div
                              key={entry.ply}
                              className={`action-log-item p${entry.player} ${
                                linkedCard ? "is-clickable" : ""
                              }`}
                              onMouseEnter={() =>
                                linkedCard &&
                                inspectHover(
                                  linkedCard,
                                  entry.directorFace,
                                  `LOG R${entry.round}·#${entry.ply}`,
                                  entry.summary,
                                )
                              }
                              onMouseLeave={() => inspectHover(null)}
                              onClick={() => {
                                if (!linkedCard) return;
                                const next: InspectedCardState = {
                                  card: linkedCard,
                                  label: `PINNED LOG · R${entry.round} #${entry.ply}`,
                                  summary: entry.summary,
                                };
                                if (entry.directorFace !== undefined) {
                                  next.face = entry.directorFace;
                                }
                                setPinnedLogInspect(next);
                              }}
                            >
                              <div className="log-item-head">
                                <span className="log-item-ply">#{entry.ply}</span>
                                <strong
                                  className={
                                    entry.player === 0 ? "log-actor-you" : "log-actor-bot"
                                  }
                                >
                                  {entry.player === 0 ? "YOU" : "BOT"}
                                </strong>
                                <span className="log-item-summary">{entry.summary}</span>
                              </div>
                              {entry.results && entry.results.length > 0 && (
                                <div className="live-feed-results">
                                  {entry.results.map((r, i) => (
                                    <span key={i} className="live-result-chip mono">
                                      {r}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))
                  )}
                </div>
              )}

              {rightTab === "actions" && obs && (
                <div className="actions-tab-body" data-testid="actions-panel">
                  <div className="telemetry-hint mono">
                    Deterministic legal action space ({legalActions.length}). Click to execute.
                  </div>
                  {legalActions.length === 0 ? (
                    <div className="telemetry-empty mono">No legal actions available.</div>
                  ) : (
                    legalActions.map((act, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="btn btn-sm actions-debug-btn"
                        data-testid="legal-action-btn"
                        disabled={botThinking || Boolean(replayInfo)}
                        onClick={() => sendAction(act)}
                      >
                        <span className="mono">{describeAction(act, obs)}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </section>
        </aside>
      </div>

      {/* SETUP & PUZZLES SLIDE-OVER DRAWER */}
      {setupOpen && (
        <div className="play-drawer-backdrop" onClick={() => setSetupOpen(false)}>
          <aside
            className="play-drawer"
            onClick={(e) => e.stopPropagation()}
            data-testid="play-drawer-setup"
          >
            <div className="play-drawer-header">
              <h2 className="panel-title">Match Setup &amp; Puzzles</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSetupOpen(false)}
              >
                Close ✕
              </button>
            </div>

            <div className="play-drawer-body">
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <label className="drawer-field">
                  <span className="mono">Your Deck (P1)</span>
                  <select
                    className="select"
                    value={playerDeckId}
                    onChange={(e) => setPlayerDeckId(e.target.value)}
                    aria-label="Player deck"
                  >
                    {availableDecks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="drawer-field">
                  <span className="mono">Opponent Deck (Bot)</span>
                  <select
                    className="select"
                    value={botDeckId}
                    onChange={(e) => setBotDeckId(e.target.value)}
                    aria-label="Bot deck"
                  >
                    {STARTER_DECKS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="drawer-field">
                  <span className="mono">Bot AI Engine</span>
                  <select
                    className="select"
                    value={botKind}
                    onChange={(e) => setBotKind(e.target.value as BotKind)}
                    aria-label="Bot AI difficulty"
                  >
                    <option value="random">RandomBot</option>
                    <option value="greedy">GreedyHeuristicBot</option>
                    <option value="ismcts">HybridIsmctsBot</option>
                  </select>
                </label>

                <label className="drawer-field">
                  <span className="mono">Deterministic PRNG Seed</span>
                  <input
                    type="number"
                    className="input mono"
                    value={seedInput}
                    onChange={(e) => setSeedInput(Number(e.target.value))}
                    aria-label="Match seed"
                  />
                </label>

                <label
                  className="mono"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "8px",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={!openDecklists}
                    onChange={(e) => setOpenDecklists(!e.target.checked)}
                  />
                  Hidden List (unrated custom mode)
                </label>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    if (replayParam || puzzleParam) navigateTo("play");
                    startMatch(
                      playerDeckId,
                      botDeckId,
                      botKind,
                      seedInput,
                      openDecklists,
                      botSpeed,
                    );
                    setSetupOpen(false);
                  }}
                >
                  Start New Match
                </button>

                <hr
                  style={{
                    border: "none",
                    borderTop: "1px solid var(--border-subtle)",
                    width: "100%",
                  }}
                />

                <label className="drawer-field">
                  <span className="mono">Ballistic Lock Tactical Puzzles</span>
                  <select
                    className="select"
                    value={activePuzzle?.id ?? ""}
                    onChange={(e) => {
                      const id = e.target.value;
                      if (!id) {
                        navigateTo("play");
                        startMatch();
                      } else {
                        navigateTo("play", `puzzle=${id}`);
                      }
                      setSetupOpen(false);
                    }}
                    aria-label="Ballistic Lock Puzzle"
                  >
                    <option value="">Select a puzzle…</option>
                    {PLAYABLE_PUZZLES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} (≤{p.maxActions})
                      </option>
                    ))}
                  </select>
                </label>

                <hr
                  style={{
                    border: "none",
                    borderTop: "1px solid var(--border-subtle)",
                    width: "100%",
                  }}
                />

                <div className="drawer-hotkeys mono">
                  <div className="drawer-hotkeys-title">KEYBOARD SHORTCUTS</div>
                  <div>[1–7] Select / play hand card</div>
                  <div>[Space] Pass action</div>
                  <div>[P] Claim Priority (2-step confirm)</div>
                  <div>[Z] Undo last action (bot matches)</div>
                  <div>[Esc] Cancel selection / close menu</div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
