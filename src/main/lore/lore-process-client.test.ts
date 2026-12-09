import { afterEach, describe, expect, it } from 'vitest'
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

// What a call that may wait on the server gets before its process is ended.
const REMOTE_STATE_DEADLINE_MS = 30_000

let lore: LoreProcessClient | undefined
let server: LoreTestServer | undefined

afterEach(async () => {
  lore?.dispose()
  lore = undefined
  await server?.stop()
  server = undefined
  await removeLoreTestRepositories()
})

describe('Lore process client', () => {
  it("carries a failed call back as Lore's own message", async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')
    lore = createSourceLoreProcessClient()

    await expect(lore.call('switchLoreBranch', repository.path, 'missing')).rejects.toMatchObject({
      message: 'branch not found: missing'
    })
  })
})

describe.skipIf(!LORE_SERVER_BINARY)('Lore process client when the server goes away', () => {
  // The hung call waits out its whole deadline before the process is killed.
  it(
    'gives up on a call that hangs, then answers from a new process that the server is unreachable',
    { timeout: 4 * REMOTE_STATE_DEADLINE_MS },
    async () => {
      server = await startLoreTestServer()
      const repository = await createLoreTestRepository({ url: server.repositoryUrl('goes-away') })
      repository.write('a.txt', 'one\n')
      await repository.commitAll('first')
      await repository.push()
      lore = createSourceLoreProcessClient()
      expect(await lore.call('readLoreRemoteState', repository.path)).toEqual({
        state: 'tracked',
        localAhead: false,
        remoteAhead: false
      })

      await server.stop()
      server = undefined
      // A process that already talked to the server waits minutes for it; the deadline ends that.
      await expect(lore.call('readLoreRemoteState', repository.path)).rejects.toMatchObject({
        message: `Lore did not answer within ${REMOTE_STATE_DEADLINE_MS}ms`
      })

      expect(await lore.call('readLoreRemoteState', repository.path)).toEqual({
        state: 'unreachable'
      })
    }
  )

  // The diff that needs the server waits out its whole deadline before the process is killed.
  it(
    'keeps answering from local state after the server is gone, and gives up on what only the server has',
    { timeout: 4 * REMOTE_STATE_DEADLINE_MS },
    async () => {
      server = await startLoreTestServer()
      const repository = await createLoreTestRepository({ url: server.repositoryUrl('local-work') })
      repository.write('a.txt', 'one\n')
      repository.write('b.txt', 'b\n')
      await repository.commitAll('first')
      await repository.push()
      repository.write('a.txt', 'one\ntwo\n')
      repository.write('b.txt', 'b\nedited\n')
      lore = createSourceLoreProcessClient()
      // The server holds what the fixture committed, so this diff is read from it.
      expect(await lore.call('readLoreFileDiff', repository.path, 'a.txt')).toEqual({
        kind: 'text',
        patch: '--- a.txt@1\n+++ a.txt\n@@ -1,0 +2 @@\n+two\n',
        originalContent: 'one\n',
        modifiedContent: 'one\ntwo\n'
      })

      await server.stop()
      server = undefined

      await lore.call('stageLorePaths', repository.path, ['a.txt'])
      expect(await lore.call('commitLoreStaged', repository.path, 'second')).toMatchObject({
        revisionNumber: 2
      })
      expect(await lore.call('readLoreStatus', repository.path)).toMatchObject({
        branchName: 'main',
        revisionNumber: 2,
        files: [{ path: 'b.txt', action: 'modify', staged: false }]
      })
      expect(
        (await lore.call('readLoreHistory', repository.path, 5)).map((revision) => revision.message)
      ).toEqual(['second', 'first'])
      await lore.call('createLoreBranch', repository.path, 'feature')
      expect(await lore.call('listLoreBranches', repository.path)).toEqual([
        { name: 'feature', current: true },
        { name: 'main', current: false }
      ])
      await lore.call('switchLoreBranch', repository.path, 'main')
      // What was committed without the server is on this machine, so its diff needs no server.
      repository.write('a.txt', 'one\ntwo\nthree\n')
      expect(await lore.call('readLoreFileDiff', repository.path, 'a.txt')).toEqual({
        kind: 'text',
        patch: '--- a.txt@2\n+++ a.txt\n@@ -2,0 +3 @@\n+three\n',
        originalContent: 'one\ntwo\n',
        modifiedContent: 'one\ntwo\nthree\n'
      })

      await expect(lore.call('readLoreFileDiff', repository.path, 'b.txt')).rejects.toMatchObject({
        message: `Lore did not answer within ${REMOTE_STATE_DEADLINE_MS}ms`
      })
      expect(await lore.call('readLoreStatus', repository.path)).toMatchObject({
        revisionNumber: 2
      })
    }
  )
})
