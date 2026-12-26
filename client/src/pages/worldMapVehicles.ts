// The map shows two vehicle lists: the cars loaded in the running game (from
// the bridge) and the ones parked in the save (vehicles.db). Their ids are
// not the same number: the game hands out a short runtime id when a car
// loads, the save has its own row id. Merging the lists by id let a loaded
// car hide an unrelated parked one, so each list keeps its own ids. A loaded
// car also knows its row in the save (sqlId, sent by newer mods): only that
// number says that both lists mean the same car.
interface VehicleRef {
  id: number
  // The car's row in vehicles.db: absent with an older mod, -1 before the
  // game has saved it for the first time.
  sqlId?: number
  x: number
  y: number
  persisted?: boolean
}

export function vehicleKey(vehicle: VehicleRef): string {
  return `${vehicle.persisted ? 'saved' : 'live'}:${vehicle.id}`
}

// Live vehicles come first: hit tests take the first match, and only a live
// one can be repaired, refuelled or removed.
// The saved copy of a loaded car is left out: the car may have been driven
// away from there since the last save.
export function combineVehicles<T extends VehicleRef>(live: T[], saved: T[]): T[] {
  const byKey = new Map<string, T>()
  const add = (vehicle: T) => {
    if (!Number.isFinite(vehicle.id) || !Number.isFinite(vehicle.x) || !Number.isFinite(vehicle.y)) return
    byKey.set(vehicleKey(vehicle), vehicle)
  }
  const loadedRows = new Set<number>()
  for (const vehicle of live) {
    add(vehicle)
    const shown = byKey.get(vehicleKey(vehicle)) === vehicle
    if (shown && Number.isInteger(vehicle.sqlId) && vehicle.sqlId! > 0) loadedRows.add(vehicle.sqlId!)
  }
  for (const vehicle of saved) {
    if (!loadedRows.has(vehicle.id)) add({ ...vehicle, persisted: true })
  }
  return [...byKey.values()]
}
