import { afterEach, describe, expect, it } from 'vitest'
import { readLoreRemoteState } from './lore-remote-state'
import {
  createLoreTestRepository,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'
import {
  LORE_SERVER_BINARY,
  startLoreTestServer,
  type LoreTestServer
} from './lore-server.test-fixture'

let server: LoreTestServer | undefined

afterEach(async () => {
  await server?.stop()
  server = undefined
  await removeLoreTestRepositories()
})

describe('readLoreRemoteState', () => {
  it('reports a repository created without a remote as having none', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')

    expect(await readLoreRemoteState(repository.path)).toEqual({ state: 'none' })
  })
})

describe.skipIf(!LORE_SERVER_BINARY)('readLoreRemoteState against a local server', () => {
  it('reports in sync, ahead and behind as revisions move through the server', async () => {
    server = await startLoreTestServer()
    const url = server.repositoryUrl('remote-states')
    const first = await createLoreTestRepository({ url })
    first.write('a.txt', 'one\n')
    await first.commitAll('first')
    await first.push()
    const second = await createLoreTestRepository({ url, clone: true })

    expect(await readLoreRemoteState(first.path)).toEqual({
      state: 'tracked',
      localAhead: false,
      remoteAhead: false
    })

    first.write('a.txt', 'one\ntwo\n')
    await first.commitAll('second')
    expect(await readLoreRemoteState(first.path)).toEqual({
      state: 'tracked',
      localAhead: true,
      remoteAhead: false
    })

    await first.push()
    expect(await readLoreRemoteState(second.path)).toEqual({
      state: 'tracked',
      localAhead: false,
      remoteAhead: true
    })
  })

  it('reports not signed in when the server wants a login', async () => {
    server = await startLoreTestServer()
    const repository = await createLoreTestRepository({ url: server.repositoryUrl('sign-in') })
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')
    await repository.push()

    await server.restartRequiringSignIn()

    expect(await readLoreRemoteState(repository.path)).toEqual({ state: 'not-signed-in' })
  })
})
