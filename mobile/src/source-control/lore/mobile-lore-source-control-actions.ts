import type { Translate } from '../../i18n/mobile-i18n'
import type { SourceControlPrimaryActionDecisionInputs } from '../../../../src/shared/source-control/decisions/source-control-primary-action-decision-types'
import { deriveDropdownActionContext } from '../../../../src/shared/source-control/dropdown/source-control-dropdown-action-context'
import type { DropdownItem } from '../../../../src/shared/source-control/dropdown/source-control-dropdown-item-types'
import { buildLoreDropdownItems } from '../../../../src/shared/source-control/dropdown/source-control-dropdown-lore-items'
import { mobileCommitDropdownCopy } from '../workflows/mobile-commit-dropdown-copy'
import { mobileRemoteDropdownCopy } from '../workflows/mobile-remote-dropdown-copy'
import type {
  MobileSourceControlAction,
  MobileSourceControlActionIcon
} from '../workflows/mobile-source-control-actions'

export type MobileLoreSourceControlActionArgs = {
  // The commit area's facts in desktop's shape, as the git menu reads them.
  decision: SourceControlPrimaryActionDecisionInputs
  busyAction: string | null
  handlers: {
    commit: () => void
    push: () => void
    sync: () => void
    checkout: () => void
    history: () => void
  }
}

/** The ⋯ menu of a Lore checkout, grouped: the desktop's Commit, Push and Sync, then branch and history. */
export function buildMobileLoreSourceControlMenu(
  args: MobileLoreSourceControlActionArgs,
  t: Translate
): MobileSourceControlAction[][] {
  const { handlers } = args
  const remoteCopy = mobileRemoteDropdownCopy(t)
  const [commit, push, sync] = buildLoreDropdownItems(deriveDropdownActionContext(args.decision), {
    commit: mobileCommitDropdownCopy(t),
    remote: {
      push: remoteCopy.push,
      sync: remoteCopy.sync,
      pushTitle: t('sourceControl.lore.push', 'Push committed revisions to the remote'),
      syncTitle: t('sourceControl.lore.sync', "Bring this checkout to the remote's latest revision")
    }
  })
  const busy = args.busyAction !== null
  const row = (
    item: DropdownItem | undefined,
    iconKey: MobileSourceControlActionIcon,
    id: string,
    onPress: () => void
  ): MobileSourceControlAction[] =>
    // The menu lists only what can run now; rows held by a running action stay, greyed.
    item && (busy || !item.disabled)
      ? [
          {
            id,
            label: item.label,
            iconKey,
            disabled: busy || item.disabled,
            loading: args.busyAction === id,
            onPress
          }
        ]
      : []
  const groups: MobileSourceControlAction[][] = [
    [
      ...row(commit, 'commit', 'commit', handlers.commit),
      ...row(push, 'push', 'push', handlers.push),
      // Sync is Lore's pull, sent on its own: Lore has no fetch, and its push is a separate row.
      ...row(sync, 'sync', 'sync', handlers.sync)
    ],
    [
      {
        id: 'checkout',
        label: t('sourceControl.actions.switchBranch', 'Switch branch'),
        iconKey: 'branch',
        disabled: busy,
        closeBeforePress: true,
        onPress: handlers.checkout
      },
      {
        id: 'history',
        label: t('sourceControl.actions.openCommits', 'Open commits'),
        iconKey: 'history',
        disabled: busy,
        onPress: handlers.history
      }
    ]
  ]
  return groups.filter((group) => group.length > 0)
}
