import type { CardFull } from "@game/cards";
import { createSeededPrng, sha256Bytes } from "./hash.js";
import { getPolityPalette, type PolityPalette } from "./palettes.js";

const GRID_W = 64;
const GRID_H = 48;
const PIXEL_SIZE = 4;
const VIEW_W = GRID_W * PIXEL_SIZE; // 256
const VIEW_H = GRID_H * PIXEL_SIZE; // 192

export interface RenderCardArtOptions {
  width?: number;
  height?: number;
}

/**
 * Compact 64x48 indexed pixel buffer (0 = transparent, 1..6 = palette.pixelRamp[i-1]).
 */
class PixelGrid {
  readonly data = new Uint8Array(GRID_W * GRID_H);

  set(x: number, y: number, colorIdx: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= GRID_W || iy < 0 || iy >= GRID_H) return;
    this.data[iy * GRID_W + ix] = colorIdx;
  }

  get(x: number, y: number): number {
    if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) return 0;
    return this.data[y * GRID_W + x] ?? 0;
  }

  fillRect(x: number, y: number, w: number, h: number, colorIdx: number): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(GRID_W, Math.floor(x + w));
    const y1 = Math.min(GRID_H, Math.floor(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.data[py * GRID_W + px] = colorIdx;
      }
    }
  }

  /**
   * Horizontally run-length encodes non-zero pixels into crisp SVG <rect> elements.
   */
  toSvgRects(ramp: readonly [string, string, string, string, string, string]): string {
    const parts: string[] = [];
    for (let y = 0; y < GRID_H; y++) {
      let x = 0;
      while (x < GRID_W) {
        const idx = this.data[y * GRID_W + x] ?? 0;
        if (idx === 0) {
          x++;
          continue;
        }
        let run = 1;
        while (x + run < GRID_W && (this.data[y * GRID_W + x + run] ?? 0) === idx) {
          run++;
        }
        const fill = ramp[Math.min(5, Math.max(0, idx - 1))] ?? ramp[0];
        parts.push(
          `<rect x="${x * PIXEL_SIZE}" y="${y * PIXEL_SIZE}" width="${run * PIXEL_SIZE}" height="${PIXEL_SIZE}" fill="${fill}"/>`,
        );
        x += run;
      }
    }
    return `<g shape-rendering="crispEdges">${parts.join("")}</g>`;
  }
}

