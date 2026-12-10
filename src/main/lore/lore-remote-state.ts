import { runLoreCall, runLoreRemoteCall } from './lore-sdk-call'
import type { LoreRemoteState } from '../../shared/lore/lore-remote-state'

/** How the current branch stands against the repository's remote. This asks the server. */
export async function readLoreRemoteState(repositoryPath: string): Promise<LoreRemoteState> {
  const config = await runLoreCall(repositoryPath, (lore, globals) =>
    lore.repositoryConfigGet(globals, { key: 'remote_url' })
  )
  if (!config.find((event) => event.tagName === 'repositoryConfigGet')?.data.value) {
    return { state: 'none' }
  }
  const events = await runLoreRemoteCall(repositoryPath, (lore, globals) =>
    lore.repositoryStatus(globals, { revisionOnly: true })
  )
  const revision = events.find((event) => event.tagName === 'repositoryStatusRevision')?.data
  if (!revision) {
    throw new Error('Lore reported no revision for the repository status')
  }
  // Lore also clears remoteAvailable when a login is refused, so the login check comes first.
  if (revision.remoteUnauthenticated) {
    return { state: 'not-signed-in' }
  }
  if (!revision.remoteAvailable) {
    return { state: 'unreachable' }
  }
  return {
    state: 'tracked',
    localAhead: revision.isLocalAhead,
    remoteAhead: revision.isRemoteAhead
  }
}
