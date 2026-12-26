import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import poi from '../../lib/worldMapPoi.json'

// The World Map's town labels and the Players page's teleport presets are
// typed in by hand. "Fallas Lake" was drawn 700 tiles off and "Ekron" sent
// players 4000 tiles from the town, so both are held against the POI data.
const towns = new Map((poi as Array<{ name: string; x: number; y: number; tags?: string[] }>)
  .filter((entry) => entry.tags?.includes('town'))
  .map((entry) => [entry.name, entry]))

function pointsIn(file: string, pattern: RegExp) {
  const source = readFileSync(join(__dirname, '..', file), 'utf8')
  return [...source.matchAll(pattern)].map(([, name, x, y]) => ({ name, x: Number(x), y: Number(y) })).filter((p) => towns.has(p.name))
}
const distance = (p: { name: string; x: number; y: number }) => Math.hypot(p.x - towns.get(p.name)!.x, p.y - towns.get(p.name)!.y)

describe('hand-typed town positions', () => {
  it.each(pointsIn('WorldMap.tsx', /name: '([^']+)',\s+gx:\s*(\d+), gy:\s*(\d+)/g))('World Map label $name', (point) => {
    expect(distance(point)).toBeLessThan(600)
  })
  it.each(pointsIn('Players.tsx', /name: '([^']+)', x: '(\d+)', y: '(\d+)'/g))('teleport preset $name', (point) => {
    expect(distance(point)).toBeLessThan(1500)
  })
})
