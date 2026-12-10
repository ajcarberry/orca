import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../shared/repository/repo-types'
import { createFolderWorkspace } from '../ipc/worktrees/create/folder-workspace-creation'
import type { IpcHandleListener } from '../ipc/lazy-ipc-handle-group'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { Store } from '../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { teardownFolderWorkspacePtys } from '../runtime/workspaces/removal/folder-workspace-pty-teardown'
import type * as FolderWorkspacePtyTeardown from '../runtime/workspaces/removal/folder-workspace-pty-teardown'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { GIT_METHODS } from '../runtime/rpc/methods/source-control/git/git'
import { listLoreBranches } from './lore-branches'
import { deleteLoreInstance } from './lore-instances'
import type { LoreProcessClient } from './lore-process-client'
import {
  createLoreTestRepository,
  createSourceLoreProcessClient,
  removeLoreTestRepositories,
  type LoreTestRepository
} from './lore-repository.test-fixture'
import { withLoreSourceControl } from './lore-source-control'
import { readLoreStatus } from './lore-status'

// Its runtime has no layout that binds the pane terminal.create starts, which only the window-owned path allows.
vi.mock('../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: false
}))
// The app forks the built Lore entry for each working copy; here one process runs from source.
const loreProcess = vi.hoisted((): { client: LoreProcessClient | null } => ({ client: null }))
// The real teardown, watched: a refused removal must not have stopped the workspace's sessions.
vi.mock('../runtime/workspaces/removal/folder-workspace-pty-teardown', async (importOriginal) => {
  const original = await importOriginal<typeof FolderWorkspacePtyTeardown>()
  return { teardownFolderWorkspacePtys: vi.fn(original.teardownFolderWorkspacePtys) }
})
vi.mock('./lore-process', () => ({
  getLoreProcessClient: () => loreProcess.client,
  dropLoreProcessClient: () => undefined
}))

let sandbox: string
let workspaceDir: string
let store: Store
let lore: LoreProcessClient
let runtime: OrcaRuntimeService
let repository: LoreTestRepository
let repo: Repo

beforeEach(async () => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-workspaces-')))
  workspaceDir = join(sandbox, 'workspaces')
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  store.updateSettings({ experimentalLoreVcs: true, workspaceDir })
  lore = createSourceLoreProcessClient()
  loreProcess.client = lore
  repository = await createLoreTestRepository({ sharedStore: true })
  repository.write('a.txt', 'a\n')
  await repository.commitAll('first')
  const added = await addLocalRepoFromPath(store, repository.path)
  if ('error' in added) {
    throw new Error(added.error)
  }
  repo = added.repo
  runtime = new OrcaRuntimeService(store)
})

