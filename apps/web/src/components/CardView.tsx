import { useMemo } from "react";
import type { CardFull } from "@game/cards";
import { renderCardSvg, resolveFrameVariant } from "@game/card-renderer";

export interface CardViewProps {
  card: CardFull;
  width?: number;
  height?: number;
  interactive?: boolean;
  className?: string;
  onClick?: () => void;
  onMouseEnter?: () => void;
}

export function CardView({
  card,
  width,
  height,
  interactive = false,
  className = "",
  onClick,
  onMouseEnter,
}: CardViewProps) {
  const frame = useMemo(() => resolveFrameVariant(card.aspects), [card.aspects]);
  const svg = useMemo(() => {
    const opts: { width?: number; height?: number } = {};
    if (width !== undefined) opts.width = width;
    if (height !== undefined) opts.height = height;
    return renderCardSvg(card, opts);
  }, [card, width, height]);

  return (
    <div
      className={`card-view ${interactive ? "interactive" : ""} ${className}`.trim()}
      data-doctrine={frame.doctrine}
      data-frame-variant={frame.variant}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      aria-label={`${card.name} (${card.id})`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
