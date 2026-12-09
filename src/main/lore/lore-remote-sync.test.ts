import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { commitLoreStaged } from './lore-commit'
import { pushLoreBranch, syncLoreRepository } from './lore-remote-sync'
import {
  createLoreTestRepository,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'
import {
  LORE_SERVER_BINARY,
  startLoreTestServer,
  type LoreTestServer
} from './lore-server.test-fixture'
import { stageLoreScope } from './lore-staging'
import { readLoreStatus } from './lore-status'

let server: LoreTestServer | undefined

afterEach(async () => {
  await server?.stop()
  server = undefined
  await removeLoreTestRepositories()
})

describe('Lore push and sync without a remote', () => {
  it('report that the repository has no remote', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')

    expect(await pushLoreBranch(repository.path)).toEqual({ outcome: 'no-remote' })
    expect(await syncLoreRepository(repository.path)).toEqual({ outcome: 'no-remote' })
  })
})

describe.skipIf(!LORE_SERVER_BINARY)('Lore push and sync against a local server', () => {
  it('carries a revision from one copy to another through the server', async () => {
    server = await startLoreTestServer()
    const url = server.repositoryUrl('round-trip')
    const first = await createLoreTestRepository({ url })
    first.write('a.txt', 'one\n')
    await first.commitAll('first')
    expect(await pushLoreBranch(first.path)).toEqual({ outcome: 'done', revisionNumber: 1 })

    const second = await createLoreTestRepository({ url, clone: true })
    expect(readFileSync(join(second.path, 'a.txt'), 'utf8')).toBe('one\n')

    first.write('a.txt', 'one\ntwo\n')
    const committed = await first.commitAll('second')
    expect(await pushLoreBranch(first.path)).toEqual({ outcome: 'done', revisionNumber: 2 })

    expect(await syncLoreRepository(second.path)).toEqual({ outcome: 'done', revisionNumber: 2 })
    expect(readFileSync(join(second.path, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
    expect((await readLoreStatus(second.path)).revision).toBe(committed.revision)
  })

  it('pushes a revision committed without asking the server, content included', async () => {
    server = await startLoreTestServer()
    const url = server.repositoryUrl('committed-locally')
    const first = await createLoreTestRepository({ url })
    first.write('a.txt', 'one\n')
    await stageLoreScope(first.path, 'all')
    await commitLoreStaged(first.path, 'first')

    expect(await pushLoreBranch(first.path)).toEqual({ outcome: 'done', revisionNumber: 1 })

    const second = await createLoreTestRepository({ url, clone: true })
    expect(readFileSync(join(second.path, 'a.txt'), 'utf8')).toBe('one\n')
  })

  it('reports a push or a sync with nothing new as done at the current revision', async () => {
    server = await startLoreTestServer()
    const repository = await createLoreTestRepository({ url: server.repositoryUrl('nothing-new') })
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')
    expect(await pushLoreBranch(repository.path)).toEqual({ outcome: 'done', revisionNumber: 1 })

    expect(await pushLoreBranch(repository.path)).toEqual({ outcome: 'done', revisionNumber: 1 })
    expect(await syncLoreRepository(repository.path)).toEqual({
      outcome: 'done',
      revisionNumber: 1
    })
  })
})
