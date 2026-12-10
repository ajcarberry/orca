import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { LoreRemoteState } from '../../../../../../shared/lore/lore-remote-state'

/** A short label for the Lore remote state. Lore reports only which side is ahead, so it never shows a count. */
export function loreRemoteStateLabel(remote: LoreRemoteState, t: Translate = translate): string {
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
