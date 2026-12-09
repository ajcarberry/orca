import { describe, expect, it } from 'vitest'
import {
  getRepoKind,
  getRepoWorkspaceLayout,
  hasWorkingTreeSourceControl,
  isFolderRepo,
  isGitRepoKind,
  isLoreRepo
} from './repo-kind'

describe('repo kind', () => {
  it('treats a record with no kind as git, the way records saved before kinds existed read', () => {
    expect(getRepoKind({})).toBe('git')
    expect(getRepoKind({ kind: null })).toBe('git')
    expect(getRepoKind({ kind: 'git' })).toBe('git')
  })

  it('never treats an unknown kind as git', () => {
    expect(getRepoKind({ kind: 'svn' })).toBe('folder')
    expect(isGitRepoKind({ kind: 'svn' })).toBe(false)
  })

  it('keeps lore as its own kind with the folder workspace layout', () => {
    const lore = { kind: 'lore' }

    expect(getRepoKind(lore)).toBe('lore')
    expect(isLoreRepo(lore)).toBe(true)
    expect(isGitRepoKind(lore)).toBe(false)
    expect(getRepoWorkspaceLayout(lore)).toBe('folder')
    expect(isFolderRepo(lore)).toBe(true)
  })

  it('reports working-tree source control for a lore project only while Lore is on', () => {
    expect(hasWorkingTreeSourceControl({ kind: 'lore' }, true)).toBe(true)
    expect(hasWorkingTreeSourceControl({ kind: 'lore' }, false)).toBe(false)
    expect(hasWorkingTreeSourceControl({ kind: 'folder' }, true)).toBe(false)
  })
})
