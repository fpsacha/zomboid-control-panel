export function buildTeleportPlayerCommand(player1: string, player2: string): string {
  return `teleportplayer "${player1}" "${player2}"`
}

// The player is required: without one the game teleports whoever sent the
// command, and RCON has no character to move.
export function buildTeleportToCommand(x: number, y: number, z: number, targetPlayer: string): string {
  return `teleportto "${targetPlayer}" ${x},${y},${z}`
}