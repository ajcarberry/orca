import { assertGitDiffWithinTransportBudget } from '../../shared/git/diff/git-diff-transport-budget'
import { clampHistoryLimit } from '../../shared/git/history/git-history-execution'
import { parseGitStageWorktreeScope } from '../../shared/git/paths/git-stage-worktree-scope'
import type { LoreRemoteState } from '../../shared/lore/lore-remote-state'
import type { WorktreeAtRiskLocalFiles } from '../../shared/worktree/removal/at-risk-local-files'
import {
  toGitDiffResult,
  toGitHistoryResult,
  toGitStatusResult,
  toGitUpstreamStatus
} from './lore-git-result-mapping'
import type { LoreProcessClient } from './lore-process-client'
import type { LoreRemoteSyncResult } from './lore-types'

export type LoreRequest = Record<string, unknown>

export type LoreAnswerOptions = {
  /** A diff reply's content budget; set only for a caller over a remote connection (the phone). */
  maxContentBytes?: number
}

type LoreHandler = (
  lore: LoreProcessClient,
  repositoryPath: string,
  request: LoreRequest,
  options: LoreAnswerOptions
) => unknown

export function isLoreRequest(value: unknown): value is LoreRequest {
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

function branchName(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Missing branch')
  }
  return value
}

function requireRemote(result: LoreRemoteSyncResult): void {
  if (result.outcome === 'no-remote') {
    throw new Error('This Lore repository has no remote')
  }
}

// As many as git's answer names.
const AT_RISK_SAMPLE_PATH_LIMIT = 3
const AT_RISK_MAX_RETURNED_PATHS = 200

async function switchBranch(
  lore: LoreProcessClient,
  repositoryPath: string,
  name: string,
  create: boolean
): Promise<{ ok: true; branch: string }> {
  await lore.call(create ? 'createLoreBranch' : 'switchLoreBranch', repositoryPath, name)
  return { ok: true, branch: name }
}

/**
 * Lore's answer to each Source Control operation, by its name after `git:` (desktop) or `git.`
 * (runtime). Both transports send the same request fields, so one table serves them. An operation
 * missing here is refused for a Lore project.
 */
const LORE_HANDLERS: Partial<Record<string, LoreHandler>> = {
  status: async (lore, repositoryPath) =>
    toGitStatusResult(await lore.call('readLoreStatus', repositoryPath)),
  // Lore stages paths, not content, so a file diffs the same whether it is staged or not.
  diff: async (lore, repositoryPath, request, { maxContentBytes }) =>
    assertGitDiffWithinTransportBudget(
      toGitDiffResult(
        await lore.call(
          'readLoreFileDiff',
          repositoryPath,
          filePath(request.filePath),
          request.oldPath === undefined ? undefined : filePath(request.oldPath)
        )
      ),
      maxContentBytes
    ),
  stage: (lore, repositoryPath, request) =>
    lore.call('stageLorePaths', repositoryPath, [filePath(request.filePath)]),
  unstage: (lore, repositoryPath, request) =>
    lore.call('unstageLorePaths', repositoryPath, [filePath(request.filePath)]),
  discard: (lore, repositoryPath, request) =>
    lore.call('discardLorePaths', repositoryPath, [filePath(request.filePath)]),
  bulkStage: (lore, repositoryPath, request) => {
    const paths = filePaths(request.filePaths)
    const scope = parseGitStageWorktreeScope(request.scope)
    return scope
      ? lore.call('stageLoreScope', repositoryPath, scope)
      : lore.call('stageLorePaths', repositoryPath, paths)
  },
  bulkUnstage: (lore, repositoryPath, request) =>
    lore.call('unstageLorePaths', repositoryPath, filePaths(request.filePaths)),
  bulkDiscard: (lore, repositoryPath, request) =>
    lore.call('discardLorePaths', repositoryPath, filePaths(request.filePaths)),
  commit: async (lore, repositoryPath, request) => {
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
  setStatusUpstreamRefWatch: () => undefined,
  // Asks the server, so the panel requests it only on demand, never while polling status.
  // A state that could not be read is unreachable, so the panel does not keep the last one it had.
  upstreamStatus: async (lore, repositoryPath) =>
    toGitUpstreamStatus(
      await lore
        .call('readLoreRemoteState', repositoryPath)
        .catch((): LoreRemoteState => ({ state: 'unreachable' }))
    ),
  // Always the newest page: Lore has no offset to skip to.
  history: async (lore, repositoryPath, request) => {
    const limit = clampHistoryLimit(typeof request.limit === 'number' ? request.limit : undefined)
    // One revision past the page tells whether more exist.
    return toGitHistoryResult(await lore.call('readLoreHistory', repositoryPath, limit + 1), limit)
  },
  // The panel shows the reason of a failed push from a line that starts with fatal:, as git writes it.
  push: async (lore, repositoryPath, request) => {
    if (request.forceWithLease === true || request.publish === true || request.pushTarget) {
      throw new Error('Lore pushes only the current branch, to its own remote')
    }
    try {
      requireRemote(await lore.call('pushLoreBranch', repositoryPath))
    } catch (error) {
      throw new Error(`fatal: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error
      })
    }
  },
  // Pull is Lore's sync: the checkout moves to the remote's latest revision of its branch.
  pull: async (lore, repositoryPath) =>
    requireRemote(await lore.call('syncLoreRepository', repositoryPath)),
  // The branch picker's list; Lore has no worktree paths or commit times to add.
  localBranches: async (lore, repositoryPath) => {
    const branches = await lore.call('listLoreBranches', repositoryPath)
    return {
      current: branches.find((branch) => branch.current)?.name ?? null,
      branches: branches.map((branch) => branch.name)
    }
  },
  // Lore has no remote-tracking branches, so only a local or a new branch can be switched to.
  switchBranch: (lore, repositoryPath, request) => {
    const target = isLoreRequest(request.target) ? request.target : {}
    if (target.kind === 'remote') {
      throw new Error('Lore projects switch only between local branches')
    }
    return switchBranch(lore, repositoryPath, branchName(target.name), target.kind === 'new')
  },
  checkout: (lore, repositoryPath, request) => {
    if (request.detached === true) {
      throw new Error('Lore projects switch only between branches, never to a detached revision')
    }
    return switchBranch(lore, repositoryPath, branchName(request.branch), false)
  },
  // Deleting a Lore workspace deletes its folder, so what it loses is every uncommitted change.
  atRiskLocalFiles: async (lore, repositoryPath): Promise<WorktreeAtRiskLocalFiles> => {
    const paths = (await lore.call('readLoreStatus', repositoryPath)).files.map(({ path }) => path)
    return {
      count: paths.length,
      samplePaths: paths.slice(0, AT_RISK_SAMPLE_PATH_LIMIT),
      paths: paths.slice(0, AT_RISK_MAX_RETURNED_PATHS),
      complete: true
    }
  }
}

/** Lore's answer to `operation`, or undefined when Lore has none and the request is refused. */
export function loreHandlerFor(operation: string): LoreHandler | undefined {
  return Object.hasOwn(LORE_HANDLERS, operation) ? LORE_HANDLERS[operation] : undefined
}
