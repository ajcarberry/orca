import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GitHistoryResult } from '../../shared/git/history/git-history-types'
import type { IpcHandleListener } from '../ipc/lazy-ipc-handle-group'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { Store } from '../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import type { LoreProcessClient } from './lore-process-client'
import {
  createLoreTestRepository,
  createSourceLoreProcessClient,
  removeLoreTestRepositories,
  type LoreTestRepository
} from './lore-repository.test-fixture'
import { withLoreSourceControl } from './lore-source-control'

const GIT_ANSWER = 'answered by the git handler'

let sandbox: string
let store: Store
let lore: LoreProcessClient
let repository: LoreTestRepository
let call: (channel: string, args: Record<string, unknown>) => Promise<unknown>

beforeEach(async () => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-ipc-')))
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  store.updateSettings({ experimentalLoreVcs: true })
  lore = createSourceLoreProcessClient()
  repository = await createLoreTestRepository()
  repository.write('a.txt', 'a\n')
  repository.write('b.txt', 'b\n')
  await repository.commitAll('first')
  repository.write('a.txt', 'a\nedited\n')
  repository.write('b.txt', 'b\nedited\n')
  repository.write('new.txt', 'new\n')
  expect(await addLocalRepoFromPath(store, repository.path)).toMatchObject({
    repo: { kind: 'lore' }
  })

  const handlers = new Map<string, IpcHandleListener>()
  const ipc = withLoreSourceControl(
    { handle: (channel, listener) => handlers.set(channel, listener) },
    { store, lore: () => lore }
  )
  for (const channel of [
    'git:status',
    'git:diff',
    'git:stage',
    'git:bulkStage',
    'git:discard',
    'git:bulkDiscard',
    'git:commit',
    'git:upstreamStatus',
    'git:history',
    'git:push',
    'git:pull',
    'git:blame'
  ]) {
    ipc.handle(channel, () => GIT_ANSWER)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers under test never read the IPC event.
  call = async (channel, args) => handlers.get(channel)?.({} as never, args)
})

