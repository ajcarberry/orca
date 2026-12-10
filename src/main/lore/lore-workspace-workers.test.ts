// Orchestration workers in a Lore project, through the real worker start, runtime create and Lore.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Repo } from '../../shared/repository/repo-types'
import type { RuntimeTerminalShow } from '../../shared/terminal/runtime/runtime-terminal-contracts'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { Store } from '../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import {
  coordinatorPaneKey,
  createWorkerReleaseFixture,
  isStartReceipt
} from '../runtime/rpc/methods/orchestration/worker/release/worker-release.test-fixture'
import type { LoreProcessClient } from './lore-process-client'
import {
  createLoreTestRepository,
  createSourceLoreProcessClient,
  removeLoreTestRepositories,
  type LoreTestRepository
} from './lore-repository.test-fixture'
import { readLoreStatus } from './lore-status'

// The app forks the built Lore entry for each working copy; here one process runs from source.
const loreProcess = vi.hoisted((): { client: LoreProcessClient | null } => ({ client: null }))
vi.mock('./lore-process', () => ({
  getLoreProcessClient: () => loreProcess.client,
  dropLoreProcessClient: () => undefined
}))

const run = promisify(execFile)

let sandbox: string
let workspaceDir: string
let store: Store
let repository: LoreTestRepository
let repo: Repo
let fixture: ReturnType<typeof createWorkerReleaseFixture>

async function addProject(path: string, kind?: 'folder'): Promise<Repo> {
  const added = await addLocalRepoFromPath(store, path, kind)
  if ('error' in added) {
    throw new Error(added.error)
  }
  return added.repo
}

/**
 * No PTY host runs in this process. A terminal starts where the runtime's terminal create would
 * start it, and a local command in place of the agent writes `<handle>.txt` there.
 */
function runWorkersAsLocalCommands(coordinatorWorkspaceId: () => string): Map<string, string> {
  const { runtime } = fixture
  const workspaceOfTerminal = new Map<string, string>()
  let started = 0
  // A host that can start terminals; each one starts through the terminal create below.
  runtime.setPtyController({
    spawn: () => Promise.reject(new Error('unexpected spawn')),
    write: () => false,
    kill: () => false,
    getForegroundProcess: async () => null
  })
  vi.mocked(runtime.createTerminal).mockImplementation(async (selector) => {
    const workspace = await runtime.resolveTerminalWorkspaceLaunchScope(selector ?? '')
    const cwd = runtime.resolveWorkspaceTerminalStartupCwd(workspace) ?? workspace.path
    started += 1
    const handle = `term_worker_${started}`
    await run(process.execPath, ['-e', `require('fs').writeFileSync('${handle}.txt', 'done\\n')`], {
      cwd
    })
    workspaceOfTerminal.set(handle, workspace.id)
    return { handle, worktreeId: workspace.id, title: 'worker' }
  })
  vi.mocked(runtime.showTerminal).mockImplementation(
    async (handle): Promise<RuntimeTerminalShow> => ({
      handle,
      ptyId: null,
      worktreeId: workspaceOfTerminal.get(handle) ?? coordinatorWorkspaceId(),
      worktreePath: '',
      branch: '',
      tabId: '',
      leafId: '',
      title: 'worker',
      connected: true,
      writable: true,
      lastOutputAt: null,
      preview: '',
      paneRuntimeId: 0,
      rendererGraphEpoch: 0
    })
  )
  const workerNumber = (handle: string): string | undefined =>
    /^term_worker_(\d+)$/.exec(handle)?.[1]?.padStart(12, '0')
  vi.mocked(runtime.getTerminalPaneKey).mockImplementation((handle) => {
    const number = workerNumber(handle)
    return handle === 'term_coord'
      ? coordinatorPaneKey
      : number
        ? `tab_worker:bbbbbbbb-bbbb-4bbb-8bbb-${number}`
        : null
  })
  vi.mocked(runtime.getTerminalProcessIncarnation).mockImplementation((handle) => {
    const number = workerNumber(handle)
    return number ? `pty-worker:11111111-1111-4111-8111-${number}` : null
  })
  vi.mocked(runtime.getOrchestrationDispatchAuthority).mockImplementation((handle) => {
    const paneKey = runtime.getTerminalPaneKey(handle)
    const processIncarnation = runtime.getTerminalProcessIncarnation(handle)
    return paneKey && processIncarnation
      ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker start reads only these authority fields.
        ({
          terminalHandle: handle,
          paneKey,
          processIncarnation,
          hostScope: { kind: 'local', hostId: 'local' }
        } as never)
      : null
  })
  return workspaceOfTerminal
}

