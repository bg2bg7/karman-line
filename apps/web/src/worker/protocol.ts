import type { RetrogradeAnalysis } from "@game/bots";
import type {
  GameAction,
  MatchSetupConfig,
  PlayerId,
  PlayerObservation,
} from "@game/engine";

export type BotKind = "random" | "greedy" | "ismcts";
export type BotSpeed = "instant" | "paced";

export interface ActionLogEntry {
  ply: number;
  round: number;
  player: PlayerId;
  actionType: GameAction["type"];
  summary: string;
  cardId?: string;
  cardName?: string;
  directorFace?: "COMMAND" | "DEPLOYED";
  effectText?: string;
  targets?: string[];
  results?: string[];
  highlightUids?: number[];
  highlightColony?: PlayerId;
}

export interface ReplayVerificationInfo {
  ok: boolean;
  formatHashMatch: boolean;
  expectedTerminalHash: string;
  computedTerminalHash: string;
  totalPlies: number;
  currentPly: number;
  error?: string;
  analysis?: RetrogradeAnalysis;
}

export interface BallisticLockAlert {
  detected: boolean;
  plies: number;
}

export type WorkerInboundMessage =
  | {
      type: "START_MATCH";
      config: MatchSetupConfig;
      botKind: BotKind;
      botSpeed?: BotSpeed;
    }
  | {
      type: "SET_BOT_SPEED";
      speed: BotSpeed;
    }
  | {
      type: "UNDO_ACTION";
    }
  | {
      type: "LOAD_PUZZLE";
      observation: PlayerObservation;
    }
  | {
      type: "HUMAN_ACTION";
      action: GameAction;
    }
  | {
      type: "EXPORT_REPLAY";
    }
  | {
      type: "LOAD_REPLAY";
      encoded: string;
      viewer: PlayerId;
    }
  | {
      type: "SEEK_REPLAY";
      ply: number;
      viewer: PlayerId;
    };

export type WorkerOutboundMessage =
  | {
      type: "STATE_UPDATE";
      obs: PlayerObservation;
      legalActions: GameAction[];
      effectiveCosts: Record<number, number>;
      actionLog: ActionLogEntry[];
      botThinking: boolean;
      canUndo: boolean;
      ballisticLock?: BallisticLockAlert;
      terminalStateHash?: string;
      replayEncoded?: string;
      replayInfo?: ReplayVerificationInfo;
    }
  | {
      type: "REPLAY_EXPORTED";
      encoded: string;
      terminalStateHash: string;
    }
  | {
      type: "ERROR";
      message: string;
    };
