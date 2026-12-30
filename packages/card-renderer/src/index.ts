export const CARD_RENDERER_VERSION = "0.1.0";

export { createSeededPrng, sha256Bytes, sha256Hex, utf8ToBytes } from "./hash.js";
export {
  chamferRectPoints,
  DOCTRINE_FRAME_TOKENS,
  renderPolityWatermark,
  resolveFrameVariant,
  STANCE_FRAME_TOKENS,
  type DoctrineCode,
  type DoctrineFrameTokens,
  type FrameVariant,
  type ResolvedFrameInfo,
} from "./frame-variant.js";
export {
  ASPECT_COLORS,
  getPolityPalette,
  POLITY_PALETTES,
  type AspectColor,
  type PolityMotif,
  type PolityPalette,
} from "./palettes.js";
export {
  formatKeywordLabel,
  renderArenaIconInner,
  renderArenaIconSvg,
  renderAspectIconInner,
  renderAspectIconSvg,
  renderKeywordBadgeInner,
  renderKeywordBadgeSvg,
} from "./icons.js";
export {
  renderCardArtInner,
  renderCardArtSvg,
  type RenderCardArtOptions,
} from "./art.js";
export {
  BOARD_TILE_HEIGHT,
  BOARD_TILE_WIDTH,
  CARD_BLEED_UNITS,
  CARD_BLEED_VIEW_HEIGHT,
  CARD_BLEED_VIEW_WIDTH,
  CARD_LANDSCAPE_BLEED_VIEW_HEIGHT,
  CARD_LANDSCAPE_BLEED_VIEW_WIDTH,
  CARD_LANDSCAPE_VIEW_HEIGHT,
  CARD_LANDSCAPE_VIEW_WIDTH,
  CARD_VIEW_HEIGHT,
  CARD_VIEW_WIDTH,
  escapeXml,
  getCardDimensions,
  getCardOrientation,
  renderBoardTileSvg,
  renderCardHtml,
  renderCardSvg,
  stripStaticKeywordsFromRulesText,
  wrapText,
  type CardOrientation,
  type DirectorFace,
  type LiveUnitStats,
  type RenderCardHtmlOptions,
  type RenderCardSvgOptions,
} from "./card.js";
