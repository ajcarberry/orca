import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { Store } from '../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RpcRequest } from '../runtime/rpc/core'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { GIT_METHODS } from '../runtime/rpc/methods/source-control/git/git'
import type { LoreProcessClient } from './lore-process-client'
import {
  createLoreTestRepository,
  createSourceLoreProcessClient,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'

// Its runtime has no layout that binds the pane terminal.create starts, which only the window-owned path allows.
vi.mock('../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: false
}))
// The app forks the built Lore entry; here the same process runs from source.
const loreProcess = vi.hoisted((): { client: LoreProcessClient | null } => ({ client: null }))
vi.mock('./lore-process', () => ({ getLoreProcessClient: () => loreProcess.client }))

let sandbox: string
let store: Store
let worktree: string
let call: (method: string, params: RpcRequest['params']) => Promise<unknown>

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-lore-runtime-branches-')))
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  store.updateSettings({ experimentalLoreVcs: true })
  loreProcess.client = createSourceLoreProcessClient()
  const repository = await createLoreTestRepository()
  repository.write('a.txt', 'a\n')
  await repository.commitAll('first')
  const added = await addLocalRepoFromPath(store, repository.path)
  if ('error' in added) {
    throw new Error(added.error)
  }
  worktree = `id:${added.repo.id}::${added.repo.path}`
  const dispatcher = new RpcDispatcher({
    runtime: new OrcaRuntimeService(store),
    methods: [...GIT_METHODS]
  })
  call = (method, params) =>
    dispatcher.dispatch({ id: 'request', authToken: 'test', method, params })
})

afterEach(async () => {
  loreProcess.client?.dispose()
  await closeTestStores()
  await removeLoreTestRepositories()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

it('lists, creates and switches Lore branches through the runtime git methods', async () => {
  expect(await call('git.localBranches', { worktree })).toMatchObject({
    ok: true,
    result: { current: 'main', branches: ['main'] }
  })

  expect(
    await call('git.switchBranch', { worktree, target: { kind: 'new', name: 'feature' } })
  ).toMatchObject({ ok: true, result: { ok: true, branch: 'feature' } })
  expect(await call('git.localBranches', { worktree })).toMatchObject({
    ok: true,
    result: { current: 'feature', branches: ['feature', 'main'] }
  })

  expect(
    await call('git.switchBranch', { worktree, target: { kind: 'local', name: 'main' } })
  ).toMatchObject({ ok: true, result: { ok: true, branch: 'main' } })
  expect(await call('git.localBranches', { worktree })).toMatchObject({
    ok: true,
    result: { current: 'main', branches: ['feature', 'main'] }
  })
})

it('refuses a remote branch and every other runtime git request for a Lore project', async () => {
  expect(
    await call('git.switchBranch', { worktree, target: { kind: 'remote', name: 'origin/main' } })
  ).toMatchObject({
    ok: false,
    error: { message: 'Lore projects switch only between local branches' }
  })
  const refused = { ok: false, error: { message: 'Not supported for Lore projects' } }
  expect(await call('git.status', { worktree })).toMatchObject(refused)
  expect(await call('git.checkout', { worktree, branch: 'main' })).toMatchObject(refused)

  store.updateSettings({ experimentalLoreVcs: false })
  expect(await call('git.localBranches', { worktree })).toMatchObject(refused)
  expect(
    await call('git.switchBranch', { worktree, target: { kind: 'new', name: 'feature' } })
  ).toMatchObject(refused)
})
