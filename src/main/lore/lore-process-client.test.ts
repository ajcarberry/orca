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

// What a call that only asks the server gets before its process is ended.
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
})
