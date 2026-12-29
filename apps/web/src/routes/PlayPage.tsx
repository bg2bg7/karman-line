import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CardFull, DeckList, Primitive } from "@game/cards";
import { renderBoardTileSvg, resolveFrameVariant } from "@game/card-renderer";
import {
  KEYWORD_BITS,
  type GameAction,
  type MatchSetupConfig,
  type PlayerId,
  type PlayerObservation,
  type TargetRef,
  type UnitInstance,
} from "@game/engine";
import { CardView } from "../components/CardView";
import {
  getCardFullByNumId,
  loadSavedCustomDeck,
  STARTER_DECKS,
  ZERO_MARGIN_COMPILED_FORMAT,
} from "../lib/cards";
import { buildPuzzleUrl, buildReplayUrl, navigateTo } from "../lib/router";
import {
  buildOpponentManifestRows,
  buildPreMulliganBriefing,
  findPuzzleById,
  PLAYABLE_PUZZLES,
  type CuratedPuzzle,
} from "../lib/puzzles";
import type {
  ActionLogEntry,
  BotKind,
  ReplayVerificationInfo,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from "../worker/protocol";

export interface PlayPageProps {
  replayParam?: string | null;
  puzzleParam?: string | null;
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

  const primitives =
    card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
      ? card.primitives
      : [];

  const keywords: string[] = [...primitives];
  if ((unit.tempKeywordsMask & KEYWORD_BITS.OVERWHELM) !== 0 && !keywords.includes("OVERWHELM")) {
    keywords.push("OVERWHELM");
  }
  if (unit.tempArmorMod > 0) {
    keywords.push(`+ARMOR_${unit.tempArmorMod}`);
  }
  return { card, atk, maxHp, remHp, keywords };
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
      const name = numId !== undefined ? getCardFullByNumId(numId).name : `Card ${action.handIndex}`;
      const targetStr =
        action.targets && action.targets.length > 0
          ? ` → ${action.targets.map((t) => formatTargetRef(t, obs)).join(", ")}`
          : "";
      const optStr = action.optionalCostUid !== undefined ? ` (cost #${action.optionalCostUid})` : "";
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
      const name = numId !== undefined ? getCardFullByNumId(numId).name : `#${action.handIndex}`;
      return `Discard ${name}`;
    }
    case "REGROUP_RESOURCE": {
      const numId = obs.self.hand[action.handIndex];
      const name = numId !== undefined ? getCardFullByNumId(numId).name : `#${action.handIndex}`;
      return `Resource ${name}`;
    }
    case "SKIP_RESOURCE":
      return "Skip Resource";
  }
}

