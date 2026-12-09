import { expect, it } from 'vitest'
import type { Repo } from '../../../../shared/repository/repo-types'
import { isFolderRepoGitUpgradeCandidate } from './lazy-folder-repo-git-upgrade'

function localProject(kind: Repo['kind']): Repo {
  return {
    id: 'repo-1',
    path: '/projects/game',
    displayName: 'game',
    badgeColor: '',
    addedAt: 0,
    kind
  }
}

it('watches a plain folder for a git checkout to appear, and never a Lore project', () => {
  expect(isFolderRepoGitUpgradeCandidate(localProject('folder'))).toBe(true)
  expect(isFolderRepoGitUpgradeCandidate(localProject('lore'))).toBe(false)
})
