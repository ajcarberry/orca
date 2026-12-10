import { describe, expect, it } from 'vitest'
import { toGitDiffResult, toGitStatusResult, toGitUpstreamStatus } from './lore-git-result-mapping'

describe('Lore results as Source Control results', () => {
  it('places each Lore file in the staged, unstaged or untracked area, and carries the Lore branch and revision but no git head or branch', () => {
    expect(
      toGitStatusResult({
        branchName: 'main',
        revision: 'a'.repeat(64),
        revisionNumber: 7,
        files: [
          { path: 'edited.txt', action: 'modify', staged: false },
          { path: 'gone.txt', action: 'delete', staged: false },
          { path: 'new-name.txt', action: 'move', fromPath: 'old-name.txt', staged: false },
          { path: 'new.txt', action: 'add', staged: false },
          { path: 'staged-edit.txt', action: 'modify', staged: true },
          { path: 'staged-new.txt', action: 'add', staged: true }
        ]
      })
    ).toEqual({
      entries: [
        { path: 'edited.txt', status: 'modified', area: 'unstaged' },
        { path: 'gone.txt', status: 'deleted', area: 'unstaged' },
        { path: 'new-name.txt', status: 'renamed', area: 'unstaged', oldPath: 'old-name.txt' },
        { path: 'new.txt', status: 'untracked', area: 'untracked' },
        { path: 'staged-edit.txt', status: 'modified', area: 'staged' },
        { path: 'staged-new.txt', status: 'added', area: 'staged' }
      ],
      conflictOperation: 'unknown',
      lore: { branchName: 'main', revisionNumber: 7 }
    })
  })

  it('keeps both sides of a text diff and marks a binary diff as binary on both sides', () => {
    expect(
      toGitDiffResult({
        kind: 'text',
        patch: '@@ -1 +1 @@\n-one\n+two\n',
        originalContent: 'one\n',
        modifiedContent: 'two\n'
      })
    ).toEqual({
      kind: 'text',
      originalContent: 'one\n',
      modifiedContent: 'two\n',
      originalIsBinary: false,
      modifiedIsBinary: false
    })
    expect(toGitDiffResult({ kind: 'binary' })).toEqual({
      kind: 'binary',
      originalContent: '',
      modifiedContent: '',
      originalIsBinary: true,
      modifiedIsBinary: true
    })
    expect(toGitDiffResult({ kind: 'too-large' })).toEqual({
      kind: 'binary',
      originalContent: '',
      modifiedContent: '',
      originalIsBinary: true,
      modifiedIsBinary: true,
      tooLarge: true
    })
  })

  it('reports an upstream for every remote state but none, always without counts', () => {
    expect(toGitUpstreamStatus({ state: 'none' })).toEqual({
      hasUpstream: false,
      ahead: 0,
      behind: 0,
      loreRemoteState: { state: 'none' }
    })
    expect(toGitUpstreamStatus({ state: 'not-signed-in' })).toEqual({
      hasUpstream: true,
      ahead: 0,
      behind: 0,
      loreRemoteState: { state: 'not-signed-in' }
    })
    expect(toGitUpstreamStatus({ state: 'unreachable' })).toEqual({
      hasUpstream: true,
      ahead: 0,
      behind: 0,
      loreRemoteState: { state: 'unreachable' }
    })
  })
})
