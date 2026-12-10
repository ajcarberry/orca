/** How a Lore checkout's current branch stands against its remote. Lore reports whether each side is ahead, not by how much. */
export type LoreRemoteState =
  | { state: 'none' }
  | { state: 'unreachable' }
  | { state: 'not-signed-in' }
  | { state: 'tracked'; localAhead: boolean; remoteAhead: boolean }
