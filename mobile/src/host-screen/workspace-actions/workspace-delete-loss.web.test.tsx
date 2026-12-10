// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { documentQueryClient } from '../../test-support/rpc-recording/react-mounting/hook-mount'
import {
  connectedLorePage,
  LORE_WORKTREE
} from '../../source-control/lore/lore-page-host.test-fixture'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { WorkspaceDeleteConfirmSheet } from './workspace-delete-confirm-sheet'

vi.mock('react-native', () => vi.importActual('react-native-web'))

let root: Root | null = null
const queries = documentQueryClient()

afterEach(async () => {
  act(() => root?.unmount())
  root = null
  document.body.replaceChildren()
  await queries.end()
})

const LORE_WORKSPACE: Worktree = {
  worktreeId: LORE_WORKTREE,
  repoId: 'repo-lore',
  repo: 'game',
  // A Lore workspace's row carries no git branch; its name is its Lore branch.
  branch: '',
  displayName: 'phone-lore',
  path: '/work/game',
  liveTerminalCount: 0,
  hasAttachedPty: false,
  unread: false,
  isPinned: false,
  linkedPR: null
}

it('asks about a Lore workspace by name and warns once about each uncommitted change', async () => {
  const host = connectedLorePage({
    entries: [
      { path: 'notes.txt', status: 'untracked', area: 'untracked' },
      { path: 'level.map', status: 'modified', area: 'staged' }
    ]
  })
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => {
    root?.render(
      queries.wrap(
        <WorkspaceDeleteConfirmSheet
          row={LORE_WORKSPACE}
          hostId="host-1"
          rowClient={host.client}
          routeHost={undefined}
          onCancel={() => {}}
          onDelete={() => {}}
        />
      )
    )
  })
  for (let turn = 0; turn < 8; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }

  // Its row names no branch, so the question names none either.
  expect(container.textContent).toContain('Delete "phone-lore"?')
  expect(container.textContent).not.toContain('()')
  // Lore's at-risk count is these same changes, so it is not added as ignored files.
  expect(container.textContent).toContain('2 uncommitted changes will be lost')
  expect(container.textContent).not.toContain('ignored files')
  expect(container.textContent).not.toContain('notes.txt, level.map')
})