function renderPolityVectorMotif(palette: PolityPalette, seed: Uint8Array): string {
  const b0 = seed[0] ?? 0;
  const b1 = seed[1] ?? 0;
  const phase = (b0 % 16) - 8;

  switch (palette.motif) {
    case "chevron": {
      // Drop-Foundries: angled ballistic chevron bands
      const lines: string[] = [];
      for (let i = -1; i <= 3; i++) {
        const ox = i * 56 + phase;
        lines.push(
          `<polyline points="${ox},192 ${ox + 36},96 ${ox},0" fill="none" stroke="${palette.primary}" stroke-width="2" opacity="0.24"/>`,
        );
      }
      lines.push(
        `<polyline points="${210 + (b1 % 20)},18 ${228 + (b1 % 20)},36 ${210 + (b1 % 20)},54" fill="none" stroke="${palette.accent}" stroke-width="2.2" opacity="0.55"/>`,
      );
      return `<g>${lines.join("")}</g>`;
    }
    case "hex": {
      // Steward Grid: hexagonal truss & structural dome arcs
      const parts: string[] = [];
      const r = 18;
      const dx = r * 1.5;
      const dy = r * 1.732;
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 7; col++) {
          if ((row + col + (b0 % 3)) % 2 !== 0) continue;
          const cx = col * dx + 14 + phase * 0.5;
          const cy = row * dy + (col % 2 === 0 ? 18 : 18 + dy / 2);
          const pts: string[] = [];
          for (let k = 0; k < 6; k++) {
            const ang = (Math.PI / 3) * k;
            pts.push(`${(cx + r * Math.cos(ang)).toFixed(1)},${(cy + r * Math.sin(ang)).toFixed(1)}`);
          }
          parts.push(
            `<polygon points="${pts.join(" ")}" fill="none" stroke="${palette.primary}" stroke-width="1" opacity="0.22"/>`,
          );
        }
      }
      return `<g>${parts.join("")}</g>`;
    }
    case "reticle": {
      // The Audit: concentric reticle & hard-light orthogonal lattice
      const cx = 128 + ((b0 % 41) - 20);
      const cy = 92 + ((b1 % 25) - 12);
      return [
        `<g opacity="0.28">`,
        `<circle cx="${cx}" cy="${cy}" r="74" fill="none" stroke="${palette.primary}" stroke-width="1.2" stroke-dasharray="6 4"/>`,
        `<circle cx="${cx}" cy="${cy}" r="48" fill="none" stroke="${palette.accent}" stroke-width="1"/>`,
        `<line x1="0" y1="${cy}" x2="256" y2="${cy}" stroke="${palette.primary}" stroke-width="0.8"/>`,
        `<line x1="${cx}" y1="0" x2="${cx}" y2="192" stroke="${palette.primary}" stroke-width="0.8"/>`,
        `</g>`,
      ].join("");
    }
    case "waveform": {
      // The Blindspot: broken waveform and scanline interference
      const parts: string[] = [];
      for (let y = 12; y < 192; y += 16) {
        const dashA = 14 + ((b0 + y) % 24);
        const dashB = 6 + ((b1 + y) % 14);
        parts.push(
          `<line x1="0" y1="${y}" x2="256" y2="${y}" stroke="${palette.accent}" stroke-width="0.9" stroke-dasharray="${dashA} ${dashB}" opacity="0.18"/>`,
        );
      }
      const wavePts: string[] = [];
      for (let x = 0; x <= 256; x += 16) {
        const wy = 96 + Math.sin((x + b0 * 3) * 0.08) * 28 * ((x % 32 === 0 ? 1 : -0.6));
        wavePts.push(`${x},${wy.toFixed(1)}`);
      }
      parts.push(
        `<polyline points="${wavePts.join(" ")}" fill="none" stroke="${palette.primary}" stroke-width="1.6" stroke-dasharray="10 5" opacity="0.38"/>`,
      );
      return `<g>${parts.join("")}</g>`;
    }
    case "striping": {
      // Colonial Baseline: utilitarian mission-patch striping
      const parts: string[] = [];
      for (let i = -2; i < 10; i++) {
        const x = i * 32 + (b0 % 16);
        parts.push(
          `<line x1="${x}" y1="0" x2="${x - 64}" y2="192" stroke="${palette.primary}" stroke-width="1.2" opacity="0.14"/>`,
        );
      }
      parts.push(
        `<rect x="10" y="10" width="236" height="172" fill="none" stroke="${palette.accent}" stroke-width="0.9" stroke-dasharray="12 6" opacity="0.22"/>`,
      );
      return `<g>${parts.join("")}</g>`;
    }
  }
}

