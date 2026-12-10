import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { WorktreeGitIdentityDisplay } from '../../../../../../shared/worktree/row-display/git-identity-display'
import { SourceControlBranchPicker } from '../branches/SourceControlBranchPicker'
import { loreRemoteStateLabel } from './lore-remote-state-label'
import type { SourceControlPanelModel } from './use-panel-model'

/** The header's HEAD row reads a branch display; a Lore project's comes from its own identity. */
export function loreHeadDisplay(
  identity: SourceControlPanelModel['loreIdentity']
): WorktreeGitIdentityDisplay | null {
  return identity ? { kind: 'branch', branchName: identity.branchName } : null
}

/** A Lore project's branch picker, revision and remote state, where a git project shows its branch. */
export function LoreHeadIdentity({
  model
}: {
  model: SourceControlPanelModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const { loreIdentity, remoteStatus } = model
  if (!loreIdentity) {
    return null
  }
  const remote = remoteStatus?.loreRemoteState
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="flex min-w-0 shrink">
        <SourceControlBranchPicker model={model} branch={loreIdentity.branchName} localOnly />
      </span>
      <span
        className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground"
        data-testid="source-control-lore-revision"
      >
        {`r${loreIdentity.revisionNumber}`}
      </span>
      {remote ? (
        <span
          className="min-w-0 truncate text-muted-foreground"
          data-testid="source-control-lore-remote-state"
        >
          {loreRemoteStateLabel(remote, t)}
        </span>
      ) : null}
    </span>
  )
}
