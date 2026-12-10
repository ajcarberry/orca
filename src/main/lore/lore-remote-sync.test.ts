import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { commitLoreStaged } from './lore-commit'
import { readLoreFileDiff } from './lore-file-diff'
import { pushLoreBranch, syncLoreRepository } from './lore-remote-sync'
import {
  createLoreTestRepository,
  removeLoreTestRepositories,
  type LoreTestRepository
} from './lore-repository.test-fixture'
import {
  LORE_SERVER_BINARY,
  startLoreTestServer,
  type LoreTestServer
} from './lore-server.test-fixture'
import { stageLorePaths, stageLoreScope } from './lore-staging'
import { readLoreStatus } from './lore-status'

let server: LoreTestServer | undefined

afterEach(async () => {
  await server?.stop()
  server = undefined
  await removeLoreTestRepositories()
})

/** Two copies of one repository, the first just synced to a revision the second made. */
async function copiesAfterSync(
  name: string
): Promise<{ first: LoreTestRepository; second: LoreTestRepository }> {
  server = await startLoreTestServer()
  const url = server.repositoryUrl(name)
  const first = await createLoreTestRepository({ url })
  first.write('src/a.txt', 'one\n')
  await first.commitAll('first')
  await first.push()
  const second = await createLoreTestRepository({ url, clone: true })
  second.write('b.txt', 'two\n')
  await second.commitAll('second')
  await second.push()
  await syncLoreRepository(first.path)
  return { first, second }
}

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

  it('diffs a file after a sync', async () => {
    const { first } = await copiesAfterSync('diff-after-sync')
    first.write('src/a.txt', 'one\ntwo\n')

    expect(await readLoreFileDiff(first.path, join('src', 'a.txt'))).toMatchObject({
      kind: 'text',
      originalContent: 'one\n',
      modifiedContent: 'one\ntwo\n'
    })
  })

  it('stages a new file in an existing folder after a sync', async () => {
    const { first } = await copiesAfterSync('stage-after-sync')
    first.write('src/new.txt', 'new\n')

    await stageLorePaths(first.path, [join('src', 'new.txt')])

    expect((await readLoreStatus(first.path)).files).toEqual([
      { path: join('src', 'new.txt'), action: 'add', staged: true }
    ])
  })

  it('commits after a sync, and the revision reaches the other copy', async () => {
    const { first, second } = await copiesAfterSync('commit-after-sync')
    first.write('src/a.txt', 'one\ntwo\n')
    await stageLoreScope(first.path, 'all')

    expect((await commitLoreStaged(first.path, 'third')).revisionNumber).toBe(3)

    expect(await pushLoreBranch(first.path)).toEqual({ outcome: 'done', revisionNumber: 3 })
    expect(await syncLoreRepository(second.path)).toEqual({ outcome: 'done', revisionNumber: 3 })
    expect(readFileSync(join(second.path, 'src', 'a.txt'), 'utf8')).toBe('one\ntwo\n')
  })
})
