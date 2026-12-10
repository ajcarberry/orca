import { parseWorkspaceKey } from '../../../src/shared/workspace/identity/workspace-scope'
import { MobileStateView } from '../components/feedback/MobileStateView'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useWorkspaceExecutionHost } from '../navigation/workspace-execution-host'
import { useWorkspaceClient } from '../worktree/execution-hosts/use-workspace-client'
import { MobileFolderSourceControlPanel } from './folder/MobileFolderSourceControlPanel'
import { MobileLoreSourceControlPanel } from './lore/MobileLoreSourceControlPanel'
import { useMobileRepoKind } from './lore/use-mobile-repo-kind'
import {
  MobileSourceControlPanel,
  type MobileSourceControlPanelProps
} from './MobileSourceControlPanel'

/** Source Control for the workspace a route or dock names: a folder workspace lists its attached worktrees. */
export function MobileSourceControlRoutePanel(props: MobileSourceControlPanelProps) {
  if (parseWorkspaceKey(props.worktreeId)?.type === 'folder') {
    return (
      <MobileFolderSourceControlPanel
        // One folder per mount: its creates' late answers can't reach another folder's screen.
        key={`${props.hostId}\0${props.worktreeId}`}
        hostId={props.hostId}
        folderWorktreeId={props.worktreeId}
        name={props.name ?? ''}
        embedded={props.embedded ?? false}
        onRequestClose={props.onRequestClose}
      />
    )
  }
  return <MobileWorktreeSourceControlPanel {...props} />
}

// The project's kind decides the panel before status is read, so a Lore checkout never sends git's reads.
function MobileWorktreeSourceControlPanel(props: MobileSourceControlPanelProps) {
  const t = useMobileTranslation()
  const { client, state } = useWorkspaceClient(props.hostId)
  const kind = useMobileRepoKind({
    hostId: props.hostId,
    client,
    connState: state,
    exec: useWorkspaceExecutionHost() ?? LOCAL_EXECUTION_HOST_ID,
    worktreeId: props.worktreeId
  })
  if (kind === null) {
    return <MobileStateView loading title={t('sourceControl.panel.loading', 'Loading changes…')} />
  }
  return kind === 'lore' ? (
    <MobileLoreSourceControlPanel key={`${props.hostId}\0${props.worktreeId}`} {...props} />
  ) : (
    <MobileSourceControlPanel {...props} />
  )
}
