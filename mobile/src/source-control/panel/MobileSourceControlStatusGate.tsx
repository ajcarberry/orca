import {
  MobileLoadErrorState,
  MobileOfflineState,
  MobileStateView
} from '../../components/feedback/MobileStateView'
import { HostUpdateNotice } from '../../host-update-notice/HostUpdateNotice'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { connectionRetryAction } from '../../transport/connection/connection-retry-action'
import type { MobileSourceControlState } from '../use-mobile-source-control-state'

type Props = {
  hostId: string
  state: Pick<
    MobileSourceControlState,
    'screenState' | 'connState' | 'forceReconnect' | 'loadStatus'
  >
}

/** What a tab shows until status is ready: loading, a host too old, offline, or the read's failure. */
export function MobileSourceControlStatusGate({ hostId, state }: Props) {
  const t = useMobileTranslation()
  const { screenState, connState, forceReconnect, loadStatus } = state
  // Revive parked reconnect loops; loadStatus reruns after connection.
  const statusRetry = connectionRetryAction({
    hostId,
    needsReconnect: connState !== 'connected',
    forceReconnect,
    reload: () => void loadStatus()
  })
  return screenState.kind === 'loading' ? (
    <MobileStateView loading title={t('sourceControl.panel.loading', 'Loading changes…')} />
  ) : screenState.kind === 'unavailable' ? (
    <HostUpdateNotice hostId={hostId} variant="screen" feature={screenState.message} />
  ) : screenState.kind === 'error' && connState !== 'connected' ? (
    <MobileOfflineState onReconnect={statusRetry} />
  ) : screenState.kind === 'error' ? (
    <MobileLoadErrorState error={screenState.message} onRetry={statusRetry} />
  ) : null
}
