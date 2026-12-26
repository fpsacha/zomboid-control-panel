// The map shows two vehicle lists: the cars loaded in the running game (from
// the bridge) and the ones parked in the save (vehicles.db). Their ids are
// not the same number: the game hands out a short runtime id when a car
// loads, the save has its own row id. Merging the lists by id let a loaded
// car hide an unrelated parked one, so each list keeps its own ids.
interface VehicleRef {
  id: number
  x: number
  y: number
  persisted?: boolean
}

export function vehicleKey(vehicle: VehicleRef): string {
  return `${vehicle.persisted ? 'saved' : 'live'}:${vehicle.id}`
}

// Live vehicles come first: hit tests take the first match, and only a live
// one can be repaired, refuelled or removed.
export function combineVehicles<T extends VehicleRef>(live: T[], saved: T[]): T[] {
  const byKey = new Map<string, T>()
  const add = (vehicle: T) => {
    if (!Number.isFinite(vehicle.id) || !Number.isFinite(vehicle.x) || !Number.isFinite(vehicle.y)) return
    byKey.set(vehicleKey(vehicle), vehicle)
  }
  for (const vehicle of live) add(vehicle)
  for (const vehicle of saved) add({ ...vehicle, persisted: true })
  return [...byKey.values()]
}
