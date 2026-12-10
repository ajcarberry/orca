import type { BranchSwitchTarget } from '../../shared/git/branch-switch-target'
import type {
  RuntimeGitLocalBranches,
  RuntimeGitSwitchResult
} from '../../shared/worktree/catalog/runtime-worktree-contracts'
import { getLoreProcessClient } from './lore-process'

/** The branch picker's list for a Lore project; it has no worktree paths or commit times to add. */
export async function listLoreRuntimeBranches(
  repositoryPath: string
): Promise<RuntimeGitLocalBranches> {
  const branches = await getLoreProcessClient(repositoryPath).call(
    'listLoreBranches',
    repositoryPath
  )
  return {
    current: branches.find((branch) => branch.current)?.name ?? null,
    branches: branches.map((branch) => branch.name)
  }
}

/** Lore has no remote-tracking branches, so only a local or a new branch can be switched to. */
export async function switchLoreRuntimeBranch(
  repositoryPath: string,
  target: BranchSwitchTarget
): Promise<RuntimeGitSwitchResult> {
  if (target.kind === 'remote') {
    throw new Error('Lore projects switch only between local branches')
  }
  await getLoreProcessClient(repositoryPath).call(
    target.kind === 'new' ? 'createLoreBranch' : 'switchLoreBranch',
    repositoryPath,
    target.name
  )
  return { ok: true, branch: target.name }
}
