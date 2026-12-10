import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { Store } from '../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RpcRequest } from '../runtime/rpc/core'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { GIT_STATUS_METHODS } from '../runtime/rpc/methods/source-control/git/git-status-methods'

// Its runtime has no layout that binds the pane terminal.create starts, which only the window-owned path allows.
vi.mock('../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: false
}))

let sandbox: string
let store: Store
let call: (method: string, params: RpcRequest['params']) => Promise<unknown>

async function addProject(name: string, marker?: '.lore'): Promise<string> {
  const folder = join(sandbox, name)
  await mkdir(marker ? join(folder, marker) : folder, { recursive: true })
  const added = await addLocalRepoFromPath(store, folder, 'folder')
  if ('error' in added) {
    throw new Error(added.error)
  }
  return `id:${added.repo.id}::${added.repo.path}`
}

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-lore-runtime-git-')))
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  store.updateSettings({ experimentalLoreVcs: true })
  const dispatcher = new RpcDispatcher({
    runtime: new OrcaRuntimeService(store),
    methods: [...GIT_STATUS_METHODS]
  })
  call = (method, params) =>
    dispatcher.dispatch({ id: 'request', authToken: 'test', method, params })
})

afterEach(async () => {
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

it('refuses runtime git requests for a Lore project, with Lore on or off', async () => {
  const worktree = await addProject('game', '.lore')
  const refused = { ok: false, error: { message: 'Not supported for Lore projects' } }

  // git.status builds a git provider; git.atRiskLocalFiles goes straight to the route helper.
  // While Lore is on, Lore answers git.atRiskLocalFiles (lore-workspaces.test.ts).
  expect(await call('git.status', { worktree })).toMatchObject(refused)

  store.updateSettings({ experimentalLoreVcs: false })
  expect(await call('git.status', { worktree })).toMatchObject(refused)
  expect(await call('git.atRiskLocalFiles', { worktree })).toMatchObject(refused)
})

it('leaves runtime git requests for a plain folder project as they were', async () => {
  const worktree = await addProject('notes')

  expect(await call('git.status', { worktree })).toMatchObject({ ok: true })
})