function drawOrbitalScene(
  grid: PixelGrid,
  rand: () => number,
  seed: Uint8Array,
  palette: PolityPalette,
): string {
  // Deep space gradient & pixel starfield
  grid.fillRect(0, 0, GRID_W, GRID_H, 1);

  // Subtle nebula band
  const bandSlope = (rand() - 0.5) * 0.4;
  const bandCenter = 14 + Math.floor(rand() * 14);
  for (let x = 0; x < GRID_W; x++) {
    const cy = bandCenter + Math.floor((x - 32) * bandSlope);
    for (let dy = -3; dy <= 3; dy++) {
      if (rand() < 0.25 - Math.abs(dy) * 0.05) {
        grid.set(x, cy + dy, 2);
      }
    }
  }

  // Stars
  const starCount = 36 + ((seed[2] ?? 0) % 24);
  for (let i = 0; i < starCount; i++) {
    const sx = Math.floor(rand() * GRID_W);
    const sy = Math.floor(rand() * (GRID_H - 12));
    const bright = rand() > 0.78 ? 6 : rand() > 0.45 ? 5 : 3;
    grid.set(sx, sy, bright);
  }

  // Curved planetary horizon at bottom of pixel grid
  const planetRadius = 56 + ((seed[3] ?? 0) % 20);
  const planetCx = 32 + (((seed[4] ?? 0) % 17) - 8);
  const planetCy = GRID_H + planetRadius - (9 + ((seed[5] ?? 0) % 5));
  for (let y = 26; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      const dx = x - planetCx;
      const dy = y - planetCy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= planetRadius) {
        if (dist >= planetRadius - 1.3) {
          grid.set(x, y, 5); // bright atmospheric rim
        } else if (dist >= planetRadius - 3.2) {
          grid.set(x, y, 4);
        } else {
          grid.set(x, y, (x + y) % 5 === 0 ? 3 : 2);
        }
      }
    }
  }

  // Symmetrical procedural orbital craft silhouette centered in upper-middle
  const shipCx = 32;
  const shipCy = 20 + (((seed[6] ?? 0) % 5) - 2);
  const halfW = 10 + ((seed[7] ?? 0) % 8);
  const halfH = 7 + ((seed[8] ?? 0) % 5);

  for (let dy = -halfH; dy <= halfH; dy++) {
    const rowSpan = Math.max(
      1,
      Math.floor(halfW * (1 - Math.abs(dy) / (halfH + 2)) * (0.55 + rand() * 0.55)),
    );
    for (let dx = 0; dx <= rowSpan; dx++) {
      const core = dx <= 2 && Math.abs(dy) <= 2;
      const wingEdge = dx === rowSpan || Math.abs(dy) === halfH;
      const thruster = dy >= halfH - 1 && dx <= 3 && dx % 2 === 1;
      const shade = thruster ? 6 : core ? 5 : wingEdge ? 4 : 3;
      if (dx === 0 || rand() > 0.14) {
        grid.set(shipCx + dx, shipCy + dy, shade);
        grid.set(shipCx - dx, shipCy + dy, shade);
      }
    }
  }
  // Cockpit / sensor glint
  grid.set(shipCx, shipCy - 2, 6);
  grid.set(shipCx, shipCy - 1, 6);

  // Vector orbital ring & horizon glow overlay
  const ringTilt = -18 + ((seed[9] ?? 0) % 36);
  return [
    `<ellipse cx="128" cy="176" rx="148" ry="26" transform="rotate(${ringTilt} 128 176)" fill="none" stroke="${palette.accent}" stroke-width="1.4" opacity="0.55"/>`,
    `<ellipse cx="128" cy="176" rx="120" ry="18" transform="rotate(${ringTilt} 128 176)" fill="none" stroke="${palette.primary}" stroke-width="0.9" stroke-dasharray="8 5" opacity="0.45"/>`,
  ].join("");
}

