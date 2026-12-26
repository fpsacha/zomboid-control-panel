import { describe, expect, it } from 'vitest'
import type { MapSource, MapSourceView } from '@/lib/api'
import { b42ConfigFor, dziToGameTile, gameTileToDzi, type MapConfig } from '../WorldMap'
import { configForSource, customTileUrl, gridStep } from '../worldMapSource'

// Where a square lands in the picture, against the game's own map. The
// numbers are pzmap.org's 42.20.0 render: isometric, and seen from above.
const iso: MapSourceView = {
  type: 'iso', tileSize: 2048, width: 2318656, height: 1019040, maxLevel: 22, squarePx: 128,
  originX: 1040384, originY: -139296, minFloor: -1, maxFloor: 7, tiles: 'https://m.example/base/layer{f}_files/{z}/{x}_{y}.jpg',
}
const top: MapSourceView = {
  type: 'top', tileSize: 256, width: 19968, height: 16128, maxLevel: 15, squarePx: 1,
  originX: 0, originY: 0, minFloor: 0, maxFloor: 0, tiles: '/api/map/custom/top/{f}/{z}/{x}_{y}.png?v=1',
}
const source = (views: Partial<MapSource>): MapSource => ({ serverId: 1, kind: 'url', vanillaWorld: false, ...views })
const cfg = (views: Partial<MapSource>) => configForSource(source(views)) as MapConfig
// Pixel of the full-size picture under a square.
const pixel = (x: number, y: number, c: MapConfig) => {
  const at = gameTileToDzi(x, y, c)
  return { x: at.x / c.unitsPerPixel, y: at.y / c.unitsPerPixel }
}
const MULDRAUGH = [10630, 9800] as const

describe('configForSource', () => {
  it('places a square of an isometric map where the vanilla map has it', () => {
    const vanilla = b42ConfigFor({ width: 2318656, height: 1019040, tileSize: 2048, maxLevel: 22, x0: 1040384, y0: -139296, sqr: 128, scale: 1 } as never)
    const expected = gameTileToDzi(...MULDRAUGH, vanilla)
    expect(expected).toEqual({ x: 1040384 + (10630 - 9800) * 64, y: -139296 + (10630 + 9800) * 32 })
    expect(pixel(...MULDRAUGH, cfg({ iso }))).toEqual(expected)
    // A half-size render of the same world.
    const half = { ...iso, width: iso.width / 2, height: iso.height / 2, maxLevel: 21, squarePx: 64, originX: iso.originX / 2, originY: iso.originY / 2 }
    const at = pixel(...MULDRAUGH, cfg({ iso: half }))
    expect([at.x * 2, at.y * 2]).toEqual([expected.x, expected.y])
  })

  it('places a square of a top-down map at its own pixel, and with an origin next to it', () => {
    expect(pixel(...MULDRAUGH, cfg({ top }))).toEqual({ x: 10630, y: 9800 })
    expect(pixel(...MULDRAUGH, cfg({ top: { ...top, squarePx: 4, originX: 100, originY: -200 } }))).toEqual({ x: 42620, y: 39000 })
  })

  it('finds the square under the pointer again on every kind of map', () => {
    for (const c of [cfg({ iso }), cfg({ top }), cfg({ kind: 'grid' })]) {
      for (const [x, y] of [MULDRAUGH, [0, 0], [120831, 77823]] as const) {
        const at = gameTileToDzi(x, y, c)
        const back = dziToGameTile(at.x, at.y, c)
        expect(back.x).toBeCloseTo(x, 6)
        expect(back.y).toBeCloseTo(y, 6)
      }
    }
  })

  it("leaves the game's own map alone and has squares only without a picture", () => {
    expect(configForSource(null)).toBe(null)
    expect(configForSource(source({ kind: 'vanilla' }))).toBe(null)
    expect(cfg({ kind: 'grid' })).toMatchObject({ kind: 'grid', projection: 'top' })
  })
})

it('fills in a tile address', () => {
  expect(customTileUrl(iso.tiles, 1, 22, 3, 4)).toBe('https://m.example/base/layer1_files/22/3_4.jpg')
})

it('draws grid lines on whole cells, further apart when zoomed out', () => {
  expect(gridStep(1)).toBe(256)
  expect(gridStep(0.05)).toBe(1024)
})
