import type { LoreRemoteState } from '../../../../src/shared/lore/lore-remote-state'
import type { Translate } from '../../i18n/mobile-i18n'

/** The desktop's short label for a Lore remote state; Lore says which side is ahead, never by how much. */
export function mobileLoreRemoteStateLabel(remote: LoreRemoteState, t: Translate): string {
  switch (remote.state) {
    case 'none':
      return t('sourceControl.lore.remote.none', 'No remote')
    case 'not-signed-in':
      return t('sourceControl.lore.remote.notSignedIn', 'Not signed in')
    case 'unreachable':
      return t('sourceControl.lore.remote.unreachable', 'Server unreachable')
    case 'tracked':
      if (remote.localAhead && remote.remoteAhead) {
        return t('sourceControl.lore.remote.diverged', 'Ahead of and behind remote')
      }
      if (remote.localAhead) {
        return t('sourceControl.lore.remote.ahead', 'Ahead of remote')
      }
      return remote.remoteAhead
        ? t('sourceControl.lore.remote.behind', 'Behind remote')
        : t('sourceControl.lore.remote.upToDate', 'Up to date')
  }
}

/** The line beside a Lore branch: its revision, then the remote state once it has been read. */
export function mobileLoreSyncLabel(
  revisionNumber: number,
  remote: LoreRemoteState | null,
  t: Translate
): string {
  const revision = `r${revisionNumber}`
  return remote
    ? t('sourceControl.lore.revisionAndRemote', '{{revision}} · {{remote}}', {
        revision,
        remote: mobileLoreRemoteStateLabel(remote, t)
      })
    : revision
}
