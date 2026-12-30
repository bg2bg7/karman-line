import { useMemo } from "react";
import type { CardFull } from "@game/cards";
import {
  getCardDimensions,
  renderCardSvg,
  resolveFrameVariant,
  type DirectorFace,
  type RenderCardSvgOptions,
} from "@game/card-renderer";

export interface CardViewProps {
  card: CardFull;
  width?: number;
  height?: number;
  face?: DirectorFace;
  interactive?: boolean;
  className?: string;
  onClick?: () => void;
  onMouseEnter?: () => void;
}

export function CardView({
  card,
  width,
  height,
  face,
  interactive = false,
  className = "",
  onClick,
  onMouseEnter,
}: CardViewProps) {
  const frame = useMemo(() => resolveFrameVariant(card.aspects), [card.aspects]);
  const dims = useMemo(
    () => getCardDimensions(card, face !== undefined ? { face } : undefined),
    [card, face],
  );
  const svg = useMemo(() => {
    const opts: RenderCardSvgOptions = {};
    if (face !== undefined) opts.face = face;
    if (width !== undefined && height !== undefined) {
      opts.width = width;
      opts.height = height;
    } else if (width !== undefined) {
      opts.width = width;
      opts.height = Math.round((width * dims.height) / dims.width);
    } else if (height !== undefined) {
      opts.height = height;
      opts.width = Math.round((height * dims.width) / dims.height);
    }
    return renderCardSvg(card, opts);
  }, [card, width, height, face, dims.width, dims.height]);

  const orientation = dims.orientation.toLowerCase();
  const effectiveFace =
    card.cardType === "DIRECTOR" ? (face === "DEPLOYED" ? "DEPLOYED" : "COMMAND") : undefined;

  return (
    <div
      className={`card-view ${orientation === "landscape" ? "card-view--landscape" : ""} ${interactive ? "interactive" : ""} ${className}`.trim()}
      data-doctrine={frame.doctrine}
      data-frame-variant={frame.variant}
      data-orientation={orientation}
      data-face={effectiveFace}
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
