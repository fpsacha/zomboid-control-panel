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

  it('skips rows without a usable position', () => {
    expect(combineVehicles([{ id: 1, x: NaN, y: 2 }], [{ id: 2, x: 1, y: Infinity }])).toEqual([])
  })
})
