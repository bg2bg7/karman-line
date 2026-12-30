import { useMemo } from "react";
import type { CardFull, Primitive } from "@game/cards";
import { getPolityPalette, renderCardArtSvg, resolveFrameVariant } from "@game/card-renderer";
import type { UnitCombatPreview } from "../lib/combatPreview";

const KEYWORD_DISPLAY: Record<Primitive, { label: string; tone: string }> = {
  SENTINEL: { label: "INT", tone: "cyan" },
  SHIELDED: { label: "SHD", tone: "cyan" },
  OVERWHELM: { label: "BRCH", tone: "amber" },
  AMBUSH: { label: "DROP", tone: "amber" },
  SABOTEUR: { label: "BYP", tone: "crimson" },
  ELUSIVE: { label: "ELUS", tone: "violet" },
  ARMOR_1: { label: "ARM1", tone: "slate" },
  ARMOR_2: { label: "ARM2", tone: "slate" },
  RAID_1: { label: "SLV1", tone: "crimson" },
  RAID_2: { label: "SLV2", tone: "crimson" },
  RESTORE_1: { label: "TRG1", tone: "emerald" },
  RESTORE_2: { label: "TRG2", tone: "emerald" },
};

export interface BattlefieldTileProps {
  card: CardFull;
  uid: number;
  atk: number;
  maxHp: number;
  damage: number;
  hasShield: boolean;
  armor: number;
  exhausted: boolean;
  keywords: readonly Primitive[];
  canAttack: boolean;
  isSelectedAttacker: boolean;
  isValidAttackTarget: boolean;
  isValidEffectTarget: boolean;
  isValidCostTarget: boolean;
  pickedTargetIdx: number;
  isPickedCost: boolean;
  isBotPulse: boolean;
  combatPreview: UnitCombatPreview | null;
  onClick: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export function BattlefieldTile({
  card,
  atk,
  maxHp,
  damage,
  hasShield,
  armor,
  exhausted,
  keywords,
  canAttack,
  isSelectedAttacker,
  isValidAttackTarget,
  isValidEffectTarget,
  isValidCostTarget,
  pickedTargetIdx,
  isPickedCost,
  isBotPulse,
  combatPreview,
  onClick,
  onMouseEnter,
  onMouseLeave,
}: BattlefieldTileProps) {
  const frame = useMemo(() => resolveFrameVariant(card.aspects), [card.aspects]);
  const palette = useMemo(() => getPolityPalette(card.polity), [card.polity]);
  const fallbackArtSvg = useMemo(
    () => (card.artAsset ? null : renderCardArtSvg(card, { width: 164, height: 123 })),
    [card],
  );

  const remHp = Math.max(0, maxHp - damage);
  const costVal =
    card.cardType === "DIRECTOR" ? card.deployCost : card.cardType === "COLONY" ? 0 : card.cost;
  const isDamaged = damage > 0;
  const isCritical = isDamaged && remHp <= 1;

  const visibleKeywords = keywords
    .filter((k) => k !== "SHIELDED" && k !== "ARMOR_1" && k !== "ARMOR_2")
    .slice(0, 3);

  const classes = [
    "unit-tile",
    "unit-board-tile",
    exhausted ? "exhausted" : "",
    canAttack ? "can-attack" : "",
    isSelectedAttacker ? "selected" : "",
    isValidAttackTarget ? "valid-target" : "",
    isValidEffectTarget ? "valid-effect-target" : "",
    isValidCostTarget ? "valid-cost-target" : "",
    pickedTargetIdx !== -1 || isPickedCost ? "picked-target" : "",
    isBotPulse ? "bot-pulse" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={classes}
      data-testid={`board-tile-${card.id}`}
      data-doctrine={frame.doctrine}
      data-frame-variant={frame.variant}
      data-exhausted={exhausted ? "true" : "false"}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      title={`${card.name} — ${atk}/${remHp}${hasShield ? " [SHIELD]" : ""}${armor > 0 ? ` [ARMOR ${armor}]` : ""}`}
      style={
        {
          "--tile-primary": palette.primary,
          "--tile-accent": palette.accent,
          "--tile-bg": palette.bg,
        } as React.CSSProperties
      }
    >
      <div className="bt-frame">
        {/* Top Art Viewport */}
        <div className="bt-art-wrap">
          {card.artAsset ? (
            <img
              src={`./${card.artAsset.replace(/^\.?\//, "")}`}
              alt={card.name}
              className="bt-art-img"
              draggable={false}
            />
          ) : (
            <div
              className="bt-art-svg"
              dangerouslySetInnerHTML={{ __html: fallbackArtSvg ?? "" }}
            />
          )}

          {/* Top-left Cost badge */}
          <span className="bt-cost mono" title={`Cost ${costVal}`}>
            {costVal}
          </span>

          {/* Top-right Shield / Armor badges */}
          {(hasShield || armor > 0) && (
            <div className="bt-def-cluster">
              {armor > 0 && (
                <span className="bt-armor mono" title={`Armor ${armor}`}>
                  A{armor}
                </span>
              )}
              {hasShield && (
                <span className="bt-shield mono" title="Shielded">
                  SHD
                </span>
              )}
            </div>
          )}

          {/* Exhausted Scrim */}
          {exhausted && (
            <div className="bt-exhausted-overlay">
              <span className="mono">EXHAUSTED</span>
            </div>
          )}

          {/* Name Strip */}
          <div className="bt-name-strip">
            <span className="bt-name">{card.name}</span>
          </div>
        </div>

        {/* Keyword Strip */}
        <div className="bt-kw-strip">
          {visibleKeywords.length > 0 ? (
            visibleKeywords.map((kw) => {
              const info = KEYWORD_DISPLAY[kw];
              return (
                <span key={kw} className={`bt-kw-pill tone-${info.tone} mono`}>
                  {info.label}
                </span>
              );
            })
          ) : (
            <span className="bt-kw-type mono">
              {card.cardType === "DIRECTOR"
                ? "DIRECTOR"
                : card.cardType === "TOKEN"
                  ? "TOKEN"
                  : "UNIT"}
            </span>
          )}
        </div>

        {/* Bottom Stats Bar: ATK | -X damage pip | HP */}
        <div className="bt-stats-bar mono">
          <span className="bt-stat bt-atk">{atk}</span>
          {isDamaged ? (
            <span className="bt-dmg-pip" title={`${damage} damage taken`}>
              -{damage}
            </span>
          ) : (
            <span className="bt-stat-spacer" />
          )}
          <span
            className={`bt-stat bt-hp ${isCritical ? "is-critical" : isDamaged ? "is-damaged" : ""}`}
          >
            {remHp}
          </span>
        </div>
      </div>

      {/* Target Order / Cost Badge */}
      {pickedTargetIdx !== -1 && (
        <span className="target-order-badge" data-testid="target-order-badge">
          #{pickedTargetIdx + 1}
        </span>
      )}
      {isPickedCost && <span className="target-order-badge target-cost-badge">COST</span>}

      {/* Floating Live Combat Math Pill */}
      {combatPreview && (
        <div
          className={`combat-math-pill mono ${
            combatPreview.defenderLethal || combatPreview.colonyLethal ? "is-lethal" : ""
          }`}
          data-testid="combat-math-pill"
        >
          <div className="combat-math-row">
            <span className={combatPreview.defenderLethal ? "cm-lethal" : "cm-opp"}>
              OPP {combatPreview.defenderBeforeHp}→{combatPreview.defenderAfterHp}
              {combatPreview.defenderLethal ? " LETHAL" : ""}
            </span>
            <span className="cm-sep">·</span>
            <span className={combatPreview.attackerLethal ? "cm-warn" : "cm-you"}>
              YOU {combatPreview.attackerBeforeHp}→{combatPreview.attackerAfterHp}
              {combatPreview.attackerLethal ? " KO" : ""}
            </span>
          </div>
          {(combatPreview.defenderShieldStrippedByBypass ||
            combatPreview.defenderShieldBroken ||
            combatPreview.attackerShieldBroken ||
            combatPreview.breachDamage > 0) && (
            <div className="combat-math-tags">
              {combatPreview.defenderShieldStrippedByBypass && (
                <span className="cm-tag cm-tag-bypass">BYPASS SHD</span>
              )}
              {combatPreview.defenderShieldBroken && (
                <span className="cm-tag cm-tag-shd">OPP SHD BREAK</span>
              )}
              {combatPreview.attackerShieldBroken && (
                <span className="cm-tag cm-tag-shd">YOUR SHD BREAK</span>
              )}
              {combatPreview.breachDamage > 0 && (
                <span className="cm-tag cm-tag-breach">
                  BREACH +{combatPreview.breachDamage}
                  {combatPreview.colonyLethal ? " LETHAL!" : ""}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