function drawSurfaceScene(
  grid: PixelGrid,
  rand: () => number,
  seed: Uint8Array,
  palette: PolityPalette,
): string {
  // Stratified alien sky
  for (let y = 0; y < GRID_H; y++) {
    const band = y < 12 ? 1 : y < 22 ? 2 : 3;
    for (let x = 0; x < GRID_W; x++) {
      grid.set(x, y, band);
    }
  }

  // Distant moons / atmospheric sun
  const sunX = 12 + ((seed[2] ?? 0) % 40);
  const sunY = 7 + ((seed[3] ?? 0) % 8);
  const sunR = 3 + ((seed[4] ?? 0) % 3);
  for (let dy = -sunR; dy <= sunR; dy++) {
    for (let dx = -sunR; dx <= sunR; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= sunR) {
        grid.set(sunX + dx, sunY + dy, d < sunR - 1 ? 6 : 5);
      }
    }
  }

  // Jagged planetary ridge & cratered horizon
  const ridgeHeights: number[] = [];
  let h = 26 + ((seed[5] ?? 0) % 6);
  for (let x = 0; x < GRID_W; x++) {
    const step = rand() < 0.35 ? -1 : rand() < 0.7 ? 0 : 1;
    h = Math.max(20, Math.min(34, h + step));
    ridgeHeights.push(h);
    for (let y = h; y < GRID_H; y++) {
      if (y === h) {
        grid.set(x, y, 4);
      } else if (y < 36) {
        grid.set(x, y, 2);
      } else {
        grid.set(x, y, 1);
      }
    }
  }

  // Crater indentations in foreground
  const craterCount = 2 + ((seed[6] ?? 0) % 3);
  for (let c = 0; c < craterCount; c++) {
    const cx = 8 + Math.floor(rand() * (GRID_W - 16));
    const cy = 38 + Math.floor(rand() * 7);
    const rw = 4 + Math.floor(rand() * 5);
    for (let dx = -rw; dx <= rw; dx++) {
      grid.set(cx + dx, cy, 3);
      grid.set(cx + dx, cy + 1, 2);
    }
  }

  // Procedural ground chassis / walker / crawler silhouette
  const cx = 32;
  const baseY = 39;
  const bodyW = 9 + ((seed[7] ?? 0) % 7);
  const bodyH = 8 + ((seed[8] ?? 0) % 6);
  const isWalker = (seed[9] ?? 0) % 2 === 0;

  // Main armored hull
  for (let dy = 0; dy < bodyH; dy++) {
    const inset = dy < 2 ? 2 : dy > bodyH - 2 ? 1 : 0;
    const span = Math.max(2, bodyW - inset);
    for (let dx = -span; dx <= span; dx++) {
      const edge = Math.abs(dx) === span || dy === 0;
      const shade = edge ? 5 : 4;
      grid.set(cx + dx, baseY - bodyH - (isWalker ? 5 : 2) + dy, shade);
    }
  }

  // Turret / weapon mast
  const turretH = 3 + ((seed[10] ?? 0) % 4);
  for (let dy = 0; dy < turretH; dy++) {
    grid.set(cx - 2, baseY - bodyH - (isWalker ? 5 : 2) - dy, 5);
    grid.set(cx + 2, baseY - bodyH - (isWalker ? 5 : 2) - dy, 5);
  }
  // Barrel extending right or left
  const dir = (seed[11] ?? 0) % 2 === 0 ? 1 : -1;
  const barrelY = baseY - bodyH - (isWalker ? 6 : 3);
  for (let bx = 0; bx < 9; bx++) {
    grid.set(cx + dir * (3 + bx), barrelY, bx === 8 ? 6 : 5);
  }

  // Visor / reactor core
  grid.set(cx, baseY - bodyH - (isWalker ? 2 : 0), 6);
  grid.set(cx + dir, baseY - bodyH - (isWalker ? 2 : 0), 6);

  // Legs (walker) or heavy treads (crawler)
  if (isWalker) {
    for (let ly = 0; ly < 6; ly++) {
      grid.set(cx - Math.floor(bodyW * 0.6), baseY - 5 + ly, 3);
      grid.set(cx - Math.floor(bodyW * 0.6) - 1, baseY - 5 + ly, 4);
      grid.set(cx + Math.floor(bodyW * 0.6), baseY - 5 + ly, 3);
      grid.set(cx + Math.floor(bodyW * 0.6) + 1, baseY - 5 + ly, 4);
    }
    grid.fillRect(cx - Math.floor(bodyW * 0.6) - 3, baseY, 5, 2, 5);
    grid.fillRect(cx + Math.floor(bodyW * 0.6) - 1, baseY, 5, 2, 5);
  } else {
    grid.fillRect(cx - bodyW - 1, baseY - 3, bodyW * 2 + 2, 4, 3);
    for (let wx = -bodyW; wx <= bodyW; wx += 3) {
      grid.set(cx + wx, baseY - 1, 5);
    }
  }

  // Crisp vector ridge silhouette accent
  const ridgePts = ridgeHeights
    .filter((_, i) => i % 4 === 0)
    .map((ry, i) => `${i * 4 * PIXEL_SIZE},${ry * PIXEL_SIZE}`)
    .join(" ");

  return [
    `<polyline points="${ridgePts}" fill="none" stroke="${palette.accent}" stroke-width="1.3" opacity="0.55"/>`,
    `<line x1="0" y1="164" x2="256" y2="164" stroke="${palette.primary}" stroke-width="1" opacity="0.35"/>`,
  ].join("");
}