async function startNewChildWorker(name: string): Promise<{ dispatchId: string; state: string }> {
  const task = fixture.db.createTask({ spec: `work as ${name}`, runId: fixture.activeRunId })
  const started = await fixture.call('orchestration.workerStart', {
    task: task.id,
    from: 'term_coord',
    worktree: 'new-child',
    name,
    agent: 'codex'
  })
  if (!isStartReceipt(started)) {
    throw new Error(`expected a worker start receipt, got ${JSON.stringify(started)}`)
  }
  return started
}

beforeEach(async () => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-workers-')))
  workspaceDir = join(sandbox, 'workspaces')
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  store.updateSettings({ experimentalLoreVcs: true, workspaceDir })
  loreProcess.client = createSourceLoreProcessClient()
  repository = await createLoreTestRepository({ sharedStore: true })
  repository.write('a.txt', 'a\n')
  await repository.commitAll('first')
  repo = await addProject(repository.path)
  fixture = createWorkerReleaseFixture(store)
})

afterEach(async () => {
  vi.restoreAllMocks()
  fixture.db.close()
  loreProcess.client?.dispose()
  await closeTestStores()
  await removeLoreTestRepositories()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('gives each new-child worker its own Lore working copy, linked to the coordinator’s workspace', async () => {
  const projectRoot = getRepoMainWorktreeId(repo)
  const terminals = runWorkersAsLocalCommands(() => projectRoot)

  const first = await startNewChildWorker('first')
  const second = await startNewChildWorker('second')

  expect([first.state, second.state]).toEqual(['ready', 'ready'])
  const workspaces = [first, second].map(({ dispatchId }) => {
    const worktreeId = fixture.db.getWorkerDispatch(dispatchId)?.worktree_id ?? ''
    return { worktreeId, meta: store.getWorktreeMeta(worktreeId) }
  })
  expect(workspaces.map(({ meta }) => meta?.taskFolderRoot)).toEqual([
    join(workspaceDir, 'first'),
    join(workspaceDir, 'second')
  ])
  expect([...terminals.values()]).toEqual(workspaces.map(({ worktreeId }) => worktreeId))
  for (const { worktreeId, meta } of workspaces) {
    expect(store.getWorktreeLineage(worktreeId)).toMatchObject({
      worktreeId,
      worktreeInstanceId: meta?.instanceId,
      parentWorktreeId: projectRoot,
      origin: 'orchestration'
    })
  }
  expect(await readLoreStatus(join(workspaceDir, 'first'))).toMatchObject({
    branchName: 'first',
    files: [{ path: 'term_worker_1.txt', action: 'add' }]
  })
  expect(await readLoreStatus(join(workspaceDir, 'second'))).toMatchObject({
    branchName: 'second',
    files: [{ path: 'term_worker_2.txt', action: 'add' }]
  })
  expect(readdirSync(repository.path).filter((file) => file.endsWith('.txt'))).toEqual(['a.txt'])
  expect((await readLoreStatus(repository.path)).files).toEqual([])
})

it('still refuses a new-child worker in a plain folder project', async () => {
  const folder = join(sandbox, 'notes')
  mkdirSync(folder)
  const notes = await addProject(folder, 'folder')
  runWorkersAsLocalCommands(() => getRepoMainWorktreeId(notes))

  await expect(startNewChildWorker('first')).rejects.toThrow(
    'Folder projects cannot create orchestration worktrees; use current or an exact existing folder workspace.'
  )
  expect(existsSync(join(workspaceDir, 'first'))).toBe(false)
})
