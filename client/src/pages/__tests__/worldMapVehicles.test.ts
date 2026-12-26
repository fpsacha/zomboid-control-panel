import { describe, expect, it } from 'vitest'
import { combineVehicles, vehicleKey } from '../worldMapVehicles'

// A loaded car's id is a short runtime number, a parked car's id is its row in
// vehicles.db. Merged by that number, a loaded car hid an unrelated parked one.
describe('combineVehicles', () => {
  const live = { id: 7, x: 100, y: 100 }
  const parked = { id: 7, x: 9000, y: 4000 }

  it('keeps a loaded and a parked vehicle that share a number, the loaded one first', () => {
    expect(combineVehicles([live], [parked])).toEqual([live, { ...parked, persisted: true }])
  })

  it('gives them different keys, so only one lights up on hover', () => {
    const [a, b] = combineVehicles([live], [parked])
    expect(vehicleKey(a)).not.toBe(vehicleKey(b))
  })

  it('leaves out the saved copy of a loaded car, even if it was driven elsewhere', () => {
    const driven = { ...live, sqlId: 12 }
    const other = { id: 13, x: 100, y: 100 }
    expect(combineVehicles([driven], [{ id: 12, x: 5000, y: 5000 }, parked, other])).toEqual([
      driven,
      { ...parked, persisted: true },
      { ...other, persisted: true },
    ])
  })

  it('never hides a saved car without a real row number, or for a loaded car it cannot show', () => {
    for (const sqlId of [undefined, -1, 0, NaN, 7.5]) {
      expect(combineVehicles([{ ...live, sqlId }], [parked]), String(sqlId)).toHaveLength(2)
    }
    expect(combineVehicles([{ ...live, x: NaN, sqlId: 7 }], [parked])).toEqual([{ ...parked, persisted: true }])
  })

  it('skips rows without a usable position', () => {
    expect(combineVehicles([{ id: 1, x: NaN, y: 2 }], [{ id: 2, x: 1, y: Infinity }])).toEqual([])
  })
})