function drawColonyScene(
  grid: PixelGrid,
  rand: () => number,
  seed: Uint8Array,
  palette: PolityPalette,
): string {
  // Monumental planetary/orbital installation skyline
  for (let y = 0; y < GRID_H; y++) {
    const shade = y < 14 ? 1 : y < 28 ? 2 : 1;
    for (let x = 0; x < GRID_W; x++) {
      grid.set(x, y, shade);
    }
  }

  // High-altitude stars
  for (let i = 0; i < 24; i++) {
    grid.set(Math.floor(rand() * GRID_W), Math.floor(rand() * 18), rand() > 0.6 ? 6 : 5);
  }

  // Ground foundation deck
  grid.fillRect(0, 38, GRID_W, 10, 2);
  grid.fillRect(0, 37, GRID_W, 1, 5);

  // Monumental central arcology spire + flanking towers/domes
  const spireW = 8 + ((seed[2] ?? 0) % 4);
  const spireH = 24 + ((seed[3] ?? 0) % 6);
  grid.fillRect(32 - Math.floor(spireW / 2), 37 - spireH, spireW, spireH, 4);
  grid.fillRect(32 - Math.floor(spireW / 2) + 1, 37 - spireH + 1, spireW - 2, spireH - 1, 3);
  // Spire antenna
  grid.fillRect(31, 37 - spireH - 6, 2, 6, 5);
  grid.set(31, 37 - spireH - 7, 6);
  grid.set(32, 37 - spireH - 7, 6);

  // Flanking structures (6 towers/domes)
  for (let i = 0; i < 6; i++) {
    const bx = 4 + i * 10 + ((seed[4 + i] ?? 0) % 3);
    if (bx > 26 && bx < 36) continue;
    const bw = 5 + ((seed[10 + i] ?? 0) % 4);
    const bh = 10 + ((seed[16 + i] ?? 0) % 13);
    grid.fillRect(bx, 37 - bh, bw, bh, i % 2 === 0 ? 4 : 3);
    // Illuminated windows
    for (let wy = 37 - bh + 2; wy < 36; wy += 3) {
      grid.set(bx + 1, wy, 6);
      if (bw > 4) grid.set(bx + bw - 2, wy, 5);
    }
  }

  // Central illuminated beacon bands
  for (let wy = 37 - spireH + 3; wy < 36; wy += 4) {
    grid.fillRect(32 - Math.floor(spireW / 2) + 2, wy, spireW - 4, 1, 6);
  }

  return [
    `<path d="M 12,150 Q 128,16 244,150" fill="none" stroke="${palette.accent}" stroke-width="1.5" opacity="0.5"/>`,
    `<line x1="128" y1="0" x2="128" y2="152" stroke="${palette.primary}" stroke-width="1.2" stroke-dasharray="4 4" opacity="0.45"/>`,
  ].join("");
}

