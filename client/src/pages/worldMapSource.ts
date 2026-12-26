import type { MapSource, MapSourceView } from '@/lib/api'
import type { MapConfig } from './WorldMap'
import { conservativeRenderedMaxLevel } from './worldMapTileFallback'

// Builds World Map's geometry for a server that doesn't use the game's own
// map: a picture an admin chose, or no picture at all. See
// server/services/mapSource.js for where the numbers come from.
//
// The page's zoom limits, marker sizes and label thresholds are all tuned to
// the vanilla map, where a square is 128 units wide. A custom picture can use
// any size per square (a top-down render has 1 pixel), so its units are
// stretched until a square is about that size too (unitsPerPixel).
const ISO_SQUARE_UNITS = 128
const TOP_SQUARE_UNITS = 64

// The game's cell, in squares.
export const CELL_SQUARES = 256

export function customConfigFor(view: MapSourceView): MapConfig {
  const iso = view.type === 'iso'
  const unitsPerPixel = (iso ? ISO_SQUARE_UNITS : TOP_SQUARE_UNITS) / view.squarePx
  const fullWidth = view.width * unitsPerPixel
  const fullHeight = view.height * unitsPerPixel
  return {
    kind: 'tiles',
    label: 'custom',
    projection: view.type,
    tileUrl: view.tiles,
    tileSize: view.tileSize,
    fullWidth,
    fullHeight,
    unitsPerPixel,
    maxLevel: view.maxLevel,
    renderedMaxLevel: view.maxLevel,
    minFloor: view.minFloor,
    maxFloor: view.maxFloor,
    isoX0: view.originX * unitsPerPixel,
    isoY0: view.originY * unitsPerPixel,
    isoHalfSqr: iso ? ISO_SQUARE_UNITS / 2 : TOP_SQUARE_UNITS,
    isoQuarterSqr: iso ? ISO_SQUARE_UNITS / 4 : TOP_SQUARE_UNITS,
    defaultCenter: { x: fullWidth / 2, y: fullHeight / 2 },
    defaultScale: 1000 / Math.max(fullWidth, fullHeight),
  }
}

/** Only squares, seen from above: for a world nobody has a picture of. */
export function gridConfig(): MapConfig {
  const size = 80 * CELL_SQUARES * TOP_SQUARE_UNITS
  return {
    kind: 'grid',
    label: 'custom',
    projection: 'top',
    tileUrl: '',
    tileSize: 256,
    fullWidth: size,
    fullHeight: size,
    unitsPerPixel: 1,
    maxLevel: 0,
    renderedMaxLevel: conservativeRenderedMaxLevel(0),
    minFloor: 0,
    maxFloor: 0,
    isoX0: 0,
    isoY0: 0,
    isoHalfSqr: TOP_SQUARE_UNITS,
    isoQuarterSqr: TOP_SQUARE_UNITS,
    defaultCenter: { x: size / 2, y: size / 2 },
    defaultScale: 1000 / size,
  }
}

/** World Map's geometry for this choice, or null for the game's own map. */
export function configForSource(source: MapSource | null): MapConfig | null {
  if (!source || source.kind === 'vanilla') return null
  const view = source.iso ?? source.top
  return view ? customConfigFor(view) : gridConfig()
}

export function customTileUrl(template: string, floor: number, level: number, col: number, row: number): string {
  const values: Record<string, number> = { '{f}': floor, '{z}': level, '{x}': col, '{y}': row }
  return template.replace(/\{[fzxy]\}/g, (name) => String(values[name]))
}

/** Tiles kept by the panel need the page's sign-in; the others are images on another website. */
export function isPanelTile(template: string): boolean {
  return template.startsWith('/api/')
}

export function mapSourceHost(source: MapSource | null): string {
  const address = source?.kind === 'url' || source?.kind === 'tiles' ? source.url : undefined
  try {
    return address ? new URL(address).host : (source?.folder ?? '')
  } catch {
    return ''
  }
}

/**
 * Squares between two grid lines so that they stay at least `minGap` pixels
 * apart: whole cells, doubled as the map is zoomed out.
 */
export function gridStep(pixelsPerSquare: number, minGap = 48): number {
  let step = CELL_SQUARES
  while (step * pixelsPerSquare < minGap && step < CELL_SQUARES * 4096) step *= 2
  return step
}
