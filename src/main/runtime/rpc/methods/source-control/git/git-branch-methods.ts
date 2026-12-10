import { defineMethod } from '../../../core'
import {
  GitSwitchBranch,
  WorktreeSelector
} from '../../../../../../shared/rpc-contract/source-control/git-params'

// The branch picker's two requests.
export const GIT_BRANCH_METHODS = [
  defineMethod({
    name: 'git.localBranches',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.listRuntimeGitLocalBranches(params.worktree)
  }),
  defineMethod({
    name: 'git.switchBranch',
    permission: 'workspace',
    share: 'not-shared',
    params: GitSwitchBranch,
    handler: async (params, { runtime }) =>
      runtime.switchRuntimeGitBranch(params.worktree, params.target)
  })
]
