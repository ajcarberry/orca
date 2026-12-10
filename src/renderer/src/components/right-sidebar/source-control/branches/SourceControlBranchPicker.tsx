import { useCallback } from 'react'
import type { SourceControlPanelModel } from '../panel/use-panel-model'
import { requireGitOwnerTarget } from '../sync/worktree-git-owner-target'
import { WorkspaceBranchPicker } from './WorkspaceBranchPicker'

export function SourceControlBranchPicker({
  model,
  branch,
  localOnly = false
}: {
  model: SourceControlPanelModel
  /** Replaces the worktree's git branch, for a project that keeps its branch elsewhere (Lore). */
  branch?: string
  /** Lists and creates local branches only, for a project with no remote branches to find. */
  localOnly?: boolean
}) {
  const {
    activeWorktree,
    activeWorktreeId,
    activeRepoTarget,
    activeRepo,
    recordBranchSwitchOutcome,
    refreshActiveGitStatusAfterMutation
  } = model
  const onLanded = useCallback(
    () => recordBranchSwitchOutcome(refreshActiveGitStatusAfterMutation),
    [recordBranchSwitchOutcome, refreshActiveGitStatusAfterMutation]
  )
  if (!activeWorktree || !activeWorktreeId || !activeRepo || !activeRepoTarget) {
    return null
  }
  return (
    <WorkspaceBranchPicker
      worktreeId={activeWorktreeId}
      worktreePath={activeWorktree.path}
      hostId={activeWorktree.hostId ?? 'local'}
      repoId={activeRepo.id}
      target={requireGitOwnerTarget(activeRepoTarget)}
      branch={branch ?? model.branchName}
      localOnly={localOnly}
      onLanded={onLanded}
    />
  )
}
