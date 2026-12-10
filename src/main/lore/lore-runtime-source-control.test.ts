import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { Store } from '../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RpcFailure, RpcRequest, RpcResponse } from '../runtime/rpc/core'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { GIT_METHODS } from '../runtime/rpc/methods/source-control/git/git'
import type { LoreProcessClient } from './lore-process-client'
import {
  createLoreTestRepository,
  createSourceLoreProcessClient,
  removeLoreTestRepositories,
  type LoreTestRepository
} from './lore-repository.test-fixture'
import {
  LORE_SERVER_BINARY,
  startLoreTestServer,
  type LoreTestServer
} from './lore-server.test-fixture'

// Its runtime has no layout that binds the pane terminal.create starts, which only the window-owned path allows.
vi.mock('../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: false
}))
// The app forks the built Lore entry for each working copy; here one process runs from source.
const loreProcess = vi.hoisted((): { client: LoreProcessClient | null } => ({ client: null }))
vi.mock('./lore-process', () => ({
  getLoreProcessClient: () => loreProcess.client,
  dropLoreProcessClient: () => undefined
}))

let sandbox: string
let store: Store
let runtime: OrcaRuntimeService
let dispatcher: RpcDispatcher
let server: LoreTestServer | undefined

// A mutation's reply, as its git handler answers; a phone reply must carry a result.
const DONE = { ok: true, result: { ok: true } }
const REFUSED = { ok: false, error: { message: 'Not supported for Lore projects' } }
const TURNED_OFF = { ok: false, error: { message: 'Lore support is turned off in Settings' } }

beforeEach(() => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-runtime-sc-')))
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  store.updateSettings({ experimentalLoreVcs: true, workspaceDir: join(sandbox, 'workspaces') })
  loreProcess.client = createSourceLoreProcessClient()
  runtime = new OrcaRuntimeService(store)
  dispatcher = new RpcDispatcher({ runtime, methods: [...GIT_METHODS] })
})

