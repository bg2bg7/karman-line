import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CardFull, DeckList } from "@game/cards";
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
import { buildReplayUrl, navigateTo } from "../lib/router";
import type {
  ActionLogEntry,
  BotKind,
  ReplayVerificationInfo,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from "../worker/protocol";

export interface PlayPageProps {
  replayParam?: string | null;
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
    case "CLAIM_INITIATIVE":
      return "Claim Initiative";
    case "PASS":
      return "Pass";
    case "AMBUSH_ATTACK":
      return `Ambush → ${formatTargetRef({ kind: "UNIT", uid: action.defenderUid }, obs)}`;
    case "SKIP_AMBUSH":
      return "Skip Ambush";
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

export function PlayPage({ replayParam }: PlayPageProps) {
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
  const [setupResourceSelection, setSetupResourceSelection] = useState<number[]>([]);
  const [inspectedCard, setInspectedCard] = useState<CardFull | null>(null);

  const postToWorker = useCallback((msg: WorkerInboundMessage) => {
    workerRef.current?.postMessage(msg);
  }, []);

  const startMatch = useCallback(
    (pDeckId = playerDeckId, bDeckId = botDeckId, bKind = botKind, seed = seedInput) => {
      const pDeck = availableDecks.find((d) => d.id === pDeckId) ?? STARTER_DECKS[0]!;
      const bDeck = availableDecks.find((d) => d.id === bDeckId) ?? STARTER_DECKS[1] ?? STARTER_DECKS[0]!;

      const config: MatchSetupConfig = {
        seed: Number.isFinite(seed) ? Math.floor(seed) : 42,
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

      setSelectedAttackerUid(null);
      setSelectedHandIdx(null);
      setSetupResourceSelection([]);
      setWorkerError(null);
      setReplayInfo(null);
      setReplayEncoded(undefined);
      setTerminalHash(undefined);

      postToWorker({ type: "START_MATCH", config, botKind: bKind });
    },
    [availableDecks, botDeckId, botKind, playerDeckId, postToWorker, seedInput],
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

  // Boot match or load replay when worker is ready / replayParam changes
  useEffect(() => {
    if (!workerRef.current) return;
    if (replayParam) {
      setWorkerError(null);
      postToWorker({ type: "LOAD_REPLAY", encoded: replayParam, viewer: 0 });
    } else {
      startMatch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayParam]);

  const sendAction = useCallback(
    (action: GameAction) => {
      if (botThinking || replayInfo) return;
      setSelectedAttackerUid(null);
      setSelectedHandIdx(null);
      setSetupResourceSelection([]);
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
  const claimInitAction = legalActions.find((a) => a.type === "CLAIM_INITIATIVE");
  const passAction = legalActions.find((a) => a.type === "PASS");
  const skipResourceAction = legalActions.find((a) => a.type === "SKIP_RESOURCE");
  const skipAmbushAction = legalActions.find((a) => a.type === "SKIP_AMBUSH");

  const renderUnitTile = (unit: UnitInstance, isFriendly: boolean) => {
    const { card, atk, maxHp, remHp, keywords } = getUnitDisplayStats(unit);
    const canAttack = isFriendly && attackingUnitUids.has(unit.uid);
    const isSelected = isFriendly && selectedAttackerUid === unit.uid;
    const isValidTarget =
      !isFriendly &&
      (validAttackDefendersForSelected.unitUids.has(unit.uid) ||
        (obs?.phase === "PENDING_AMBUSH" &&
          legalActions.some((a) => a.type === "AMBUSH_ATTACK" && a.defenderUid === unit.uid)));

    return (
      <div
        key={unit.uid}
        className={`unit-tile ${unit.exhausted ? "exhausted" : ""} ${
          canAttack ? "can-attack" : ""
        } ${isSelected ? "selected" : ""} ${isValidTarget ? "valid-target" : ""}`}
        onClick={() => {
          setInspectedCard(card);
          if (isFriendly && canAttack) {
            setSelectedAttackerUid((prev) => (prev === unit.uid ? null : unit.uid));
          } else if (!isFriendly && isValidTarget) {
            handleEnemyUnitClick(unit.uid);
          }
        }}
        onMouseEnter={() => setInspectedCard(card)}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
          <span
            style={{
              fontSize: "11px",
              fontWeight: 700,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={card.name}
          >
            {card.name}
          </span>
          {unit.hasShield && <span className="badge badge-cyan">SHD</span>}
        </div>
        <div
          className="mono"
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginTop: "6px",
            fontSize: "12px",
            fontWeight: 800,
          }}
        >
          <span style={{ color: "var(--accent-amber)" }}>ATK {atk}</span>
          <span style={{ color: unit.damage > 0 ? "var(--accent-crimson)" : "var(--accent-emerald)" }}>
            HP {remHp}/{maxHp}
          </span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "3px", marginTop: "5px" }}>
          {unit.exhausted && <span className="badge">EXH</span>}
          {keywords.slice(0, 3).map((kw) => (
            <span key={kw} className="badge" style={{ fontSize: "9px", padding: "1px 4px" }}>
              {kw}
            </span>
          ))}
        </div>
      </div>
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

  // Compact legal action buttons for quick play & smoke tests (capped at 12 visible quick buttons)
  const quickLegalActions = useMemo(() => legalActions.slice(0, 12), [legalActions]);

  return (
    <div>
      {/* Mission Control Bar */}
      <section className="panel play-topbar">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
          <span className="badge badge-cyan" data-testid="round-indicator">
            ROUND {obs ? obs.round : "—"}
          </span>
          <span className="badge badge-amber" data-testid="phase-indicator">
            {obs ? obs.phase : "INITIALIZING"}
          </span>
          {obs && (
            <span className={`badge ${obs.initiativePlayer === obs.viewer ? "badge-emerald" : ""}`}>
              INITIATIVE: {obs.initiativePlayer === obs.viewer ? "YOU" : "OPPONENT"}
            </span>
          )}
          {botThinking && <span className="badge badge-amber">BOT COMPUTING…</span>}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }}>
          <select
            className="select"
            value={playerDeckId}
            onChange={(e) => setPlayerDeckId(e.target.value)}
            aria-label="Player deck"
          >
            {availableDecks.map((d) => (
              <option key={d.id} value={d.id}>
                P1: {d.name}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={botDeckId}
            onChange={(e) => setBotDeckId(e.target.value)}
            aria-label="Bot deck"
          >
            {STARTER_DECKS.map((d) => (
              <option key={d.id} value={d.id}>
                Bot: {d.name}
              </option>
            ))}
          </select>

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

          <input
            type="number"
            className="input mono"
            style={{ width: "74px" }}
            value={seedInput}
            onChange={(e) => setSeedInput(Number(e.target.value))}
            aria-label="Match seed"
            title="Deterministic PRNG Seed"
          />

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (replayParam) navigateTo("play");
              startMatch(playerDeckId, botDeckId, botKind, seedInput);
            }}
          >
            New Match
          </button>

          <button type="button" className="btn btn-sm" onClick={handleCopyReplay}>
            Copy Replay URL
          </button>
        </div>
      </section>

      {workerError && (
        <div className="panel" style={{ borderColor: "var(--accent-crimson)", marginBottom: "12px" }}>
          <span className="mono" style={{ color: "var(--accent-crimson)" }}>
            WORKER ERROR: {workerError}
          </span>
        </div>
      )}

      {toast && (
        <div
          className="panel mono"
          style={{
            borderColor: "var(--accent-emerald)",
            marginBottom: "12px",
            padding: "8px 14px",
            fontSize: "12px",
            display: "flex",
            justifyContent: "space-between",
          }}
        >
          <span>{toast}</span>
          <button type="button" className="btn btn-sm" onClick={() => setToast(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Replay Viewer Controls */}
      {replayInfo && (
        <section className="panel" style={{ marginBottom: "12px", borderColor: "var(--accent-cyan)" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
              <span className="badge badge-cyan">REPLAY VIEWER</span>
              <span className={`badge ${replayInfo.formatHashMatch ? "badge-emerald" : "badge-crimson"}`}>
                FORMAT HASH: {replayInfo.formatHashMatch ? "VERIFIED" : "MISMATCH"}
              </span>
              <span className={`badge ${replayInfo.ok ? "badge-emerald" : "badge-crimson"}`}>
                TERMINAL HASH: {replayInfo.ok ? "VERIFIED" : "MISMATCH"}
              </span>
              <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                PLY {replayInfo.currentPly} / {replayInfo.totalPlies}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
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
                onClick={() => handleSeekReplay(replayInfo.currentPly, replayViewer === 0 ? 1 : 0)}
              >
                View: P{replayViewer + 1}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  navigateTo("play");
                  startMatch();
                }}
              >
                Exit Replay
              </button>
            </div>
          </div>
          {replayInfo.error && (
            <div className="mono" style={{ color: "var(--accent-crimson)", fontSize: "11px", marginTop: "6px" }}>
              {replayInfo.error}
            </div>
          )}
        </section>
      )}

      {/* Main Play Layout */}
      <div className="play-layout">
        <div className="play-table" data-testid="play-table">
          {/* Game Over Banner */}
          {obs && obs.phase === "GAME_OVER" && (
            <div
              className="panel"
              style={{
                borderColor:
                  obs.winner === obs.viewer ? "var(--accent-emerald)" : "var(--accent-crimson)",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
              }}
            >
              <div>
                <div className="mono" style={{ fontSize: "16px", fontWeight: 800 }}>
                  {obs.winner === obs.viewer ? "VICTORY — ENEMY COLONY NEUTRALIZED" : "DEFEAT — COLONY LOST"}
                </div>
                {terminalHash && (
                  <div className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                    TERMINAL_STATE_HASH: {terminalHash.slice(0, 24)}…
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button type="button" className="btn btn-sm" onClick={handleCopyReplay}>
                  Copy Replay URL
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => startMatch(playerDeckId, botDeckId, botKind, seedInput + 1)}
                >
                  Rematch (Seed {seedInput + 1})
                </button>
              </div>
            </div>
          )}

          {/* Opponent Flank */}
          {obs && (
            <div
              className={`player-flank ${obs.activePlayer !== obs.viewer && obs.phase !== "GAME_OVER" ? "active-turn" : ""}`}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div
                  style={{
                    cursor: validAttackDefendersForSelected.canHitColony ? "pointer" : "default",
                    padding: "4px 8px",
                    borderRadius: "6px",
                    border: validAttackDefendersForSelected.canHitColony
                      ? "1px solid var(--accent-crimson)"
                      : "1px solid transparent",
                  }}
                  onClick={handleEnemyColonyClick}
                  onMouseEnter={() => oppColony && setInspectedCard(oppColony)}
                >
                  <div className="mono" style={{ fontSize: "12px", fontWeight: 700 }}>
                    OPPONENT: {oppColony?.name ?? "Colony"}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "4px" }}>
                    <div className="colony-hp-bar">
                      <div
                        className="colony-hp-fill"
                        style={{ width: `${Math.round((oppColonyHp / oppColonyMaxHp) * 100)}%` }}
                      />
                    </div>
                    <span className="mono" style={{ fontSize: "12px", fontWeight: 700 }}>
                      {oppColonyHp}/{oppColonyMaxHp} HP
                    </span>
                  </div>
                </div>

                {validAttackDefendersForSelected.canHitColony && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleEnemyColonyClick}
                  >
                    Attack Enemy Colony
                  </button>
                )}
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
                <span
                  className="badge"
                  onMouseEnter={() => oppDirector && setInspectedCard(oppDirector)}
                >
                  DIR: {oppDirector?.name}{" "}
                  {obs.opponent.directorInCommand
                    ? obs.opponent.directorExhausted
                      ? "(CMD EXH)"
                      : "(CMD RDY)"
                    : "(DEPLOYED)"}
                </span>
                <span className="badge badge-cyan">
                  RES {obs.opponent.readyResources}/{obs.opponent.totalResources}
                </span>
                <span className="badge">HAND {obs.opponent.handCount}</span>
                <span className="badge">DECK {obs.opponent.deckCount}</span>
              </div>
            </div>
          )}

          {/* Orbital Arena (Top Lane) */}
          <div className="arena-lane orbital">
            <div className="arena-label">
              <span>ORBITAL ARENA // LOW-ORBIT THEATER</span>
              <span>MAX 6 UNITS / SIDE</span>
            </div>
            <div className="unit-row">
              {obs && obs.opponent.orbital.length > 0 ? (
                obs.opponent.orbital.map((u) => renderUnitTile(u, false))
              ) : (
                <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  [Opponent Orbital Clear]
                </span>
              )}
            </div>
            <div className="unit-row">
              {obs && obs.self.orbital.length > 0 ? (
                obs.self.orbital.map((u) => renderUnitTile(u, true))
              ) : (
                <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  [Friendly Orbital Clear]
                </span>
              )}
            </div>
          </div>

          {/* Surface Arena (Bottom Lane) */}
          <div className="arena-lane surface">
            <div className="arena-label">
              <span>SURFACE ARENA // PLANETARY THEATER</span>
              <span>MAX 6 UNITS / SIDE</span>
            </div>
            <div className="unit-row">
              {obs && obs.opponent.surface.length > 0 ? (
                obs.opponent.surface.map((u) => renderUnitTile(u, false))
              ) : (
                <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  [Opponent Surface Clear]
                </span>
              )}
            </div>
            <div className="unit-row">
              {obs && obs.self.surface.length > 0 ? (
                obs.self.surface.map((u) => renderUnitTile(u, true))
              ) : (
                <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  [Friendly Surface Clear]
                </span>
              )}
            </div>
          </div>

          {/* Player Flank + Command Zone */}
          {obs && (
            <div
              className={`player-flank ${obs.activePlayer === obs.viewer && obs.phase !== "GAME_OVER" ? "active-turn" : ""}`}
            >
              <div
                style={{ display: "flex", alignItems: "center", gap: "12px" }}
                onMouseEnter={() => selfColony && setInspectedCard(selfColony)}
              >
                <div>
                  <div className="mono" style={{ fontSize: "12px", fontWeight: 700 }}>
                    YOU: {selfColony?.name ?? "Colony"}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "4px" }}>
                    <div className="colony-hp-bar">
                      <div
                        className="colony-hp-fill"
                        style={{ width: `${Math.round((selfColonyHp / selfColonyMaxHp) * 100)}%` }}
                      />
                    </div>
                    <span className="mono" style={{ fontSize: "12px", fontWeight: 700 }}>
                      {selfColonyHp}/{selfColonyMaxHp} HP
                    </span>
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
                <span
                  className="badge badge-amber"
                  onMouseEnter={() => selfDirector && setInspectedCard(selfDirector)}
                >
                  DIR: {selfDirector?.name}{" "}
                  {obs.self.directorInCommand
                    ? obs.self.directorExhausted
                      ? "(EXH)"
                      : "(RDY)"
                    : "(ON BOARD)"}
                </span>
                <span className="badge badge-cyan">
                  RES {obs.self.readyResources}/{obs.self.totalResources}
                </span>
                <span className="badge">DECK {obs.self.deckCount}</span>
                <span className="badge">DISC {obs.self.discard.length}</span>

                {deployAction && (
                  <button
                    type="button"
                    className="btn btn-amber btn-sm"
                    onClick={() => sendAction(deployAction)}
                  >
                    Deploy Director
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
                {claimInitAction && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => sendAction(claimInitAction)}
                  >
                    Claim Initiative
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
                    Skip Ambush
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Player Hand & Contextual Action Controls */}
          {obs && (
            <section className="panel">
              <div className="panel-header" style={{ marginBottom: "8px", paddingBottom: "8px" }}>
                <h2 className="panel-title">
                  Your Hand ({obs.self.hand.length})
                  {obs.phase === "SETUP_RESOURCES" && " — Select 2 Cards to Resource"}
                  {obs.phase === "REGROUP_RESOURCE" && " — Click 1 Card to Resource or Skip"}
                  {(obs.phase === "PENDING_DISCARD" || obs.phase === "REGROUP_DISCARD") &&
                    ` — Discard ${obs.pendingDiscardCount} Card(s)`}
                </h2>
                {obs.phase === "SETUP_RESOURCES" && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={setupResourceSelection.length !== 2}
                    onClick={handleConfirmSetupResources}
                  >
                    Confirm 2 Resources ({setupResourceSelection.length}/2)
                  </button>
                )}
              </div>

              <div className="hand-strip">
                {obs.self.hand.map((numId, idx) => {
                  const card = getCardFullByNumId(numId);
                  const effCost = effectiveCosts[numId] ?? (card.cardType === "UNIT" || card.cardType === "EVENT" ? card.cost : 0);
                  const isPlayable = playableHandIndices.has(idx) || obs.phase === "SETUP_RESOURCES";
                  const isSelected =
                    selectedHandIdx === idx || setupResourceSelection.includes(idx);

                  return (
                    <div
                      key={`${numId}-${idx}`}
                      className={`hand-card-slot ${isPlayable ? "playable" : ""} ${
                        isSelected ? "selected" : ""
                      }`}
                      onClick={() => handleHandCardClick(idx)}
                      onMouseEnter={() => setInspectedCard(card)}
                    >
                      <CardView card={card} />
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span className="badge badge-cyan">COST {effCost}</span>
                        <span className="mono" style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                          #{idx}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Multi-target picker when selected hand card has >1 legal target combination */}
              {selectedHandActions.length > 1 && (
                <div className="legal-actions-strip">
                  <span className="mono" style={{ fontSize: "11px", color: "var(--accent-amber)", width: "100%" }}>
                    Choose target / option:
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
                </div>
              )}

              {/* Direct Legal Action Buttons (for keyboard users & Gate 5 smoke test) */}
              {!replayInfo && legalActions.length > 0 && (
                <div className="legal-actions-strip">
                  <span className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", width: "100%" }}>
                    LEGAL ACTIONS ({legalActions.length}):
                  </span>
                  {quickLegalActions.map((act, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="btn btn-sm"
                      data-testid="legal-action-btn"
                      disabled={botThinking}
                      onClick={() => sendAction(act)}
                    >
                      {describeAction(act, obs)}
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right Sidebar: Telemetry Inspector & Action Log */}
        <aside style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Card Inspector</h2>
            </div>
            {inspectedCard ? (
              <div>
                <CardView card={inspectedCard} width={252} />
                <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "8px", marginBottom: 0 }}>
                  {inspectedCard.rulesText || inspectedCard.commandText || inspectedCard.flavorText}
                </p>
              </div>
            ) : (
              <p className="mono" style={{ fontSize: "11px", color: "var(--text-muted)", margin: 0 }}>
                Hover any unit, colony, director, or hand card to inspect full telemetry.
              </p>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Telemetry Log ({actionLog.length})</h2>
            </div>
            <div className="action-log">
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
          </section>
        </aside>
      </div>
    </div>
  );
}
