import { useEffect } from 'react'
import { sourceControlConnectionId, useSourceControlScope } from '../panel/worktree-scope'
import type { SourceControlStoreActions } from '../listing/use-store-actions'
import type { SourceControlWorktreeContext } from '../listing/use-worktree-context'

export function useSourceControlUpstreamStatusFetch({
  activeRepoTarget,
  activeWorktree,
  activeWorktreeId,
  fetchUpstreamStatus,
  isBranchVisible,
  hasSourceControl,
  worktreePath
}: {
  activeRepoTarget: SourceControlWorktreeContext['activeRepoTarget']
  activeWorktree: SourceControlWorktreeContext['activeWorktree']
  activeWorktreeId: string | null
  fetchUpstreamStatus: SourceControlStoreActions['fetchUpstreamStatus']
  isBranchVisible: boolean
  hasSourceControl: boolean
  worktreePath: string | null
}): void {
  const scope = useSourceControlScope()
  useEffect(() => {
    // Avoid Git subprocesses while the sidebar is hidden. For Lore this is the read when the panel
    // shows the project: its remote state asks the server, so status polling never reads it.
    if (!activeWorktreeId || !worktreePath || !hasSourceControl || !isBranchVisible) {
      return
    }
    const connectionId = sourceControlConnectionId(scope, activeWorktreeId)
    void fetchUpstreamStatus(
      activeWorktreeId,
      worktreePath,
      connectionId,
      activeWorktree?.pushTarget,
      { runtimeTarget: activeRepoTarget }
    )
  }, [
    scope,
    activeRepoTarget,
    activeWorktree?.pushTarget,
    activeWorktreeId,
    fetchUpstreamStatus,
    isBranchVisible,
    hasSourceControl,
    worktreePath
  ])
}