function drawEventScene(
  grid: PixelGrid,
  rand: () => number,
  seed: Uint8Array,
  palette: PolityPalette,
): string {
  // High-contrast tactical schematic backdrop
  grid.fillRect(0, 0, GRID_W, GRID_H, 1);

  // Subtle tactical grid dots
  for (let y = 4; y < GRID_H; y += 6) {
    for (let x = 4; x < GRID_W; x += 6) {
      grid.set(x, y, 2);
    }
  }

  // 4-way symmetrical procedural schematic glyph
  const cx = 32;
  const cy = 24;
  const radius = 12 + ((seed[2] ?? 0) % 5);
  for (let dy = 0; dy <= radius; dy++) {
    for (let dx = 0; dx <= radius; dx++) {
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > radius) continue;
      const ring = Math.abs(dist - radius) < 1.2 || Math.abs(dist - radius * 0.55) < 1.1;
      const diag = Math.abs(dx - dy) <= 1 && dist < radius * 0.85;
      const axis = (dx === 0 || dy === 0) && dist < radius * 0.9;
      if (ring || (diag && rand() > 0.25) || (axis && rand() > 0.3)) {
        const shade = dist < 4 ? 6 : ring ? 5 : 4;
        grid.set(cx + dx, cy + dy, shade);
        grid.set(cx - dx, cy + dy, shade);
        grid.set(cx + dx, cy - dy, shade);
        grid.set(cx - dx, cy - dy, shade);
      }
    }
  }

  // High-contrast vector reticle & radial burst lines
  const rays = 6 + ((seed[3] ?? 0) % 6);
  const rayParts: string[] = [];
  for (let i = 0; i < rays; i++) {
    const angle = (Math.PI * 2 * i) / rays + ((seed[4] ?? 0) % 10) * 0.05;
    const x1 = 128 + Math.cos(angle) * 28;
    const y1 = 96 + Math.sin(angle) * 28;
    const x2 = 128 + Math.cos(angle) * 86;
    const y2 = 96 + Math.sin(angle) * 86;
    rayParts.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${palette.accent}" stroke-width="1.3" opacity="0.6"/>`,
    );
  }

  return [
    `<circle cx="128" cy="96" r="64" fill="none" stroke="${palette.primary}" stroke-width="1.6" stroke-dasharray="10 4" opacity="0.7"/>`,
    `<circle cx="128" cy="96" r="42" fill="none" stroke="${palette.accent}" stroke-width="1.2" opacity="0.65"/>`,
    rayParts.join(""),
    `<path d="M18,18 H38 M18,18 V38 M238,18 H218 M238,18 V38 M18,174 H38 M18,174 V154 M238,174 H218 M238,174 V154" fill="none" stroke="${palette.accent}" stroke-width="1.8" opacity="0.75"/>`,
  ].join("");
}

/**
 * Renders the deterministic procedural art inner SVG group in a 256x192 coordinate space.
 */
export function renderCardArtInner(card: CardFull): string {
  const seed = sha256Bytes(card.id);
  const rand = createSeededPrng(seed);
  const palette = getPolityPalette(card.polity);
  const grid = new PixelGrid();

  let sceneOverlay = "";
  if (card.cardType === "COLONY") {
    sceneOverlay = drawColonyScene(grid, rand, seed, palette);
  } else if (card.cardType === "EVENT") {
    sceneOverlay = drawEventScene(grid, rand, seed, palette);
  } else if (card.arena === "ORBITAL") {
    sceneOverlay = drawOrbitalScene(grid, rand, seed, palette);
  } else {
    sceneOverlay = drawSurfaceScene(grid, rand, seed, palette);
  }

  const motifLayer = renderPolityVectorMotif(palette, seed);
  const directorAccent =
    card.cardType === "DIRECTOR"
      ? `<path d="M8,16 L24,8 H232 L248,16" fill="none" stroke="${palette.accent}" stroke-width="2.2" opacity="0.85"/><path d="M106,8 L128,22 L150,8" fill="none" stroke="${palette.accent}" stroke-width="2" opacity="0.85"/>`
      : "";

  return [
    `<g>`,
    `<rect x="0" y="0" width="${VIEW_W}" height="${VIEW_H}" fill="${palette.bg}"/>`,
    grid.toSvgRects(palette.pixelRamp),
    motifLayer,
    sceneOverlay,
    directorAccent,
    `</g>`,
  ].join("");
}

/**
 * Renders a standalone deterministic procedural SVG artwork (256x192 / 64x48 pixel-grid) for a card.
 */
export function renderCardArtSvg(card: CardFull, options?: RenderCardArtOptions): string {
  const width = options?.width ?? VIEW_W;
  const height = options?.height ?? VIEW_H;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${VIEW_W} ${VIEW_H}" role="img" aria-label="Artwork for ${card.id}">`,
    renderCardArtInner(card),
    `</svg>`,
  ].join("");
}
