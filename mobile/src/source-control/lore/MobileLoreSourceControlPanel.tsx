import { useCallback, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react-native'
import { View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { OptionPager } from '../../components/bottom-drawer/BottomDrawer'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { MobileSourceControlContent } from '../changes/MobileSourceControlContent'
import { SOURCE_CONTROL_ACTION_ICONS } from '../changes/mobile-source-control-screen-state'
import { MobileGitHistoryList } from '../history/MobileGitHistoryList'
import type { MobileSourceControlPanelProps } from '../MobileSourceControlPanel'
import { stylesSheet } from '../mobile-source-control-styles'
import { MobileSourceControlHeader } from '../panel/MobileSourceControlHeader'
import { MobileSourceControlModals } from '../panel/MobileSourceControlModals'
import { MobileSourceControlNextStepBar } from '../panel/MobileSourceControlNextStepBar'
import { MobileSourceControlStatusGate } from '../panel/MobileSourceControlStatusGate'
import { hubStylesSheet } from '../panel/mobile-source-control-hub-styles'
import type { MobileNextStepBarView } from '../panel/mobile-source-control-next-step'
import { useSourceControlHubNavigation } from '../panel/use-source-control-hub-navigation'
import { useMobileSourceControlState } from '../use-mobile-source-control-state'
import {
  buildMobileSourceControlDecisionInputs,
  buildMobileSourceControlPrimaryAction
} from '../workflows/mobile-source-control-primary-action'
import { buildMobileLoreSourceControlMenu } from './mobile-lore-source-control-actions'

const COMPOSER: MobileNextStepBarView = { kind: 'composer' }

/**
 * Source Control for a Lore checkout: its changes, Commit, Push and Sync, its branches and its
 * newest revisions. Lore has no base to compare with and no hosted review, so none of git's branch,
 * review or remote reads are mounted here.
 */
export function MobileLoreSourceControlPanel({
  hostId,
  worktreeId,
  name = '',
  embedded = false,
  initialTab = 'changes',
  backInPlace,
  onRequestClose
}: MobileSourceControlPanelProps) {
  const styles = useThemedStyles(stylesSheet)
  const hubStyles = useThemedStyles(hubStylesSheet)
  const t = useMobileTranslation()
  const { screens } = useSourceControlHubNavigation(initialTab)
  const openCommits = useCallback(() => screens.open('commits'), [screens])
  const [barHeight, setBarHeight] = useState(0)
  const state = useMobileSourceControlState({
    hostId,
    worktreeId,
    name,
    lore: true,
    onOpenHistory: openCommits
  })
  const { insets, router, busyAction, loadStatus, status } = state
  // Lore reports no counts and has no branch to publish, so the primary stays Stage or Commit.
  const primaryArgs = useMemo(
    () => ({
      ...state.primaryActionArgs,
      status: status && { ...status, upstreamStatus: undefined },
      branchCompareResult: null
    }),
    [state.primaryActionArgs, status]
  )
  const primaryAction = useMemo(
    () => buildMobileSourceControlPrimaryAction(primaryArgs, t),
    [primaryArgs, t]
  )
  const { commit, runActionSheetGitSequence, openBranchPicker } = state
  const onRefresh = useCallback(
    () => void loadStatus({ force: true, rereadSettings: true }),
    [loadStatus]
  )
  const menuGroups = useMemo((): ActionSheetAction[][] => {
    const git = buildMobileLoreSourceControlMenu(
      {
        decision: buildMobileSourceControlDecisionInputs(primaryArgs),
        busyAction,
        handlers: {
          commit: () => void commit(),
          push: () => void runActionSheetGitSequence('push', [{ method: 'git.push' }]),
          // Lore's sync is its pull: the checkout moves to the remote's latest revision.
          sync: () => void runActionSheetGitSequence('sync', [{ method: 'git.pull' }]),
          checkout: openBranchPicker,
          history: openCommits
        }
      },
      t
    ).map((group) =>
      group.map((action) => ({ ...action, icon: SOURCE_CONTROL_ACTION_ICONS[action.iconKey] }))
    )
    const refresh: ActionSheetAction = {
      id: 'refresh',
      label: t('sourceControl.header.refresh', 'Refresh'),
      icon: RefreshCw,
      disabled: busyAction !== null,
      onPress: onRefresh
    }
    return [...git, [refresh]]
  }, [
    busyAction,
    commit,
    onRefresh,
    openBranchPicker,
    openCommits,
    primaryArgs,
    runActionSheetGitSequence,
    t
  ])

  const ready = state.screenState.kind === 'ready'
  const header = (
    <MobileSourceControlHeader
      embedded={embedded}
      worktreeLabel={state.worktreeLabel}
      ioBusy={busyAction !== null}
      refreshing={state.refreshing}
      onBack={() => router.back()}
      backInPlace={backInPlace}
      onClose={onRequestClose ?? (() => router.back())}
      onRefresh={onRefresh}
      menuGroups={ready ? menuGroups : null}
    />
  )
  const hub = (
    <View style={styles.container}>
      {embedded ? (
        <View style={styles.header}>{header}</View>
      ) : (
        <SafeAreaView style={styles.header} edges={['top']}>
          {header}
        </SafeAreaView>
      )}
      {ready ? (
        <View style={hubStyles.tabBody}>
          <MobileSourceControlContent
            state={state}
            stageAllInBar={primaryAction.kind === 'stage'}
            visible
            bottomInset={Math.max(barHeight, insets.bottom)}
            onOpenCommits={openCommits}
          />
        </View>
      ) : (
        <MobileSourceControlStatusGate hostId={hostId} state={state} />
      )}
      {ready ? (
        <MobileSourceControlNextStepBar
          view={COMPOSER}
          notice={null}
          agentNotice={null}
          mergeConfirm={null}
          composer={state}
          primaryAction={primaryAction}
          keyboardLift={state.keyboardLift}
          bottomInset={insets.bottom}
          onHeightChange={setBarHeight}
        />
      ) : null}
    </View>
  )
  const commitsPage = (
    // Lore has no commit page to open, so the rows are listed only.
    <MobileGitHistoryList
      lore
      client={state.client}
      connState={state.connState}
      worktreeId={worktreeId}
      hostId={hostId}
      bottomInset={insets.bottom}
      refreshKey={status?.lore ? `${status.lore.branchName}:${status.lore.revisionNumber}` : ''}
      branchName={state.branchLabel}
      busyAction={busyAction}
      actionError={state.actionError}
      onBack={screens.close}
    />
  )
  return (
    <View ref={state.setRootRef} style={styles.container}>
      <OptionPager
        fill
        pager={screens}
        main={hub}
        page={
          screens.page === 'commits' ? (
            embedded ? (
              commitsPage
            ) : (
              <SafeAreaView style={styles.container} edges={['top']}>
                {commitsPage}
              </SafeAreaView>
            )
          ) : null
        }
      />
      <MobileSourceControlModals state={state} />
    </View>
  )
}
