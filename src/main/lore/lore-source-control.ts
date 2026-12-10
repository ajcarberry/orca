import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import { isLoreRepo } from '../../shared/repository/repo-kind'
import type { Repo } from '../../shared/repository/repo-types'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { isLoreWorkspace } from '../../shared/lore/lore-workspace'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import {
  readAllWorktreeMetaForRepo,
  type HostQualifiedWorktreeMetaStore
} from '../persistence/host-qualified-worktree-meta'
import type { LoreProcessClient } from './lore-process-client'
import { isLoreRequest, loreHandlerFor } from './lore-source-control-answers'

type RepoCatalog = Pick<
  HostQualifiedWorktreeMetaStore,
  'getAllWorktreeMeta' | 'getAllWorktreeMetaForHost'
> & {
  getRepos(): Repo[]
}

type LoreSettings = { getSettings(): Pick<GlobalSettings, 'experimentalLoreVcs'> }

type LoreSourceControl = {
  store: RepoCatalog & LoreSettings
  lore: (repositoryPath: string) => LoreProcessClient
}

const LORE_TURNED_OFF = 'Lore support is turned off in Settings'
const NOT_SUPPORTED_FOR_LORE = 'Not supported for Lore projects'

async function canonicalPath(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

/**
 * The Lore working copy a Source Control request is for: the root of a local Lore project or one of
 * its workspaces. Null when it is for something else: another host (a request that names a
 * connection), or any other folder, a project of its own inside the Lore project included.
 */
async function findLoreProject(store: RepoCatalog, request: unknown): Promise<string | null> {
  if (!isLoreRequest(request) || typeof request.worktreePath !== 'string' || request.connectionId) {
    return null
  }
  const loreRepos = store
    .getRepos()
    .filter((repo) => isLoreRepo(repo) && getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID)
  if (loreRepos.length === 0) {
    return null
  }
  const requestedPath = await canonicalPath(request.worktreePath)
  for (const repo of loreRepos) {
    const repositoryPath = await canonicalPath(repo.path)
    if (requestedPath === repositoryPath) {
      return repositoryPath
    }
    for (const meta of Object.values(readAllWorktreeMetaForRepo(store, repo))) {
      // The path Lore made the copy at, which also names its Lore process.
      if (
        isLoreWorkspace(repo, meta) &&
        (await canonicalPath(meta.taskFolderRoot)) === requestedPath
      ) {
        return meta.taskFolderRoot
      }
    }
  }
  return null
}

/** The local Lore working copy at `worktreePath`, a project root or a workspace, or null. */
export function findLocalLoreProject(
  store: RepoCatalog,
  worktreePath: string
): Promise<string | null> {
  return findLoreProject(store, { worktreePath })
}

/** Git commands are never run for a Lore project; the runtime's git requests call this before they route. */
export async function refuseLoreProject(
  store: RepoCatalog & LoreSettings,
  worktreePath: string
): Promise<void> {
  if (await findLoreProject(store, { worktreePath })) {
    throw new Error(
      store.getSettings().experimentalLoreVcs === true ? NOT_SUPPORTED_FOR_LORE : LORE_TURNED_OFF
    )
  }
}

/**
 * Sends the `git:*` requests made for a Lore project to Lore. A request for a Lore project never
 * reaches the git listener: one Lore cannot answer is refused, as is every one while Lore is off.
 */
export function withLoreSourceControl(
  ipc: IpcHandleRegistrar,
  { store, lore }: LoreSourceControl
): IpcHandleRegistrar {
  return {
    handle(channel, listener) {
      if (!channel.startsWith('git:')) {
        ipc.handle(channel, listener)
        return
      }
      ipc.handle(channel, async (event, ...args) => {
        const [request] = args
        const repositoryPath = await findLoreProject(store, request)
        if (!repositoryPath || !isLoreRequest(request)) {
          return listener(event, ...args)
        }
        if (store.getSettings().experimentalLoreVcs !== true) {
          throw new Error(LORE_TURNED_OFF)
        }
        const handler = loreHandlerFor(channel.slice('git:'.length))
        if (!handler) {
          throw new Error(NOT_SUPPORTED_FOR_LORE)
        }
        // The desktop's own window reads its diffs in full.
        return handler(lore(repositoryPath), repositoryPath, request, {})
      })
    }
  }
}
