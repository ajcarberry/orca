import { getLoreProcessClient } from '../../lore/lore-process'
import { withLoreSourceControl } from '../../lore/lore-source-control'
import type { Store } from '../../persistence/loading-store/store'
import { registerLazyIpcHandleGroup, type IpcHandleRegistrar } from '../lazy-ipc-handle-group'

/** A lazy group of `git:*` channels. A request for a Lore project is answered by Lore, never by the group's handlers. */
export function registerLazyGitIpcHandleGroup(
  store: Store,
  channels: readonly string[],
  load: (ipc: IpcHandleRegistrar) => Promise<void>
): void {
  registerLazyIpcHandleGroup(channels, (ipc) =>
    load(withLoreSourceControl(ipc, { store, lore: getLoreProcessClient }))
  )
}