afterEach(async () => {
  lore.dispose()
  await closeTestStores()
  await removeLoreTestRepositories()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

describe('Source Control requests for a Lore project', () => {
  it('are answered by Lore: status, stage by scope, diff and commit', async () => {
    const worktreePath = repository.path

    await call('git:bulkStage', { worktreePath, filePaths: [], scope: 'tracked' })
    expect(await call('git:status', { worktreePath })).toMatchObject({
      entries: [
        { path: 'a.txt', status: 'modified', area: 'staged' },
        { path: 'b.txt', status: 'modified', area: 'staged' },
        { path: 'new.txt', status: 'untracked', area: 'untracked' }
      ]
    })
    expect(await call('git:diff', { worktreePath, filePath: 'a.txt', staged: true })).toMatchObject(
      {
        kind: 'text',
        originalContent: 'a\n',
        modifiedContent: 'a\nedited\n'
      }
    )

    expect(await call('git:commit', { worktreePath, message: 'second' })).toEqual({ success: true })
    expect(await repository.latestRevision()).toEqual({ revisionNumber: 2, message: 'second' })
    expect(await call('git:commit', { worktreePath, message: 'empty' })).toEqual({
      success: false,
      error: 'Nothing is staged'
    })
  })

  it('carry the Lore branch and revision in status, never as a git head or branch', async () => {
    const status = await call('git:status', { worktreePath: repository.path })

    expect(status).toMatchObject({ lore: { branchName: 'main', revisionNumber: 1 } })
    expect(status).not.toHaveProperty('head')
    expect(status).not.toHaveProperty('branch')
  })

  it('report no upstream for a repository without a remote, with no counts', async () => {
    expect(await call('git:upstreamStatus', { worktreePath: repository.path })).toEqual({
      hasUpstream: false,
      ahead: 0,
      behind: 0,
      loreRemoteState: { state: 'none' }
    })
  })

  it('list revisions newest first as history, numbered and linked to their parents', async () => {
    const worktreePath = repository.path
    await call('git:bulkStage', { worktreePath, filePaths: [], scope: 'all' })
    await call('git:commit', { worktreePath, message: 'second\n\nWith a body.' })

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: git:history answers a GitHistoryResult; the toEqual below checks its whole shape.
    const history = (await call('git:history', { worktreePath, limit: 50 })) as GitHistoryResult
    const [second, initial] = history.items
    expect(history).toEqual({
      items: [
        {
          id: second.id,
          displayId: 'r2',
          parentIds: [initial.id],
          subject: 'second',
          message: 'second\n\nWith a body.',
          timestamp: second.timestamp
        },
        {
          id: initial.id,
          displayId: 'r1',
          parentIds: [],
          subject: 'first',
          message: 'first',
          timestamp: initial.timestamp
        }
      ],
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      hasMore: false,
      limit: 50
    })
    expect(second.id).toMatch(/^[0-9a-f]{64}$/)
    // Epoch milliseconds, as git history reports them.
    expect(initial.timestamp).toBeGreaterThan(1_577_836_800_000)
    expect(second.timestamp).toBeGreaterThanOrEqual(initial.timestamp ?? Infinity)
    // More revisions exist only past a page that leaves one out.
    expect(await call('git:history', { worktreePath, limit: 1 })).toMatchObject({
      items: [{ displayId: 'r2' }],
      hasMore: true,
      limit: 1
    })
    expect(await call('git:history', { worktreePath, limit: 2 })).toMatchObject({
      items: [{ displayId: 'r2' }, { displayId: 'r1' }],
      hasMore: false,
      limit: 2
    })
  })

  it('refuse push and sync for a repository without a remote', async () => {
    const worktreePath = repository.path

    // The panel reads the reason of a failed push from a line that starts with fatal:.
    await expect(call('git:push', { worktreePath })).rejects.toThrow(
      /^fatal: This Lore repository has no remote$/
    )
    await expect(call('git:pull', { worktreePath })).rejects.toThrow(
      /^This Lore repository has no remote$/
    )
  })

  it('refuse a file path that leaves the repository, before anything is changed', async () => {
    const worktreePath = repository.path
    const outside = join(sandbox, 'outside.txt')
    writeFileSync(outside, 'keep me\n')

    await expect(
      call('git:discard', { worktreePath, filePath: '../../outside.txt' })
    ).rejects.toThrow('Access denied')
    await expect(call('git:discard', { worktreePath, filePath: outside })).rejects.toThrow(
      'Access denied'
    )
    await expect(
      call('git:bulkDiscard', { worktreePath, filePaths: ['a.txt', '../outside.txt'] })
    ).rejects.toThrow('Access denied')

    expect(readFileSync(outside, 'utf8')).toBe('keep me\n')
    expect(readFileSync(join(worktreePath, 'a.txt'), 'utf8')).toBe('a\nedited\n')
  })

  it('never reach the git handler, whether Lore is on or off', async () => {
    const worktreePath = repository.path

    await expect(call('git:blame', { worktreePath, filePath: 'a.txt' })).rejects.toThrow(
      'Not supported for Lore projects'
    )
    await expect(call('git:commit', { worktreePath, message: '  ' })).rejects.toThrow(
      'Commit message is required'
    )

    store.updateSettings({ experimentalLoreVcs: false })
    await expect(call('git:status', { worktreePath })).rejects.toThrow(
      'Lore support is turned off in Settings'
    )
    await expect(call('git:stage', { worktreePath, filePath: 'a.txt' })).rejects.toThrow(
      'Lore support is turned off in Settings'
    )
  })
})

describe('Source Control requests for other projects', () => {
  it('go to the git handler untouched', async () => {
    expect(await call('git:status', { worktreePath: sandbox })).toBe(GIT_ANSWER)
    // A remote request names its host; a path that happens to match a local Lore project is not that project.
    expect(await call('git:status', { worktreePath: repository.path, connectionId: 'ssh-1' })).toBe(
      GIT_ANSWER
    )
    expect(await call('git:status', {})).toBe(GIT_ANSWER)
    // A folder whose name only starts like the Lore project's is a different folder.
    expect(await call('git:status', { worktreePath: `${repository.path}-two` })).toBe(GIT_ANSWER)
    // A folder inside the Lore project is its own project if it is one; the git handler decides.
    expect(await call('git:status', { worktreePath: join(repository.path, 'tools') })).toBe(
      GIT_ANSWER
    )
  })
})
