import { dirname } from 'node:path'
import { forkProcess } from '@orca/process-host/fork-process'
import { nodeModeEnv } from '../../shared/runtime/install-sibling-require'
import { getForkedChildEntryPath } from '../worker-threads/forked-child-entry-path'
import { createLoreProcessClient, type LoreProcessClient } from './lore-process-client'

const clients = new Map<string, LoreProcessClient>()

/** The Lore process for a repository, started on first use. Each repository has its own, so a stuck call in one project never holds up another. */
export function getLoreProcessClient(repositoryPath: string): LoreProcessClient {
  let client = clients.get(repositoryPath)
  if (!client) {
    client = createLoreProcessClient(() =>
      forkProcess({
        modulePath: getForkedChildEntryPath('lore-process-entry.js'),
        cwd: dirname(process.execPath),
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        // Lore finds the user's login and stores through HOME, so the whole environment is passed on.
        env: nodeModeEnv(process.env)
      })
    )
    clients.set(repositoryPath, client)
  }
  return client
}

/** Ends the Lore process of a working copy that is going away, so it holds nothing open in it. */
export function dropLoreProcessClient(repositoryPath: string): void {
  clients.get(repositoryPath)?.dispose()
  clients.delete(repositoryPath)
}
