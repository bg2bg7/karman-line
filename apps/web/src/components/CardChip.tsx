import { useState } from "react";
import { ASPECT_HEX, getCardFull, getCardPrintedCost } from "../lib/cards";
import { CardView } from "./CardView";

export interface CardChipProps {
  id: string;
}

export function CardChip({ id }: CardChipProps) {
  const [open, setOpen] = useState(false);
  const card = getCardFull(id);

  if (!card) {
    return <span className="badge badge-crimson">[{id}]</span>;
  }

  const primaryAspect = card.aspects[0];
  const dotColor = primaryAspect ? ASPECT_HEX[primaryAspect] : "#94a3b8";
  const cost = getCardPrintedCost(card);

  return (
    <span
      className="card-chip-wrap"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="card-chip"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="card-chip-dot" style={{ backgroundColor: dotColor }} />
        <span>{card.name}</span>
        <span style={{ color: "var(--text-muted)", fontSize: "10px" }}>
          {card.id}
          {card.cardType !== "COLONY" ? ` · ${cost}` : ""}
        </span>
      </button>
      {open && (
        <span className="card-chip-popover" role="tooltip">
          <CardView card={card} width={226} />
        </span>
      )}
    </span>
  );
}
