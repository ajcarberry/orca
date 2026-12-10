import type { OrcaRuntimeWithResolveBrowserNetworkExecutionHostForWorktree } from '../terminal/launch/terminal-workspace-scope'
import type { OrcaRuntimeWithTransitionGraphReloadToTerminalState } from '../session-graph/session-graph-authority'
import type { ResolvedWorktree } from './catalog/runtime-worktree-path-identity'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  getConnectionExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { findLocalLoreProject, refuseLoreProject } from '../../lore/lore-source-control'
import { isLoreRepo } from '../../../shared/repository/repo-kind'
import { getRepoIdFromWorktreeId } from '../../../shared/worktree/id'
import type { RuntimeStore } from '../construction/runtime-store-contract'
import { getLocalProjectWorktreeGitOptions } from '../../workspaces/execution-host/project-runtime-git-options'
import { resolveWorktreeHostRouting } from './catalog/worktree-launch-host-repo'
import { isFloatingWorkspaceSelector } from '../../../shared/workspace/identity/floating-workspace-worktree'
import { RuntimeMarkdownTabOperations } from '../files/paths/runtime-markdown-tab-operations'
// Every git request asks this first, so one that cannot be for a Lore project resolves nothing:
// none is registered, or its id names a project that is not Lore.
function namesLoreProject(store: RuntimeStore, selector: string): boolean {
  if (!store.getRepos().some((repo) => isLoreRepo(repo))) {
    return false
  }
  const repo = selector.startsWith('id:')
    ? store.getRepo(getRepoIdFromWorktreeId(selector.slice('id:'.length)))
    : undefined
  return !repo || isLoreRepo(repo)
}

export abstract class RuntimeWorkspaceFileTargets extends RuntimeMarkdownTabOperations {
  protected abstract floatingWorkspaceToResolvedWorktree(
    ...args: Parameters<
      OrcaRuntimeWithResolveBrowserNetworkExecutionHostForWorktree['floatingWorkspaceToResolvedWorktree']
    >
  ): ReturnType<
    OrcaRuntimeWithResolveBrowserNetworkExecutionHostForWorktree['floatingWorkspaceToResolvedWorktree']
  >

  protected abstract resolveFloatingWorkspacePath(
    ...args: Parameters<
      OrcaRuntimeWithResolveBrowserNetworkExecutionHostForWorktree['resolveFloatingWorkspacePath']
    >
  ): ReturnType<
    OrcaRuntimeWithResolveBrowserNetworkExecutionHostForWorktree['resolveFloatingWorkspacePath']
  >

  protected abstract resolveFolderWorkspaceLaunchScope(
    ...args: Parameters<
      OrcaRuntimeWithTransitionGraphReloadToTerminalState['resolveFolderWorkspaceLaunchScope']
    >
  ): ReturnType<
    OrcaRuntimeWithTransitionGraphReloadToTerminalState['resolveFolderWorkspaceLaunchScope']
  >

  // Route by worktree host before repo id: same-id host twins and runtime-nested targets cannot use this client's arbitrary repo row (#11163).
  private async resolveRuntimeGitRoute(worktreeSelector: string): Promise<{
    worktree: ResolvedWorktree
    repo?: Repo
    executionHostId: ExecutionHostId
    folder: boolean
  }> {
    const store = this.requireStore()
    // A folder workspace is its own folder, as its files are (a shared agent's Home is one).
    const folderScope = await this.resolveFolderWorkspaceLaunchScope(worktreeSelector)
    if (folderScope?.folderWorkspace) {
      return {
        worktree: this.folderWorkspaceToResolvedWorktree(folderScope.folderWorkspace),
        executionHostId: getConnectionExecutionHostId(folderScope.connectionId),
        folder: true
      }
    }
    const worktree = await this.resolveGitWorktreeSelector(worktreeSelector)
    const routing = resolveWorktreeHostRouting(store.getRepos(), worktree)
    if (routing.kind === 'ambiguous') {
      throw new Error('worktree_execution_host_unresolved')
    }
    const executionHostId = routing.kind === 'resolved' ? routing.hostId : LOCAL_EXECUTION_HOST_ID
    // Metadata only (shared-link paths, source-control AI defaults); routing is `executionHostId`.
    const repo =
      (routing.kind === 'resolved' ? routing.repo : null) ?? store.getRepo(worktree.repoId)
    return { worktree, repo, executionHostId, folder: false }
  }

  protected async resolveRuntimeGitTarget(worktreeSelector: string): Promise<{
    worktree: ResolvedWorktree
    repo?: Repo
    executionHostId: ExecutionHostId
    localGitOptions?: { wslDistro?: string }
  }> {
    const store = this.requireStore()
    const { worktree, repo, executionHostId, folder } =
      await this.resolveRuntimeGitRoute(worktreeSelector)
    const local = executionHostId === LOCAL_EXECUTION_HOST_ID
    if (local) {
      await refuseLoreProject(store, worktree.path)
    }
    if (folder) {
      return { worktree, executionHostId }
    }
    const localGitOptions = repo && local ? getLocalProjectWorktreeGitOptions(store, repo) : {}
    return { worktree, repo, executionHostId, localGitOptions }
  }

  /** The local Lore project a runtime git request is for while Lore support is on; else null, and the git route refuses a Lore project. */
  async resolveRuntimeLoreProject(worktreeSelector: string): Promise<string | null> {
    const store = this.requireStore()
    if (
      store.getSettings().experimentalLoreVcs !== true ||
      !namesLoreProject(store, worktreeSelector)
    ) {
      return null
    }
    const { worktree, executionHostId } = await this.resolveRuntimeGitRoute(worktreeSelector)
    return executionHostId === LOCAL_EXECUTION_HOST_ID
      ? findLocalLoreProject(store, worktree.path)
      : null
  }

  // Resolve the worktree's filesystem host; getRepo(id) conflates host twins, runtime targets, unresolved owners and local paths (#11163).
  async resolveRuntimeFileTarget(worktreeSelector: string): Promise<{
    worktree: ResolvedWorktree
    executionHostId: ExecutionHostId
  }> {
    // Floating workspaces have no row; resolve their authority centrally.
    if (isFloatingWorkspaceSelector(worktreeSelector)) {
      return {
        worktree: this.floatingWorkspaceToResolvedWorktree(
          await this.resolveFloatingWorkspacePath()
        ),
        executionHostId: LOCAL_EXECUTION_HOST_ID
      }
    }
    const folderScope = await this.resolveFolderWorkspaceLaunchScope(worktreeSelector)
    if (folderScope?.folderWorkspace) {
      // Folder inference already rejects ambiguity; no repo row or runtime-environment owner can override it.
      return {
        worktree: this.folderWorkspaceToResolvedWorktree(folderScope.folderWorkspace),
        executionHostId: getConnectionExecutionHostId(folderScope.connectionId)
      }
    }

    return this.runtimeFileTargetForWorktree(
      await this.resolveGitWorktreeSelector(worktreeSelector)
    )
  }

  protected runtimeFileTargetForWorktree(worktree: ResolvedWorktree): {
    worktree: ResolvedWorktree
    executionHostId: ExecutionHostId
  } {
    const store = this.requireStore()
    const routing = resolveWorktreeHostRouting(store.getRepos(), worktree)
    if (routing.kind === 'ambiguous') {
      throw new Error('worktree_execution_host_unresolved')
    }
    return {
      worktree,
      executionHostId: routing.kind === 'resolved' ? routing.hostId : LOCAL_EXECUTION_HOST_ID
    }
  }
}
