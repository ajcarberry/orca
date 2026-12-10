import { defineMethod } from '../../../core'
import {
  GitSwitchBranch,
  WorktreeSelector
} from '../../../../../../shared/rpc-contract/source-control/git-params'
import {
  listLoreRuntimeBranches,
  switchLoreRuntimeBranch
} from '../../../../../lore/lore-runtime-branches'

// The branch picker's two requests and the loss warning's (git-status-methods) are the only runtime git requests Lore answers; every other one refuses a Lore project.
export const GIT_BRANCH_METHODS = [
  defineMethod({
    name: 'git.localBranches',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => {
      const loreProject = await runtime.resolveRuntimeLoreProject(params.worktree)
      return loreProject
        ? listLoreRuntimeBranches(loreProject)
        : runtime.listRuntimeGitLocalBranches(params.worktree)
    }
  }),
  defineMethod({
    name: 'git.switchBranch',
    permission: 'workspace',
    share: 'not-shared',
    params: GitSwitchBranch,
    handler: async (params, { runtime }) => {
      const loreProject = await runtime.resolveRuntimeLoreProject(params.worktree)
      return loreProject
        ? switchLoreRuntimeBranch(loreProject, params.target)
        : runtime.switchRuntimeGitBranch(params.worktree, params.target)
    }
  })
]
