import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import { clampHistoryLimit } from '../../shared/git/history/git-history-execution'
import { parseGitStageWorktreeScope } from '../../shared/git/paths/git-stage-worktree-scope'
import { isLoreRepo } from '../../shared/repository/repo-kind'
import type { LoreRemoteState } from '../../shared/lore/lore-remote-state'
import type { Repo } from '../../shared/repository/repo-types'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { isLoreWorkspace } from '../../shared/lore/lore-workspace'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import {
  readAllWorktreeMetaForRepo,
  type HostQualifiedWorktreeMetaStore
} from '../persistence/host-qualified-worktree-meta'
import {
  toGitDiffResult,
  toGitHistoryResult,
  toGitStatusResult,
  toGitUpstreamStatus
} from './lore-git-result-mapping'
import type { LoreProcessClient } from './lore-process-client'
import type { LoreRemoteSyncResult } from './lore-types'

type RepoCatalog = Pick<
  HostQualifiedWorktreeMetaStore,
  'getAllWorktreeMeta' | 'getAllWorktreeMetaForHost'
> & {
  getRepos(): Repo[]
}

type LoreSourceControl = {
  store: RepoCatalog & { getSettings(): Pick<GlobalSettings, 'experimentalLoreVcs'> }
  lore: (repositoryPath: string) => LoreProcessClient
}

type LoreRequest = Record<string, unknown>

type LoreHandler = (
  lore: LoreProcessClient,
  repositoryPath: string,
  request: LoreRequest
) => unknown

function isRequest(value: unknown): value is LoreRequest {
  return typeof value === 'object' && value !== null
}

// The Lore process checks that each path lies inside the repository; here they only have to be text.
function filePath(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Access denied: invalid git file path')
  }
  return value
}

function filePaths(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new Error('Access denied: invalid git file path')
  }
  return value.map(filePath)
}

const LORE_HANDLERS: Partial<Record<string, LoreHandler>> = {
  'git:status': async (lore, repositoryPath) =>
    toGitStatusResult(await lore.call('readLoreStatus', repositoryPath)),
  // Lore stages paths, not content, so a file diffs the same whether it is staged or not.
  'git:diff': async (lore, repositoryPath, request) =>
    toGitDiffResult(
      await lore.call(
        'readLoreFileDiff',
        repositoryPath,
        filePath(request.filePath),
        request.oldPath === undefined ? undefined : filePath(request.oldPath)
      )
    ),
  'git:stage': (lore, repositoryPath, request) =>
    lore.call('stageLorePaths', repositoryPath, [filePath(request.filePath)]),
  'git:unstage': (lore, repositoryPath, request) =>
    lore.call('unstageLorePaths', repositoryPath, [filePath(request.filePath)]),
  'git:discard': (lore, repositoryPath, request) =>
    lore.call('discardLorePaths', repositoryPath, [filePath(request.filePath)]),
  'git:bulkStage': (lore, repositoryPath, request) => {
    const paths = filePaths(request.filePaths)
    const scope = parseGitStageWorktreeScope(request.scope)
    return scope
      ? lore.call('stageLoreScope', repositoryPath, scope)
      : lore.call('stageLorePaths', repositoryPath, paths)
  },
  'git:bulkUnstage': (lore, repositoryPath, request) =>
    lore.call('unstageLorePaths', repositoryPath, filePaths(request.filePaths)),
  'git:bulkDiscard': (lore, repositoryPath, request) =>
    lore.call('discardLorePaths', repositoryPath, filePaths(request.filePaths)),
  'git:commit': async (lore, repositoryPath, request) => {
    if (typeof request.message !== 'string' || request.message.trim().length === 0) {
      throw new Error('Commit message is required')
    }
    try {
      await lore.call('commitLoreStaged', repositoryPath, request.message)
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  },
  // Lore has no upstream ref to watch.
  'git:setStatusUpstreamRefWatch': () => undefined,
  // Asks the server, so the panel requests it only on demand, never while polling status.
  // A state that could not be read is unreachable, so the panel does not keep the last one it had.
  'git:upstreamStatus': async (lore, repositoryPath) =>
    toGitUpstreamStatus(
      await lore
        .call('readLoreRemoteState', repositoryPath)
        .catch((): LoreRemoteState => ({ state: 'unreachable' }))
    ),
  'git:history': async (lore, repositoryPath, request) => {
    const limit = clampHistoryLimit(typeof request.limit === 'number' ? request.limit : undefined)
    // One revision past the page tells whether more exist.
    return toGitHistoryResult(await lore.call('readLoreHistory', repositoryPath, limit + 1), limit)
  },
  // The panel shows the reason of a failed push from a line that starts with fatal:, as git writes it.
  'git:push': async (lore, repositoryPath) => {
    try {
      requireRemote(await lore.call('pushLoreBranch', repositoryPath))
    } catch (error) {
      throw new Error(`fatal: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error
      })
    }
  },
  // Pull is Lore's sync: the checkout moves to the remote's latest revision of its branch.
  'git:pull': async (lore, repositoryPath) =>
    requireRemote(await lore.call('syncLoreRepository', repositoryPath))
}

function requireRemote(result: LoreRemoteSyncResult): void {
  if (result.outcome === 'no-remote') {
    throw new Error('This Lore repository has no remote')
  }
}

async function canonicalPath(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

/**
 * The Lore working copy a Source Control request is for: the root of a local Lore project or one of
 * its workspaces. Null when it is for something else: another host (a request that names a
 * connection), or any other folder, a project of its own inside the Lore project included.
 */
async function findLoreProject(store: RepoCatalog, request: unknown): Promise<string | null> {
  if (!isRequest(request) || typeof request.worktreePath !== 'string' || request.connectionId) {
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
export async function refuseLoreProject(store: RepoCatalog, worktreePath: string): Promise<void> {
  if (await findLoreProject(store, { worktreePath })) {
    throw new Error('Not supported for Lore projects')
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
        if (!repositoryPath || !isRequest(request)) {
          return listener(event, ...args)
        }
        if (store.getSettings().experimentalLoreVcs !== true) {
          throw new Error('Lore support is turned off in Settings')
        }
        const handler = LORE_HANDLERS[channel]
        if (!handler) {
          throw new Error('Not supported for Lore projects')
        }
        return handler(lore(repositoryPath), repositoryPath, request)
      })
    }
  }
}
