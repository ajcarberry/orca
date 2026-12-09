import { afterEach, describe, expect, it } from 'vitest'
import { commitLoreStaged } from './lore-commit'
import {
  createLoreTestRepository,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'
import { readLoreStatus } from './lore-status'

afterEach(removeLoreTestRepositories)

describe('commitLoreStaged', () => {
  it('turns the staged changes into a new revision carrying the message', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    repository.write('b.txt', 'b\n')
    await repository.commitAll('first')
    repository.write('a.txt', 'a\nedited\n')
    repository.write('b.txt', 'b\nedited\n')
    await repository.stage(['a.txt'])

    const committed = await commitLoreStaged(repository.path, 'second')

    expect(committed.revisionNumber).toBe(2)
    expect(await repository.latestRevision()).toEqual({ revisionNumber: 2, message: 'second' })
    const status = await readLoreStatus(repository.path)
    expect(status.revision).toBe(committed.revision)
    expect(status.files).toEqual([{ path: 'b.txt', action: 'modify', staged: false }])
  })

  it('refuses to commit when nothing is staged and makes no revision', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    await repository.commitAll('first')
    repository.write('a.txt', 'a\nedited\n')

    await expect(commitLoreStaged(repository.path, 'empty')).rejects.toThrow('Nothing is staged')

    expect(await repository.latestRevision()).toEqual({ revisionNumber: 1, message: 'first' })
  })

  it('refuses to commit in a repository with no revisions when nothing is staged', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')

    await expect(commitLoreStaged(repository.path, 'empty')).rejects.toThrow('Nothing is staged')

    expect((await readLoreStatus(repository.path)).revisionNumber).toBe(0)
  })
})