export function PlayPage({ replayParam, puzzleParam }: PlayPageProps) {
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
  const [seedInput, setSeedInput] = useState<number>(42);
  const [openDecklists, setOpenDecklists] = useState<boolean>(true);
  const [activeDrawer, setActiveDrawer] = useState<null | "setup" | "manifest" | "log">(null);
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
  const [terminalHash, setTerminalHash] = useState<string | undefined>(undefined);
  const [replayEncoded, setReplayEncoded] = useState<string | undefined>(undefined);
  const [replayInfo, setReplayInfo] = useState<ReplayVerificationInfo | null>(null);
  const [replayViewer, setReplayViewer] = useState<PlayerId>(0);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Interactive selection states
  const [selectedAttackerUid, setSelectedAttackerUid] = useState<number | null>(null);
  const [selectedHandIdx, setSelectedHandIdx] = useState<number | null>(null);
  const [mulliganSelection, setMulliganSelection] = useState<number[]>([]);
  const [setupResourceSelection, setSetupResourceSelection] = useState<number[]>([]);
  const [hoverPreview, setHoverPreview] = useState<{
    card: CardFull;
    side: "left" | "right";
  } | null>(null);

  const showPreview = useCallback((card: CardFull | null, clientX?: number) => {
    if (!card) {
      setHoverPreview(null);
      return;
    }
    const mid = typeof window !== "undefined" ? window.innerWidth * 0.5 : 720;
    const side: "left" | "right" = clientX !== undefined && clientX < mid ? "right" : "left";
    setHoverPreview({ card, side });
  }, []);

  // Close drawer with Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (activeDrawer) setActiveDrawer(null);
        else if (selectedAttackerUid !== null) setSelectedAttackerUid(null);
        else if (selectedHandIdx !== null) setSelectedHandIdx(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDrawer, selectedAttackerUid, selectedHandIdx]);

  const postToWorker = useCallback((msg: WorkerInboundMessage) => {
    workerRef.current?.postMessage(msg);
  }, []);

  const loadPuzzle = useCallback(
    (puzzle: CuratedPuzzle) => {
      setActivePuzzle(puzzle);
      setSelectedLockLine(null);
      setSelectedAttackerUid(null);
      setSelectedHandIdx(null);
      setSetupResourceSelection([]);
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
    ) => {
      const pDeck = availableDecks.find((d) => d.id === pDeckId) ?? STARTER_DECKS[0]!;
      const bDeck = availableDecks.find((d) => d.id === bDeckId) ?? STARTER_DECKS[1] ?? STARTER_DECKS[0]!;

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

      setActivePuzzle(null);
      setSelectedLockLine(null);
      setSelectedAttackerUid(null);
      setSelectedHandIdx(null);
      setSetupResourceSelection([]);
      setWorkerError(null);
      setReplayInfo(null);
      setReplayEncoded(undefined);
      setTerminalHash(undefined);

      postToWorker({ type: "START_MATCH", config, botKind: bKind });
    },
    [availableDecks, botDeckId, botKind, openDecklists, playerDeckId, postToWorker, seedInput],
  );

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
        setTerminalHash(msg.terminalStateHash);
        if (msg.replayEncoded) setReplayEncoded(msg.replayEncoded);
        setReplayInfo(msg.replayInfo ?? null);
        setSelectedAttackerUid(null);
        setSelectedHandIdx(null);
        setSetupResourceSelection([]);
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
      setSelectedAttackerUid(null);
      setSelectedHandIdx(null);
      setSetupResourceSelection([]);
      setHoverPreview(null);
      postToWorker({ type: "HUMAN_ACTION", action });
    },
    [botThinking, postToWorker, replayInfo],
  );

  const handleCopyReplay = () => {
    if (replayEncoded) {
      const url = buildReplayUrl(replayEncoded);
      navigator.clipboard
        ?.writeText(url)
        .then(() => setToast("Copied #replay= URL to clipboard!"))
        .catch(() => setToast(`Replay URL ready (${url.length} chars)`));
    } else {
      postToWorker({ type: "EXPORT_REPLAY" });
    }
  };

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

  const validAttackDefendersForSelected = useMemo(() => {
    const unitUids = new Set<number>();
    let canHitColony = false;
    if (selectedAttackerUid === null) return { unitUids, canHitColony };
    for (const a of legalActions) {
      if (a.type === "ATTACK" && a.attackerUid === selectedAttackerUid) {
        if (a.defender.kind === "COLONY") canHitColony = true;
        else unitUids.add(a.defender.uid);
      }
    }
    return { unitUids, canHitColony };
  }, [legalActions, selectedAttackerUid]);

  const selectedHandActions = useMemo(() => {
    if (selectedHandIdx === null) return [];
    return legalActions.filter(
      (a) =>
        (a.type === "PLAY_CARD" || a.type === "DISCARD_CARD" || a.type === "REGROUP_RESOURCE") &&
        a.handIndex === selectedHandIdx,
    );
  }, [legalActions, selectedHandIdx]);

  const handleHandCardClick = (handIndex: number) => {
    if (!obs || botThinking || replayInfo) return;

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

    const matching = legalActions.filter(
      (a) =>
        (a.type === "PLAY_CARD" || a.type === "DISCARD_CARD" || a.type === "REGROUP_RESOURCE") &&
        a.handIndex === handIndex,
    );
    if (matching.length === 1) {
      sendAction(matching[0]!);
    } else if (matching.length > 1) {
      setSelectedHandIdx((prev) => (prev === handIndex ? null : handIndex));
    }
  };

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

  const handleEnemyUnitClick = (uid: number) => {
    if (!obs || botThinking || replayInfo) return;
    if (obs.phase === "PENDING_AMBUSH") {
      const ambush = legalActions.find(
        (a) => a.type === "AMBUSH_ATTACK" && a.defenderUid === uid,
      );
      if (ambush) sendAction(ambush);
      return;
    }
    if (selectedAttackerUid !== null) {
      const atk = legalActions.find(
        (a) =>
          a.type === "ATTACK" &&
          a.attackerUid === selectedAttackerUid &&
          a.defender.kind === "UNIT" &&
          a.defender.uid === uid,
      );
      if (atk) sendAction(atk);
    }
  };

  const handleEnemyColonyClick = () => {
    if (selectedAttackerUid === null || botThinking || replayInfo) return;
    const atk = legalActions.find(
      (a) =>
        a.type === "ATTACK" &&
        a.attackerUid === selectedAttackerUid &&
        a.defender.kind === "COLONY",
    );
    if (atk) sendAction(atk);
  };

  const deployAction = legalActions.find((a) => a.type === "DEPLOY_DIRECTOR");
  const directorActions = legalActions.filter((a) => a.type === "ACTIVATE_DIRECTOR");
  const claimPriorityAction = legalActions.find((a) => a.type === "CLAIM_PRIORITY");
  const passAction = legalActions.find((a) => a.type === "PASS");
  const skipResourceAction = legalActions.find((a) => a.type === "SKIP_RESOURCE");
  const skipAmbushAction = legalActions.find((a) => a.type === "SKIP_AMBUSH");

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

  const renderUnitTile = (unit: UnitInstance, isFriendly: boolean) => {
    const { card, atk, maxHp } = getUnitDisplayStats(unit);
    const canAttack = isFriendly && attackingUnitUids.has(unit.uid);
    const isSelected = isFriendly && selectedAttackerUid === unit.uid;
    const isValidTarget =
      !isFriendly &&
      (validAttackDefendersForSelected.unitUids.has(unit.uid) ||
        (obs?.phase === "PENDING_AMBUSH" &&
          legalActions.some((a) => a.type === "AMBUSH_ATTACK" && a.defenderUid === unit.uid)));

    const basePrimitives: readonly Primitive[] =
      card.cardType === "UNIT" || card.cardType === "DIRECTOR" || card.cardType === "TOKEN"
        ? card.primitives
        : [];
    let armor = unit.tempArmorMod;
    for (const p of basePrimitives) {
      if (p === "ARMOR_1") armor += 1;
      if (p === "ARMOR_2") armor += 2;
    }
    const extraKeywords: Primitive[] = [];
    if ((unit.tempKeywordsMask & KEYWORD_BITS.OVERWHELM) !== 0) {
      extraKeywords.push("OVERWHELM");
    }

    const tileSvg = renderBoardTileSvg(
      card,
      {
        atk,
        maxHp,
        damage: unit.damage,
        hasShield: unit.hasShield,
        armor,
        exhausted: unit.exhausted,
        extraKeywords,
      },
      { width: 130, height: 118 },
    );

    const frame = resolveFrameVariant(card.aspects);

    return (
      <div
        key={unit.uid}
        className={`unit-tile unit-board-tile ${unit.exhausted ? "exhausted" : ""} ${
          canAttack ? "can-attack" : ""
        } ${isSelected ? "selected" : ""} ${isValidTarget ? "valid-target" : ""}`}
        data-testid={`board-tile-${card.id}`}
        data-doctrine={frame.doctrine}
        data-frame-variant={frame.variant}
        style={{ padding: 0, background: "transparent", border: "none", width: "130px" }}
        onClick={() => {
          if (isFriendly && canAttack) {
            setSelectedAttackerUid((prev) => (prev === unit.uid ? null : unit.uid));
          } else if (!isFriendly && isValidTarget) {
            handleEnemyUnitClick(unit.uid);
          }
        }}
        onMouseEnter={(e) => showPreview(card, e.clientX)}
        onMouseLeave={() => showPreview(null)}
        title={`${card.name} — ${atk}/${Math.max(0, maxHp - unit.damage)}`}
        dangerouslySetInnerHTML={{ __html: tileSvg }}
      />
    );
  };

  const selfColony = obs ? getCardFullByNumId(obs.self.colonyCardNumId) : null;
  const selfColonyMaxHp = selfColony?.cardType === "COLONY" ? selfColony.hp : 30;
  const selfColonyHp = obs ? Math.max(0, selfColonyMaxHp - obs.self.colonyDamage) : 30;
  const selfDirector = obs ? getCardFullByNumId(obs.self.directorCardNumId) : null;

  const oppColony = obs ? getCardFullByNumId(obs.opponent.colonyCardNumId) : null;
  const oppColonyMaxHp = oppColony?.cardType === "COLONY" ? oppColony.hp : 30;
  const oppColonyHp = obs ? Math.max(0, oppColonyMaxHp - obs.opponent.colonyDamage) : 30;
  const oppDirector = obs ? getCardFullByNumId(obs.opponent.directorCardNumId) : null;

  // Compact legal action buttons for keyboard/quick play & Gate 5 smoke test
  const quickLegalActions = useMemo(() => legalActions.slice(0, 12), [legalActions]);

  const isPlayerTurn = Boolean(obs && obs.activePlayer === obs.viewer && obs.phase !== "GAME_OVER");
  const isOpponentTurn = Boolean(obs && obs.activePlayer !== obs.viewer && obs.phase !== "GAME_OVER");

  const phasePrompt = useMemo(() => {
    if (!obs) return "Initializing simulation…";
    if (obs.phase === "GAME_OVER") {
      return obs.winner === obs.viewer ? "Victory — Enemy Colony neutralized" : "Defeat — Colony lost";
    }
    if (botThinking) return "Bot computing tactical response…";
    if (selectedAttackerUid !== null) return "Click an enemy unit in the same arena or the Enemy Colony";
    switch (obs.phase) {
      case "SETUP_MULLIGAN":
        return "Click cards to mark for partial mulligan, then confirm";
      case "SETUP_RESOURCES":
        return `Select 2 cards to resource face-up (${setupResourceSelection.length}/2)`;
      case "REGROUP_RESOURCE":
        return "Click 1 card to resource face-up, or Skip Resource";
      case "PENDING_DISCARD":
      case "REGROUP_DISCARD":
        return `Discard ${obs.pendingDiscardCount} card(s) from hand`;
      case "PENDING_AMBUSH":
        return "Hot-Drop: click a valid enemy unit to attack, or Skip";
      default:
        return isPlayerTurn
          ? "Play a card, click a ready unit to attack, or Pass / Claim Priority"
          : "Waiting for opponent…";
    }
  }, [botThinking, isPlayerTurn, obs, selectedAttackerUid, setupResourceSelection.length]);

  const handCardWidth = obs && obs.self.hand.length >= 7 ? 104 : 114;

  return (
    <div className="play-viewport">
      {/* Slim Mission Control Header */}
      <div className="play-hud-bar">
        <div className="play-hud-group">
          <span className="badge badge-cyan" data-testid="round-indicator">
            R{obs ? obs.round : "—"}
          </span>
          <span className="badge badge-amber" data-testid="phase-indicator">
            {obs ? obs.phase : "INIT"}
          </span>
          {obs && (
            <span className={`badge ${obs.priorityPlayer === obs.viewer ? "badge-emerald" : ""}`}>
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

        <div className="play-hud-group">
          <button
            type="button"
            className={`btn btn-sm ${activeDrawer === "setup" ? "btn-primary" : ""}`}
            onClick={() => setActiveDrawer((d) => (d === "setup" ? null : "setup"))}
            data-testid="drawer-setup-btn"
          >
            Setup &amp; Puzzles
          </button>
          {obs && obs.openDecklists && opponentManifestRows.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${activeDrawer === "manifest" ? "btn-primary" : ""}`}
              onClick={() => setActiveDrawer((d) => (d === "manifest" ? null : "manifest"))}
              data-testid="drawer-manifest-btn"
            >
              Opp Manifest ({opponentRemainingCount})
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${activeDrawer === "log" ? "btn-primary" : ""}`}
            onClick={() => setActiveDrawer((d) => (d === "log" ? null : "log"))}
            data-testid="drawer-log-btn"
          >
            Log ({actionLog.length})
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (replayParam || puzzleParam) navigateTo("play");
              startMatch(playerDeckId, botDeckId, botKind, seedInput, openDecklists);
            }}
          >
            New Match
          </button>
          <button type="button" className="btn btn-sm" onClick={handleCopyReplay}>
            Replay URL
          </button>
        </div>
      </div>

      {/* Compact Conditional Banners (Puzzle / Replay / Error / Toast) */}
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
            <button type="button" className="btn btn-amber btn-sm" onClick={() => loadPuzzle(activePuzzle)}>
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
            <span className={`badge ${replayInfo.ok && replayInfo.formatHashMatch ? "badge-emerald" : "badge-crimson"}`}>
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
                  style={{ borderColor: "var(--accent-emerald)", color: "var(--accent-emerald)" }}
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
            {replayInfo.analysis?.missedBallisticLocks.slice(0, 2).map((m) => (
              <button
                key={`${m.ply}-${m.player}`}
                type="button"
                className="btn btn-sm"
                style={{ borderColor: "var(--accent-amber)", color: "var(--accent-amber)" }}
                onClick={() => {
                  handleSeekReplay(m.ply, m.player);
                  setSelectedLockLine({
                    label: `Missed Lock P${m.player + 1} (#${m.ply})`,
                    actions: m.winningLine,
                  });
                }}
              >
                ▲ Miss P{m.player + 1} #{m.ply}
              </button>
            ))}
          </div>
          <div className="play-hud-group">
            <button type="button" className="btn btn-sm" onClick={() => handleSeekReplay(0)} disabled={replayInfo.currentPly <= 0}>
              |&lt;
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handleSeekReplay(replayInfo.currentPly - 1)} disabled={replayInfo.currentPly <= 0}>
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
            <button type="button" className="btn btn-sm" onClick={() => handleSeekReplay(replayInfo.currentPly + 1)} disabled={replayInfo.currentPly >= replayInfo.totalPlies}>
              &gt;
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handleSeekReplay(replayInfo.totalPlies)} disabled={replayInfo.currentPly >= replayInfo.totalPlies}>
              &gt;|
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handleSeekReplay(replayInfo.currentPly, replayViewer === 0 ? 1 : 0)}>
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
            <div className="mono" style={{ width: "100%", fontSize: "11px", color: "var(--text-secondary)" }}>
              <strong>{selectedLockLine.label}:</strong>{" "}
              {selectedLockLine.actions.map((a) => describeAction(a, obs)).join(" → ")}
            </div>
          )}
        </div>
      )}

      {workerError && (
        <div className="play-compact-banner play-banner-crimson mono" style={{ fontSize: "11px" }}>
          <span>WORKER ERROR: {workerError}</span>
          <button type="button" className="btn btn-sm" onClick={() => setWorkerError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {toast && (
        <div className="play-compact-banner play-banner-emerald mono" style={{ fontSize: "11px" }}>
          <span>{toast}</span>
          <button type="button" className="btn btn-sm" onClick={() => setToast(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Opponent Economy Strip */}
      {obs && (
        <div className={`play-econ-strip opp-econ ${isOpponentTurn ? "is-active" : ""}`}>
          <div className="play-hud-group">
            <span className="mono" style={{ fontSize: "11px", fontWeight: 700, color: "var(--text-secondary)" }}>
              OPPONENT
            </span>
            <span className="badge badge-cyan">
              RES {obs.opponent.readyResources}/{obs.opponent.totalResources}
            </span>
            <span
              className={`badge ${obs.opponent.capacitor === 1 ? "badge-emerald" : ""}`}
              title="Opponent One-Slot Capacitor (Events / Command Actions only)"
            >
              CAP [{obs.opponent.capacitor}/1]
            </span>
            {obs.opponent.hasDeltaVCell && (
              <span className="badge badge-amber" title="Player 2 single-use +1 Delta-V Cell">
                ΔV +1
              </span>
            )}
            <span className="badge">HAND {obs.opponent.handCount}</span>
            <span className="badge">DECK {obs.opponent.deckCount}</span>
            <span className="badge">DISC {obs.opponent.discard.length}</span>
          </div>

          <div className="play-manifest-inline">
            <span className="mono" style={{ fontSize: "10px", color: "var(--text-muted)" }}>
              RESOURCES:
            </span>
            {obs.opponent.resourcedCardNumIds.length === 0 ? (
              <span className="mono" style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                —
              </span>
            ) : (
              obs.opponent.resourcedCardNumIds.map((numId, i) => {
                const c = getCardFullByNumId(numId);
                return (
                  <span
                    key={`${numId}-${i}`}
                    className="manifest-chip"
                    onMouseEnter={(e) => showPreview(c, e.clientX)}
                    onMouseLeave={() => showPreview(null)}
                    title={`Opponent resource: ${c.name}`}
                  >
                    {c.name}
                  </span>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Main 3-Column Karabast-Style Tabletop: Orbital (Left) | Command Spine (Center) | Surface (Right) */}
      <div className="play-tabletop" data-testid="play-table">
        {/* LEFT ARENA: ORBITAL */}
        <section className="arena-column orbital">
          <div className="arena-half arena-half-opp">
            {obs && obs.opponent.orbital.length > 0 ? (
              obs.opponent.orbital.map((u) => renderUnitTile(u, false))
            ) : (
              <span className="arena-empty-label">OPP ORBITAL CLEAR</span>
            )}
          </div>
          <div className="arena-midline orbital">
            <span>ORBITAL ARENA</span>
            <span>{obs ? `${obs.opponent.orbital.length}/6 · ${obs.self.orbital.length}/6` : "0/6"}</span>
          </div>
          <div className="arena-half arena-half-self">
            {obs && obs.self.orbital.length > 0 ? (
              obs.self.orbital.map((u) => renderUnitTile(u, true))
            ) : (
              <span className="arena-empty-label">YOUR ORBITAL CLEAR</span>
            )}
          </div>
        </section>

        {/* CENTER SPINE: COLONIES, DIRECTORS & TURN HUB */}
        <aside className="command-spine">
          {/* Opponent Colony */}
          {obs && (
            <div
              className={`colony-plate opp-colony ${
                validAttackDefendersForSelected.canHitColony ? "valid-target" : ""
              }`}
              onClick={handleEnemyColonyClick}
              onMouseEnter={(e) => oppColony && showPreview(oppColony, e.clientX)}
              onMouseLeave={() => showPreview(null)}
            >
              <div className="colony-plate-head">
                <span className="colony-plate-name">{oppColony?.name ?? "Enemy Colony"}</span>
                <span className="colony-plate-hp mono">
                  {oppColonyHp}/{oppColonyMaxHp}
                </span>
              </div>
              <div className="colony-hp-bar" style={{ width: "100%" }}>
                <div
                  className="colony-hp-fill"
                  style={{ width: `${Math.round((oppColonyHp / oppColonyMaxHp) * 100)}%` }}
                />
              </div>
              {validAttackDefendersForSelected.canHitColony && (
                <div className="colony-attack-cta mono">CLICK TO ATTACK COLONY</div>
              )}
            </div>
          )}

          {/* Opponent Director */}
          {obs && (
            <div
              className={`director-plate ${obs.opponent.directorExhausted ? "exhausted" : ""}`}
              onMouseEnter={(e) => oppDirector && showPreview(oppDirector, e.clientX)}
              onMouseLeave={() => showPreview(null)}
            >
              <span className="director-plate-name">{oppDirector?.name ?? "Director"}</span>
              <span className="badge" style={{ fontSize: "9px" }}>
                {obs.opponent.directorInCommand
                  ? obs.opponent.directorExhausted
                    ? "CMD EXH"
                    : "CMD RDY"
                  : "ON BOARD"}
              </span>
            </div>
          )}

          {/* Central Turn & Action Hub */}
          <div className={`turn-hub ${isPlayerTurn ? "is-player" : ""}`}>
            {obs && obs.phase === "GAME_OVER" ? (
              <>
                <div
                  className="mono"
                  style={{
                    fontSize: "13px",
                    fontWeight: 800,
                    color: obs.winner === obs.viewer ? "var(--accent-emerald)" : "var(--accent-crimson)",
                    textAlign: "center",
                  }}
                >
                  {obs.winner === obs.viewer ? "VICTORY" : "DEFEAT"}
                </div>
                {terminalHash && (
                  <div className="mono" style={{ fontSize: "9px", color: "var(--text-muted)", textAlign: "center" }}>
                    #{terminalHash.slice(0, 14)}
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ width: "100%" }}
                  onClick={() => startMatch(playerDeckId, botDeckId, botKind, seedInput + 1)}
                >
                  Rematch (Seed {seedInput + 1})
                </button>
              </>
            ) : (
              <>
                <div className="turn-hub-status mono">
                  {botThinking ? "BOT THINKING…" : isPlayerTurn ? "YOUR ACTION" : "OPPONENT TURN"}
                </div>

                <div className="turn-hub-buttons">
                  {obs?.phase === "SETUP_MULLIGAN" && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleConfirmMulligan}
                    >
                      {mulliganSelection.length === 0
                        ? "Keep Hand"
                        : `Mulligan (${mulliganSelection.length})`}
                    </button>
                  )}
                  {obs?.phase === "SETUP_RESOURCES" && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={setupResourceSelection.length !== 2}
                      onClick={handleConfirmSetupResources}
                    >
                      Confirm 2 Res ({setupResourceSelection.length}/2)
                    </button>
                  )}
                  {deployAction && (
                    <button
                      type="button"
                      className="btn btn-amber btn-sm"
                      onClick={() => sendAction(deployAction)}
                    >
                      {obs?.self.directorDeployCount === 1 ? "Redeploy (+2)" : "Deploy Director"}
                    </button>
                  )}
                  {directorActions.length === 1 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => sendAction(directorActions[0]!)}
                    >
                      Command Action
                    </button>
                  )}
                  {claimPriorityAction && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => sendAction(claimPriorityAction)}
                    >
                      Claim Priority
                    </button>
                  )}
                  {passAction && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => sendAction(passAction)}
                    >
                      Pass
                    </button>
                  )}
                  {skipResourceAction && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => sendAction(skipResourceAction)}
                    >
                      Skip Resource
                    </button>
                  )}
                  {skipAmbushAction && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => sendAction(skipAmbushAction)}
                    >
                      Skip Hot-Drop
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Your Director */}
          {obs && (
            <div
              className={`director-plate self-director ${obs.self.directorExhausted ? "exhausted" : ""} ${
                deployAction || directorActions.length > 0 ? "actionable" : ""
              }`}
              onClick={() => {
                if (directorActions.length === 1) sendAction(directorActions[0]!);
                else if (deployAction) sendAction(deployAction);
              }}
              onMouseEnter={(e) => selfDirector && showPreview(selfDirector, e.clientX)}
              onMouseLeave={() => showPreview(null)}
            >
              <span className="director-plate-name">{selfDirector?.name ?? "Director"}</span>
              <span className="badge badge-amber" style={{ fontSize: "9px" }}>
                {obs.self.directorInCommand
                  ? obs.self.directorExhausted
                    ? "CMD EXH"
                    : "CMD RDY"
                  : "ON BOARD"}
              </span>
            </div>
          )}

          {/* Your Colony */}
          {obs && (
            <div
              className="colony-plate self-colony"
              onMouseEnter={(e) => selfColony && showPreview(selfColony, e.clientX)}
              onMouseLeave={() => showPreview(null)}
            >
              <div className="colony-plate-head">
                <span className="colony-plate-name">{selfColony?.name ?? "Your Colony"}</span>
                <span className="colony-plate-hp mono">
                  {selfColonyHp}/{selfColonyMaxHp}
                </span>
              </div>
              <div className="colony-hp-bar" style={{ width: "100%" }}>
                <div
                  className="colony-hp-fill"
                  style={{ width: `${Math.round((selfColonyHp / selfColonyMaxHp) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </aside>

        {/* RIGHT ARENA: SURFACE */}
        <section className="arena-column surface">
          <div className="arena-half arena-half-opp">
            {obs && obs.opponent.surface.length > 0 ? (
              obs.opponent.surface.map((u) => renderUnitTile(u, false))
            ) : (
              <span className="arena-empty-label">OPP SURFACE CLEAR</span>
            )}
          </div>
          <div className="arena-midline surface">
            <span>SURFACE ARENA</span>
            <span>{obs ? `${obs.opponent.surface.length}/6 · ${obs.self.surface.length}/6` : "0/6"}</span>
          </div>
          <div className="arena-half arena-half-self">
            {obs && obs.self.surface.length > 0 ? (
              obs.self.surface.map((u) => renderUnitTile(u, true))
            ) : (
              <span className="arena-empty-label">YOUR SURFACE CLEAR</span>
            )}
          </div>
        </section>
      </div>

      {/* Bottom Dock: Your Economy + Pre-Mulligan Briefing + Horizontal Hand + Quick Legal Actions */}
      {obs && (
        <div className="play-bottom-dock">
          {/* Your Economy & Prompt Strip */}
          <div className={`play-econ-strip self-econ ${isPlayerTurn ? "is-active" : ""}`}>
            <div className="play-hud-group">
              <span className="badge badge-cyan">
                RES {obs.self.readyResources}/{obs.self.totalResources}
              </span>
              <span
                className={`badge ${obs.self.capacitor === 1 ? "badge-emerald" : ""}`}
                title="One-Slot Capacitor (auto-spent first on Events & Command Actions)"
              >
                CAP [{obs.self.capacitor}/1]
              </span>
              {obs.self.hasDeltaVCell && (
                <span className="badge badge-amber" title="Single-use +1 Delta-V Cell">
                  ΔV +1
                </span>
              )}
              <span className="badge">HAND {obs.self.hand.length}</span>
              <span className="badge">DECK {obs.self.deckCount}</span>
              <span className="badge">DISC {obs.self.discard.length}</span>
              {obs.self.resourcedCardNumIds.length > 0 && (
                <div className="play-manifest-inline">
                  {obs.self.resourcedCardNumIds.map((numId, i) => {
                    const c = getCardFullByNumId(numId);
                    return (
                      <span
                        key={`${numId}-${i}`}
                        className="manifest-chip"
                        onMouseEnter={(e) => showPreview(c, e.clientX)}
                        onMouseLeave={() => showPreview(null)}
                        title={`Your resource: ${c.name}`}
                      >
                        {c.name}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="play-prompt-text mono">
              {preMulliganBriefing ? (
                <span data-testid="pre-mulligan-briefing" style={{ display: "inline-flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ color: "var(--accent-cyan)", fontWeight: 700 }}>OPP DECK:</span>
                  <span>0–2: {preMulliganBriefing.lowCostCount}</span>
                  <span>3–4: {preMulliganBriefing.midCostCount}</span>
                  <span>5+: {preMulliganBriefing.highCostCount}</span>
                  <span style={{ color: "var(--accent-amber)" }}>REM {preMulliganBriefing.removalCount}</span>
                  <span style={{ color: "var(--accent-crimson)" }}>SWP {preMulliganBriefing.sweeperCount}</span>
                  <span style={{ color: "var(--accent-emerald)" }}>HEAL {preMulliganBriefing.healingCount}</span>
                </span>
              ) : (
                phasePrompt
              )}
            </div>
          </div>

          {/* Multi-target floating picker when a clicked hand card has >1 legal target */}
          {selectedHandActions.length > 1 && (
            <div className="target-picker-bar">
              <span className="mono" style={{ fontSize: "11px", color: "var(--accent-amber)", fontWeight: 700 }}>
                CHOOSE TARGET:
              </span>
              {selectedHandActions.map((act, i) => (
                <button
                  key={i}
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => sendAction(act)}
                >
                  {describeAction(act, obs)}
                </button>
              ))}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSelectedHandIdx(null)}
              >
                Cancel
              </button>
            </div>
          )}

          {/* Horizontal Single-Row Hand */}
          <div className="play-hand-row">
            {obs.self.hand.length === 0 ? (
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
                const isSelected =
                  selectedHandIdx === idx || isMarkedResource || isMarkedMulligan;

                return (
                  <div
                    key={`${numId}-${idx}`}
                    className={`play-hand-card ${isPlayable ? "playable" : ""} ${
                      isSelected ? "selected" : ""
                    }`}
                    style={{ width: `${handCardWidth}px` }}
                    onClick={() => handleHandCardClick(idx)}
                    onMouseEnter={(e) => showPreview(card, e.clientX)}
                    onMouseLeave={() => showPreview(null)}
                  >
                    <CardView
                      card={card}
                      width={handCardWidth - 8}
                      height={Math.round(((handCardWidth - 8) * 352) / 252)}
                    />
                    <div className="play-hand-card-foot">
                      <span
                        className={`badge ${
                          isMarkedMulligan || isMarkedResource ? "badge-amber" : "badge-cyan"
                        }`}
                        style={{ fontSize: "9px", padding: "1px 5px" }}
                      >
                        {isMarkedMulligan ? "REDRAW" : isMarkedResource ? "RES" : `COST ${effCost}`}
                      </span>
                      <span className="mono" style={{ fontSize: "9px", color: "var(--text-muted)" }}>
                        #{idx + 1}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Single-Row Scrollable Legal Actions Strip (1-click access & Gate 5 smoke test) */}
          {!replayInfo && legalActions.length > 0 && (
            <div className="play-quick-actions">
              <span className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", flexShrink: 0 }}>
                ACTIONS ({legalActions.length}):
              </span>
              {quickLegalActions.map((act, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="btn btn-sm"
                  data-testid="legal-action-btn"
                  disabled={botThinking}
                  onClick={() => sendAction(act)}
                  style={{ flexShrink: 0 }}
                >
                  {describeAction(act, obs)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Floating Hover Card Inspector Popup (positioned opposite cursor, never blocks clicks) */}
      {hoverPreview && (
        <div
          className={`play-hover-inspector ${
            hoverPreview.side === "left" ? "side-left" : "side-right"
          }`}
          data-testid="play-hover-inspector"
        >
          <CardView
            card={hoverPreview.card}
            width={264}
            height={Math.round((264 * 352) / 252)}
          />
        </div>
      )}

      {/* Slide-Over Drawers (Setup & Puzzles / Opponent Manifest / Telemetry Log) */}
      {activeDrawer && (
        <div className="play-drawer-backdrop" onClick={() => setActiveDrawer(null)}>
          <aside
            className="play-drawer"
            onClick={(e) => e.stopPropagation()}
            data-testid={`play-drawer-${activeDrawer}`}
          >
            <div className="play-drawer-header">
              <h2 className="panel-title">
                {activeDrawer === "setup" && "Match Setup & Puzzles"}
                {activeDrawer === "manifest" && `Opponent Manifest (${opponentRemainingCount} left)`}
                {activeDrawer === "log" && `Telemetry Log (${actionLog.length})`}
              </h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setActiveDrawer(null)}
              >
                Close ✕
              </button>
            </div>

            <div className="play-drawer-body">
              {activeDrawer === "setup" && (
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
                    style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "12px", cursor: "pointer" }}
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
                      startMatch(playerDeckId, botDeckId, botKind, seedInput, openDecklists);
                      setActiveDrawer(null);
                    }}
                  >
                    Start New Match
                  </button>

                  <hr style={{ border: "none", borderTop: "1px solid var(--border-subtle)", width: "100%" }} />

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
                        setActiveDrawer(null);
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
                </div>
              )}

              {activeDrawer === "manifest" && obs && (
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }} data-testid="opponent-manifest-drawer">
                  <div
                    className="mono"
                    style={{
                      fontSize: "11px",
                      color: "var(--text-muted)",
                      marginBottom: "6px",
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <span>
                      OPP RES {obs.opponent.readyResources}/{obs.opponent.totalResources}
                      {obs.opponent.capacitor > 0 ? ` · CAP ${obs.opponent.capacitor}` : ""}
                      {obs.opponent.hasDeltaVCell ? " · ΔV" : ""}
                    </span>
                    <span style={{ color: "var(--accent-emerald)" }}>● Affordable</span>
                  </div>
                  {opponentManifestRows.map((row) => (
                    <div
                      key={row.cardNumId}
                      onMouseEnter={(e) => showPreview(row.card, e.clientX)}
                      onMouseLeave={() => showPreview(null)}
                      className="mono"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        padding: "5px 8px",
                        borderRadius: "5px",
                        fontSize: "12px",
                        cursor: "pointer",
                        opacity: row.remainingCopies === 0 ? 0.42 : 1,
                        background: row.affordableNow
                          ? "rgba(16, 185, 129, 0.14)"
                          : "rgba(15, 23, 42, 0.55)",
                        border: row.affordableNow
                          ? "1px solid rgba(16, 185, 129, 0.45)"
                          : "1px solid var(--border-subtle)",
                      }}
                    >
                      <span
                        style={{
                          minWidth: "20px",
                          textAlign: "center",
                          color: row.affordableNow ? "var(--accent-emerald)" : "var(--accent-cyan)",
                          fontWeight: 700,
                        }}
                      >
                        {row.effectiveCost}
                      </span>
                      <span
                        style={{
                          flex: 1,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          textDecoration: row.remainingCopies === 0 ? "line-through" : "none",
                        }}
                      >
                        {row.card.name}
                      </span>
                      <span
                        style={{
                          color:
                            row.remainingCopies === 0
                              ? "var(--text-muted)"
                              : row.affordableNow
                                ? "var(--accent-emerald)"
                                : "var(--text-secondary)",
                          fontWeight: 700,
                        }}
                      >
                        {row.remainingCopies}/{row.totalCopies}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {activeDrawer === "log" && (
                <div className="action-log" style={{ maxHeight: "none" }}>
                  {actionLog.length === 0 ? (
                    <div className="action-log-item">Match initialized. Awaiting opening decisions.</div>
                  ) : (
                    [...actionLog].reverse().map((entry) => (
                      <div key={entry.ply} className={`action-log-item p${entry.player}`}>
                        <span style={{ color: "var(--text-muted)" }}>
                          [R{entry.round}·#{entry.ply}]
                        </span>{" "}
                        <strong>{entry.player === 0 ? "YOU" : "BOT"}:</strong> {entry.summary}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
