import type { DropdownItem } from './source-control-dropdown-item-types'
import type { DropdownActionContext } from './source-control-dropdown-action-context'
import {
  buildCommitDropdownItems,
  type CommitDropdownCopy
} from './source-control-dropdown-commit-items'

// Desktop localizes these strings; other clients pass their own copy.
export type LoreRemoteDropdownCopy = {
  push: string
  sync: string
  pushTitle: string
  syncTitle: string
}

export type LoreDropdownCopy = { commit: CommitDropdownCopy; remote: LoreRemoteDropdownCopy }

/** A Lore project's actions: Commit, Push and Sync (Lore's pull, the `pull` row), without counts; every other remote or review action needs git. */
export function buildLoreDropdownItems(
  ctx: DropdownActionContext,
  copy: LoreDropdownCopy
): DropdownItem[] {
  const { commit } = buildCommitDropdownItems(ctx, copy.commit)
  return [
    commit,
    {
      kind: 'push',
      label: copy.remote.push,
      title: copy.remote.pushTitle,
      disabled: ctx.globalBusy
    },
    {
      kind: 'pull',
      label: copy.remote.sync,
      title: copy.remote.syncTitle,
      disabled: ctx.globalBusy
    }
  ]
}