afterEach(async () => {
  loreProcess.client?.dispose()
  await server?.stop()
  server = undefined
  await closeTestStores()
  await removeLoreTestRepositories()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

type Reply = { ok: true; result: unknown } | { ok: false; error: RpcFailure['error'] }

// The reply without its envelope, so a whole answer can be compared.
function reply(response: RpcResponse): Reply {
  return response.ok ? { ok: true, result: response.result } : { ok: false, error: response.error }
}

/** A request as the paired phone's socket sends it. */
async function phone(method: string, params: RpcRequest['params']): Promise<Reply> {
  return reply(
    await dispatcher.dispatch(
      { id: 'phone-request', authToken: 'test', method, params },
      {
        callerScope: { kind: 'mobile', delegated: false },
        clientKind: 'mobile',
        pairedDeviceId: 'phone-1',
        caller: { kind: 'paired-device', deviceId: 'phone-1' }
      }
    )
  )
}

/** A request from this host's owner: the desktop's own runtime client or the CLI. */
async function owner(method: string, params: RpcRequest['params']): Promise<Reply> {
  return reply(
    await dispatcher.dispatch({ id: 'owner-request', authToken: 'test', method, params })
  )
}

async function addProject(repository: LoreTestRepository): Promise<{ id: string; root: string }> {
  const added = await addLocalRepoFromPath(store, repository.path)
  if ('error' in added) {
    throw new Error(added.error)
  }
  return { id: added.repo.id, root: `id:${added.repo.id}::${added.repo.path}` }
}

async function committedProject(): Promise<{
  repository: LoreTestRepository
  repoId: string
  worktree: string
}> {
  const repository = await createLoreTestRepository({ sharedStore: true })
  repository.write('a.txt', 'a\n')
  await repository.commitAll('first')
  const { id, root } = await addProject(repository)
  return { repository, repoId: id, worktree: root }
}

async function createWorkspace(
  repoId: string,
  name: string
): Promise<{ id: string; path: string }> {
  const { worktree } = await runtime.createManagedWorktree({ repoSelector: `id:${repoId}`, name })
  return { id: `id:${worktree.id}`, path: worktree.path }
}

function answer(result: unknown): Reply {
  return { ok: true, result }
}

describe('Runtime git requests for a Lore project, from the phone', () => {
  it('answer status, diff, staging, discard, commit and history from Lore', async () => {
    const { repository, worktree } = await committedProject()
    repository.write('a.txt', 'a\nb\n')
    repository.write('new.txt', 'new\n')
    const modified = { path: 'a.txt', status: 'modified', area: 'unstaged' }
    const untracked = { path: 'new.txt', status: 'untracked', area: 'untracked' }
    const status = (entries: unknown[], revisionNumber = 1): Reply =>
      answer({
        entries,
        conflictOperation: 'unknown',
        lore: { branchName: 'main', revisionNumber }
      })

    expect(await phone('git.status', { worktree })).toEqual(status([modified, untracked]))
    expect(await phone('git.diff', { worktree, filePath: 'a.txt', staged: false })).toEqual(
      answer({
        kind: 'text',
        originalContent: 'a\n',
        modifiedContent: 'a\nb\n',
        originalIsBinary: false,
        modifiedIsBinary: false
      })
    )

    expect(await phone('git.stage', { worktree, filePath: 'a.txt' })).toEqual(DONE)
    expect(await phone('git.status', { worktree })).toEqual(
      status([{ ...modified, area: 'staged' }, untracked])
    )
    expect(await phone('git.unstage', { worktree, filePath: 'a.txt' })).toEqual(DONE)
    expect(await phone('git.status', { worktree })).toEqual(status([modified, untracked]))

    const filePaths = ['a.txt', 'new.txt']
    expect(await phone('git.bulkStage', { worktree, filePaths })).toEqual(DONE)
    const added = { path: 'new.txt', status: 'added', area: 'staged' }
    expect(await phone('git.status', { worktree })).toEqual(
      status([{ ...modified, area: 'staged' }, added])
    )
    expect(await phone('git.bulkUnstage', { worktree, filePaths })).toEqual(DONE)
    expect(await phone('git.status', { worktree })).toEqual(status([modified, untracked]))

    expect(await phone('git.discard', { worktree, filePath: 'a.txt' })).toEqual(DONE)
    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('a\n')
    expect(await phone('git.bulkStage', { worktree, filePaths: [], scope: 'all' })).toEqual(DONE)
    expect(await phone('git.status', { worktree })).toEqual(status([added]))

    expect(await phone('git.commit', { worktree, message: 'second' })).toEqual(
      answer({ success: true })
    )
    expect(await phone('git.status', { worktree })).toEqual(status([], 2))
    expect(await repository.latestRevision()).toEqual({ revisionNumber: 2, message: 'second' })
    // Lore pages from the newest revision, so a skip the phone sends is not applied.
    expect(await phone('git.history', { worktree, limit: 1, skip: 5 })).toMatchObject(
      answer({
        items: [
          { displayId: 'r2', subject: 'second', message: 'second', parentIds: [expect.any(String)] }
        ],
        hasIncomingChanges: false,
        hasOutgoingChanges: false,
        hasMore: true,
        limit: 1
      })
    )
  })

  it('keep a phone diff within the reply budget, as git diffs are', async () => {
    const { repository, worktree } = await committedProject()
    repository.write('big.txt', 'x'.repeat(3 * 1024 * 1024))
    await repository.commitAll('big')
    repository.write('big.txt', 'y'.repeat(3 * 1024 * 1024))
    const params = { worktree, filePath: 'big.txt', staged: false }

    expect(await phone('git.diff', params)).toMatchObject({
      ok: false,
      error: { code: 'diff_too_large' }
    })
    expect(await owner('git.diff', params)).toMatchObject(answer({ kind: 'text' }))
  })

  it('answer the remote state, the loss warning and the branch requests', async () => {
    const { repository, worktree } = await committedProject()

    expect(await phone('git.upstreamStatus', { worktree })).toEqual(
      answer({ hasUpstream: false, ahead: 0, behind: 0, loreRemoteState: { state: 'none' } })
    )
    repository.write('a.txt', 'edited\n')
    repository.write('new.txt', 'new\n')
    expect(await phone('git.atRiskLocalFiles', { worktree })).toEqual(
      answer({
        count: 2,
        samplePaths: ['a.txt', 'new.txt'],
        paths: ['a.txt', 'new.txt'],
        complete: true
      })
    )

    expect(await phone('git.localBranches', { worktree })).toEqual(
      answer({ current: 'main', branches: ['main'] })
    )
    // The desktop's branch picker; the phone switches with git.checkout.
    expect(
      await owner('git.switchBranch', { worktree, target: { kind: 'new', name: 'feature' } })
    ).toEqual(answer({ ok: true, branch: 'feature' }))
    expect(await phone('git.localBranches', { worktree })).toEqual(
      answer({ current: 'feature', branches: ['feature', 'main'] })
    )
    expect(await phone('git.checkout', { worktree, branch: 'main' })).toEqual(
      answer({ ok: true, branch: 'main' })
    )
    expect(await phone('git.localBranches', { worktree })).toEqual(
      answer({ current: 'main', branches: ['feature', 'main'] })
    )
    expect(
      await owner('git.switchBranch', { worktree, target: { kind: 'local', name: 'feature' } })
    ).toEqual(answer({ ok: true, branch: 'feature' }))
    expect(await phone('git.localBranches', { worktree })).toEqual(
      answer({ current: 'feature', branches: ['feature', 'main'] })
    )

    expect(
      await phone('git.checkout', { worktree, branch: 'a'.repeat(40), detached: true })
    ).toMatchObject({
      ok: false,
      error: { message: 'Lore projects switch only between branches, never to a detached revision' }
    })
    expect(
      await owner('git.switchBranch', { worktree, target: { kind: 'remote', name: 'origin/main' } })
    ).toMatchObject({
      ok: false,
      error: { message: 'Lore projects switch only between local branches' }
    })
  })

  it('answer the file explorer that nothing is ignored, at the project root and in a workspace', async () => {
    const { repoId, worktree: root } = await committedProject()
    const workspace = await createWorkspace(repoId, 'agent')

    for (const worktree of [root, workspace.id]) {
      expect(await phone('git.checkIgnored', { worktree, paths: ['a.txt', 'build'] })).toEqual(
        answer([])
      )
    }
  })

  it('refuse a force push, a publish and a push target', async () => {
    const { worktree } = await committedProject()
    const refused = {
      ok: false,
      error: { message: 'Lore pushes only the current branch, to its own remote' }
    }

    expect(await phone('git.push', { worktree, forceWithLease: true })).toMatchObject(refused)
    expect(await phone('git.push', { worktree, publish: true })).toMatchObject(refused)
    expect(
      await phone('git.push', {
        worktree,
        pushTarget: { remoteName: 'origin', branchName: 'main' }
      })
    ).toMatchObject(refused)
  })

  it('answer in a workspace from its own working copy, on its own branch', async () => {
    const { repository, repoId, worktree: root } = await committedProject()
    const workspace = await createWorkspace(repoId, 'agent')
    writeFileSync(join(workspace.path, 'work.txt'), 'work\n')
    const worktree = workspace.id

    expect(await phone('git.status', { worktree })).toEqual(
      answer({
        entries: [{ path: 'work.txt', status: 'untracked', area: 'untracked' }],
        conflictOperation: 'unknown',
        lore: { branchName: 'agent', revisionNumber: 1 }
      })
    )
    expect(await phone('git.stage', { worktree, filePath: 'work.txt' })).toEqual(DONE)
    expect(await phone('git.commit', { worktree, message: 'in the workspace' })).toEqual(
      answer({ success: true })
    )

    expect(await phone('git.status', { worktree })).toMatchObject(
      answer({ entries: [], lore: { branchName: 'agent', revisionNumber: 2 } })
    )
    expect(await phone('git.status', { worktree: root })).toMatchObject(
      answer({ entries: [], lore: { branchName: 'main', revisionNumber: 1 } })
    )
    expect(await repository.latestRevision()).toEqual({ revisionNumber: 1, message: 'first' })
  })

  it('refuse every other git request, at the project root and in a workspace', async () => {
    const { repoId, worktree: root } = await committedProject()
    const workspace = await createWorkspace(repoId, 'agent')

    for (const worktree of [root, workspace.id]) {
      expect(await phone('git.fetch', { worktree })).toMatchObject(REFUSED)
      expect(await phone('git.branchCompare', { worktree, baseRef: 'main' })).toMatchObject(REFUSED)
      expect(await owner('git.blame', { worktree, filePath: 'a.txt' })).toMatchObject(REFUSED)
    }
  })

  it('leave the requests for a project that is not Lore to git', async () => {
    await committedProject()
    const folder = join(sandbox, 'notes')
    mkdirSync(folder)
    const added = await addLocalRepoFromPath(store, folder, 'folder')
    if ('error' in added) {
      throw new Error(added.error)
    }
    const worktree = `id:${added.repo.id}::${added.repo.path}`

    expect(await phone('git.status', { worktree })).toMatchObject({ ok: true })
    expect(await phone('git.status', { worktree })).not.toHaveProperty('result.lore')
  })

  it('refuse every request while Lore is off, saying so, at the project root and in a workspace', async () => {
    const { repoId, worktree: root } = await committedProject()
    const workspace = await createWorkspace(repoId, 'agent')
    store.updateSettings({ experimentalLoreVcs: false })
    const requests: [string, Record<string, unknown>][] = [
      ['git.status', {}],
      ['git.stage', { filePath: 'a.txt' }],
      ['git.commit', { message: 'off' }],
      ['git.atRiskLocalFiles', {}],
      ['git.localBranches', {}],
      ['git.checkout', { branch: 'main' }],
      ['git.push', {}],
      ['git.fetch', {}]
    ]

    for (const worktree of [root, workspace.id]) {
      for (const [method, params] of requests) {
        expect(await phone(method, { worktree, ...params })).toMatchObject(TURNED_OFF)
      }
      expect(
        await owner('git.switchBranch', { worktree, target: { kind: 'new', name: 'feature' } })
      ).toMatchObject(TURNED_OFF)
    }
  })
})

function tracked(localAhead: boolean, remoteAhead: boolean): Reply {
  return answer({
    hasUpstream: true,
    ahead: 0,
    behind: 0,
    loreRemoteState: { state: 'tracked', localAhead, remoteAhead }
  })
}

describe.skipIf(!LORE_SERVER_BINARY)('Phone push and sync of a Lore project', () => {
  it('carry a revision from one copy to another through the server', async () => {
    server = await startLoreTestServer()
    const url = server.repositoryUrl('phone-round-trip')
    const first = await createLoreTestRepository({ url })
    first.write('a.txt', 'one\n')
    await first.commitAll('first')
    await first.push()
    const second = await createLoreTestRepository({ url, clone: true })
    const pushing = (await addProject(first)).root
    const syncing = (await addProject(second)).root

    first.write('a.txt', 'one\ntwo\n')
    expect(
      await phone('git.bulkStage', { worktree: pushing, filePaths: [], scope: 'all' })
    ).toEqual(DONE)
    expect(await phone('git.commit', { worktree: pushing, message: 'second' })).toEqual(
      answer({ success: true })
    )
    expect(await phone('git.upstreamStatus', { worktree: pushing })).toEqual(tracked(true, false))

    expect(await phone('git.push', { worktree: pushing })).toEqual(DONE)
    expect(await phone('git.upstreamStatus', { worktree: pushing })).toEqual(tracked(false, false))
    expect(await phone('git.upstreamStatus', { worktree: syncing })).toEqual(tracked(false, true))

    expect(await phone('git.pull', { worktree: syncing })).toEqual(DONE)
    expect(readFileSync(join(second.path, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
    expect(await phone('git.status', { worktree: syncing })).toMatchObject(
      answer({ entries: [], lore: { branchName: 'main', revisionNumber: 2 } })
    )
    expect(await second.latestRevision()).toEqual({ revisionNumber: 2, message: 'second' })
  })
})