afterEach(async () => {
  vi.restoreAllMocks()
  lore.dispose()
  await closeTestStores()
  await removeLoreTestRepositories()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

async function createWorkspace(
  name: string,
  extra?: { baseBranch?: string }
): Promise<{ id: string; path: string }> {
  const { worktree } = await runtime.createManagedWorktree({
    repoSelector: `id:${repo.id}`,
    name,
    ...extra
  })
  return { id: worktree.id, path: worktree.path }
}

function branchNames(): Promise<string[]> {
  return listLoreBranches(repository.path).then((branches) => branches.map(({ name }) => name))
}

describe('Lore workspaces through the runtime', () => {
  it('are a clean working copy under the workspace folder, on a branch named after them', async () => {
    repository.write('a.txt', 'a\nchanged in the project\n')

    const workspace = await createWorkspace('agent')

    expect(workspace.path).toBe(join(workspaceDir, 'agent'))
    const meta = store.getWorktreeMeta(workspace.id)
    expect(meta?.taskFolderRoot).toBe(workspace.path)
    expect(meta).not.toHaveProperty('taskFolderId')
    expect(meta).not.toHaveProperty('taskFolderMembers')
    expect(await readLoreStatus(workspace.path)).toMatchObject({
      branchName: 'agent',
      revisionNumber: 1,
      files: []
    })
    expect((await readLoreStatus(repository.path)).files).toHaveLength(1)
  })

  it('give a new branch to a workspace made again with the name of a removed one', async () => {
    const first = await createWorkspace('agent')
    await runtime.removeManagedWorktree(`id:${first.id}`)
    expect(existsSync(first.path)).toBe(false)

    const second = await createWorkspace('agent')

    expect(second.path).toBe(join(workspaceDir, 'agent-2'))
    expect(await readLoreStatus(second.path)).toMatchObject({ branchName: 'agent-2' })
    expect(await branchNames()).toEqual(['agent', 'agent-2', 'main'])
  })

  it('refuse a base branch', async () => {
    await expect(createWorkspace('agent', { baseBranch: 'main' })).rejects.toThrow(
      'A Lore workspace starts at the project’s current revision; it cannot take a base branch'
    )
    expect(existsSync(join(workspaceDir, 'agent'))).toBe(false)
  })

  it('leave no working copy behind when the workspace cannot be saved', async () => {
    vi.spyOn(store, 'setWorktreeMeta').mockImplementationOnce(() => {
      throw new Error('disk full')
    })

    await expect(createWorkspace('agent')).rejects.toThrow('disk full')

    expect(existsSync(join(workspaceDir, 'agent'))).toBe(false)
    expect(Object.values(store.getAllWorktreeMeta())).toEqual([])
  })

  it('refuse to remove a workspace with uncommitted changes unless forced', async () => {
    const workspace = await createWorkspace('agent')
    vi.mocked(teardownFolderWorkspacePtys).mockClear()
    writeFileSync(join(workspace.path, 'a.txt'), 'edited\n')
    writeFileSync(join(workspace.path, 'new.txt'), 'new\n')

    await expect(runtime.removeManagedWorktree(`id:${workspace.id}`)).rejects.toThrow(
      'This workspace has 2 uncommitted changes'
    )
    expect(store.getWorktreeMeta(workspace.id)?.taskFolderRoot).toBe(workspace.path)
    expect(existsSync(join(workspace.path, 'new.txt'))).toBe(true)

    rmSync(join(workspace.path, 'new.txt'))
    await expect(runtime.removeManagedWorktree(`id:${workspace.id}`)).rejects.toThrow(
      'This workspace has 1 uncommitted change'
    )
    expect(teardownFolderWorkspacePtys).not.toHaveBeenCalled()

    const removed = await runtime.removeManagedWorktree(`id:${workspace.id}`, {
      force: true,
      deleteBranch: true
    })

    expect(teardownFolderWorkspacePtys).toHaveBeenCalledTimes(1)
    expect(removed.warning).toBe('Lore cannot delete a branch, so this workspace’s branch is kept.')
    expect(existsSync(workspace.path)).toBe(false)
    expect(store.getWorktreeMeta(workspace.id)).toBeUndefined()
    expect(await branchNames()).toEqual(['agent', 'main'])
  })

  it('refuse a removal that was not forced when changes appear after the first check', async () => {
    const workspace = await createWorkspace('agent')
    const call = lore.call.bind(lore)
    let counted = 0
    const writeAfterFirstCount: LoreProcessClient['call'] = (operation, ...args) => {
      if (operation === 'countLoreInstanceChanges' && (counted += 1) === 2) {
        // An agent still running in the workspace wrote while it was being torn down.
        writeFileSync(join(workspace.path, 'late.txt'), 'late\n')
      }
      return call(operation, ...args)
    }
    vi.spyOn(lore, 'call').mockImplementation(writeAfterFirstCount)

    await expect(runtime.removeManagedWorktree(`id:${workspace.id}`)).rejects.toThrow(
      'This workspace has 1 uncommitted change'
    )

    expect(existsSync(join(workspace.path, 'late.txt'))).toBe(true)
    expect(store.getWorktreeMeta(workspace.id)?.taskFolderRoot).toBe(workspace.path)
  })

  it('keep the workspace when Lore fails to delete its working copy', async () => {
    const workspace = await createWorkspace('agent')
    const call = lore.call.bind(lore)
    const failToDelete: LoreProcessClient['call'] = (operation, ...args) =>
      operation === 'deleteLoreInstance'
        ? Promise.reject(new Error('Lore could not delete the folder'))
        : call(operation, ...args)
    vi.spyOn(lore, 'call').mockImplementation(failToDelete)

    await expect(
      runtime.removeManagedWorktree(`id:${workspace.id}`, { force: true })
    ).rejects.toThrow('Lore could not delete the folder')

    expect(store.getWorktreeMeta(workspace.id)?.taskFolderRoot).toBe(workspace.path)
    expect(existsSync(join(workspace.path, 'a.txt'))).toBe(true)
  })

  it('forget a workspace whose folder is no longer a Lore working copy, and leave the folder', async () => {
    const workspace = await createWorkspace('agent')
    await deleteLoreInstance(repository.path, workspace.path)
    mkdirSync(workspace.path)
    writeFileSync(join(workspace.path, 'keep.txt'), 'keep\n')

    await runtime.removeManagedWorktree(`id:${workspace.id}`)

    expect(store.getWorktreeMeta(workspace.id)).toBeUndefined()
    expect(existsSync(join(workspace.path, 'keep.txt'))).toBe(true)
  })

  it('remove a workspace whose folder was deleted by hand', async () => {
    const workspace = await createWorkspace('agent')
    rmSync(workspace.path, { recursive: true, force: true })

    await runtime.removeManagedWorktree(`id:${workspace.id}`)

    expect(store.getWorktreeMeta(workspace.id)).toBeUndefined()
  })

  it('are plain folder instances of the project while Lore is off', async () => {
    store.updateSettings({ experimentalLoreVcs: false })

    const workspace = await createWorkspace('agent')

    expect(workspace.path).toBe(repository.path)
    expect(store.getWorktreeMeta(workspace.id)).not.toHaveProperty('taskFolderRoot')
    expect(existsSync(join(workspaceDir, 'agent'))).toBe(false)
    expect(await branchNames()).toEqual(['main'])
  })

  it('are made the same way from the desktop', async () => {
    const { worktree } = await createFolderWorkspace({ repoId: repo.id, name: 'desk' }, repo, store)

    expect(worktree.path).toBe(join(workspaceDir, 'desk'))
    const meta = store.getWorktreeMeta(worktree.id)
    expect(meta?.taskFolderRoot).toBe(worktree.path)
    expect(meta).not.toHaveProperty('taskFolderMembers')
    expect(await readLoreStatus(worktree.path)).toMatchObject({ branchName: 'desk', files: [] })
  })
})

describe('Source Control in a Lore workspace', () => {
  it('runs Lore in the workspace, and never git', async () => {
    const workspace = await createWorkspace('agent')
    const handlers = new Map<string, IpcHandleListener>()
    const ipc = withLoreSourceControl(
      { handle: (channel, listener) => handlers.set(channel, listener) },
      { store, lore: () => lore }
    )
    for (const channel of ['git:status', 'git:stage', 'git:commit', 'git:history', 'git:blame']) {
      ipc.handle(channel, () => 'answered by the git handler')
    }
    const call = async (channel: string, args: Record<string, unknown>): Promise<unknown> => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers under test never read the IPC event.
      return handlers.get(channel)?.({} as never, args)
    }
    const worktreePath = workspace.path
    writeFileSync(join(worktreePath, 'work.txt'), 'work\n')

    expect(await call('git:status', { worktreePath })).toMatchObject({
      entries: [{ path: 'work.txt', status: 'untracked', area: 'untracked' }],
      lore: { branchName: 'agent', revisionNumber: 1 }
    })
    await call('git:stage', { worktreePath, filePath: 'work.txt' })
    expect(await call('git:commit', { worktreePath, message: 'in the workspace' })).toEqual({
      success: true
    })

    expect(await call('git:status', { worktreePath })).toMatchObject({
      entries: [],
      lore: { branchName: 'agent', revisionNumber: 2 }
    })
    expect(await call('git:history', { worktreePath, limit: 1 })).toMatchObject({
      items: [{ displayId: 'r2', subject: 'in the workspace' }]
    })
    expect(await call('git:status', { worktreePath: repository.path })).toMatchObject({
      entries: [],
      lore: { branchName: 'main', revisionNumber: 1 }
    })
    expect(existsSync(join(repository.path, 'work.txt'))).toBe(false)
    await expect(call('git:blame', { worktreePath, filePath: 'work.txt' })).rejects.toThrow(
      'Not supported for Lore projects'
    )
  })
})

describe('The loss warning before a Lore workspace is deleted', () => {
  it('counts the uncommitted changes the runtime answers for its folder', async () => {
    const dirty = await createWorkspace('dirty')
    const clean = await createWorkspace('clean')
    writeFileSync(join(dirty.path, 'a.txt'), 'edited\n')
    writeFileSync(join(dirty.path, 'new.txt'), 'new\n')
    const dispatcher = new RpcDispatcher({ runtime, methods: [...GIT_METHODS] })
    const atRisk = (worktreeId: string): Promise<unknown> =>
      dispatcher.dispatch({
        id: 'request',
        authToken: 'test',
        method: 'git.atRiskLocalFiles',
        params: { worktree: `id:${worktreeId}` }
      })

    expect(await atRisk(dirty.id)).toMatchObject({
      ok: true,
      result: { count: 2, samplePaths: ['a.txt', 'new.txt'], complete: true }
    })
    expect(await atRisk(clean.id)).toMatchObject({
      ok: true,
      result: { count: 0, samplePaths: [], complete: true }
    })
  })
})
