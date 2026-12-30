import { useMemo, useState } from "react";
import type { CardFull } from "@game/cards";
import { getCardFullByNumId } from "../lib/cards";

export interface ResourceManifestChipsProps {
  resourcedCardNumIds: readonly number[];
  ownerLabel: string;
  maxVisible?: number;
  popoverDirection?: "down" | "up";
  onHoverCard: (card: CardFull | null) => void;
}

interface GroupedResource {
  cardNumId: number;
  card: CardFull;
  count: number;
}

export function ResourceManifestChips({
  resourcedCardNumIds,
  ownerLabel,
  maxVisible = 4,
  popoverDirection = "down",
  onHoverCard,
}: ResourceManifestChipsProps) {
  const [overflowOpen, setOverflowOpen] = useState(false);

  const grouped: GroupedResource[] = useMemo(() => {
    const map = new Map<number, GroupedResource>();
    for (const numId of resourcedCardNumIds) {
      const existing = map.get(numId);
      if (existing) {
        existing.count++;
      } else {
        map.set(numId, {
          cardNumId: numId,
          card: getCardFullByNumId(numId),
          count: 1,
        });
      }
    }
    return [...map.values()];
  }, [resourcedCardNumIds]);

  if (grouped.length === 0) {
    return (
      <div className="play-manifest-strip">
        <span className="manifest-empty mono">RES MANIFEST: —</span>
      </div>
    );
  }

  const visible = grouped.slice(0, maxVisible);
  const overflow = grouped.slice(maxVisible);

  return (
    <div
      className="play-manifest-strip"
      onMouseLeave={() => {
        setOverflowOpen(false);
        onHoverCard(null);
      }}
    >
      {visible.map((item) => (
        <span
          key={item.cardNumId}
          className="manifest-chip"
          onMouseEnter={() => onHoverCard(item.card)}
          onMouseLeave={() => onHoverCard(null)}
          title={`${ownerLabel} resource: ${item.count > 1 ? `${item.count}× ` : ""}${item.card.name}`}
        >
          {item.count > 1 && <strong className="manifest-chip-qty">{item.count}×</strong>}
          <span className="manifest-chip-name">{item.card.name}</span>
        </span>
      ))}

      {overflow.length > 0 && (
        <div className="manifest-overflow-anchor">
          <button
            type="button"
            className="manifest-chip manifest-chip-more"
            onClick={() => setOverflowOpen((v) => !v)}
            onMouseEnter={() => setOverflowOpen(true)}
            aria-expanded={overflowOpen}
          >
            +{overflow.length} more
          </button>
          {overflowOpen && (
            <div className={`manifest-overflow-popover dir-${popoverDirection}`}>
              <div className="manifest-popover-title mono">
                {ownerLabel} PUBLIC MANIFEST ({resourcedCardNumIds.length})
              </div>
              <div className="manifest-popover-list">
                {grouped.map((item) => (
                  <div
                    key={item.cardNumId}
                    className="manifest-popover-row mono"
                    onMouseEnter={() => onHoverCard(item.card)}
                    onMouseLeave={() => onHoverCard(null)}
                  >
                    <span className="manifest-chip-qty">{item.count}×</span>
                    <span className="manifest-popover-name">{item.card.name}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
