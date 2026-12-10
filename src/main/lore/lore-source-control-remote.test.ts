import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IpcHandleListener } from '../ipc/lazy-ipc-handle-group'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { Store } from '../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import type { LoreProcessClient } from './lore-process-client'
import {
  createLoreTestRepository,
  createSourceLoreProcessClient,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'
import {
  LORE_SERVER_BINARY,
  startLoreTestServer,
  type LoreTestServer
} from './lore-server.test-fixture'
import { withLoreSourceControl } from './lore-source-control'

let sandbox: string
let store: Store
let lore: LoreProcessClient
let server: LoreTestServer | undefined
let call: (channel: string, worktreePath: string) => Promise<unknown>

beforeEach(() => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-ipc-remote-')))
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  store.updateSettings({ experimentalLoreVcs: true })
  lore = createSourceLoreProcessClient()
  const handlers = new Map<string, IpcHandleListener>()
  const ipc = withLoreSourceControl(
    { handle: (channel, listener) => handlers.set(channel, listener) },
    { store, lore: () => lore }
  )
  for (const channel of ['git:status', 'git:upstreamStatus', 'git:push', 'git:pull']) {
    ipc.handle(channel, () => 'answered by the git handler')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers under test never read the IPC event.
  call = async (channel, worktreePath) => handlers.get(channel)?.({} as never, { worktreePath })
})

afterEach(async () => {
  lore.dispose()
  await server?.stop()
  server = undefined
  await closeTestStores()
  await removeLoreTestRepositories()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

function tracked(localAhead: boolean, remoteAhead: boolean): unknown {
  return {
    hasUpstream: true,
    ahead: 0,
    behind: 0,
    loreRemoteState: { state: 'tracked', localAhead, remoteAhead }
  }
}

describe.skipIf(!LORE_SERVER_BINARY)('Lore remote requests against a local server', () => {
  it('push, sync and report each side ahead without counts', async () => {
    server = await startLoreTestServer()
    const url = server.repositoryUrl('source-control')
    const first = await createLoreTestRepository({ url })
    first.write('a.txt', 'one\n')
    await first.commitAll('first')
    await first.push()
    const second = await createLoreTestRepository({ url, clone: true })
    for (const repository of [first, second]) {
      expect(await addLocalRepoFromPath(store, repository.path)).toMatchObject({
        repo: { kind: 'lore' }
      })
    }

    expect(await call('git:upstreamStatus', first.path)).toEqual(tracked(false, false))
    first.write('a.txt', 'one\ntwo\n')
    await first.commitAll('second')
    expect(await call('git:upstreamStatus', first.path)).toEqual(tracked(true, false))

    expect(await call('git:push', first.path)).toBeUndefined()
    expect(await call('git:upstreamStatus', first.path)).toEqual(tracked(false, false))
    expect(await call('git:upstreamStatus', second.path)).toEqual(tracked(false, true))

    expect(await call('git:pull', second.path)).toBeUndefined()
    expect(readFileSync(join(second.path, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
    expect(await call('git:upstreamStatus', second.path)).toEqual(tracked(false, false))
    expect(await call('git:status', second.path)).toMatchObject({
      lore: { branchName: 'main', revisionNumber: 2 }
    })
  })

  // The read waits out the remote state deadline before its process is killed.
  it(
    'report the server unreachable when the remote state gets no answer',
    { timeout: 120_000 },
    async () => {
      server = await startLoreTestServer()
      const repository = await createLoreTestRepository({ url: server.repositoryUrl('goes-away') })
      repository.write('a.txt', 'one\n')
      await repository.commitAll('first')
      await repository.push()
      await addLocalRepoFromPath(store, repository.path)
      expect(await call('git:upstreamStatus', repository.path)).toEqual(tracked(false, false))

      await server.stop()
      server = undefined

      expect(await call('git:upstreamStatus', repository.path)).toEqual({
        hasUpstream: true,
        ahead: 0,
        behind: 0,
        loreRemoteState: { state: 'unreachable' }
      })
    }
  )
})
