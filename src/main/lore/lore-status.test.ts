import { afterEach, describe, expect, it } from 'vitest'
import {
  createLoreTestRepository,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'
import { readLoreStatus } from './lore-status'

afterEach(removeLoreTestRepositories)

describe('readLoreStatus', () => {
  it('reports the branch and revision of a clean repository', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    const committed = await repository.commitAll('first')

    expect(await readLoreStatus(repository.path)).toEqual({
      branchName: 'main',
      revision: committed.revision,
      revisionNumber: 1,
      files: []
    })
  })

  it('reports each changed file with its action and whether it is staged', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    repository.write('gone.txt', 'bye\n')
    repository.write('old-name.txt', 'moved\n')
    repository.write('staged.txt', 'before\n')
    await repository.commitAll('first')

    repository.write('a.txt', 'one\ntwo\n')
    repository.remove('gone.txt')
    await repository.move('old-name.txt', 'new-name.txt')
    repository.write('sub/new.txt', 'new\n')
    repository.write('staged.txt', 'after\n')
    await repository.stage(['staged.txt'])

    const status = await readLoreStatus(repository.path)

    expect(status.files).toEqual([
      { path: 'a.txt', action: 'modify', staged: false },
      { path: 'gone.txt', action: 'delete', staged: false },
      { path: 'new-name.txt', action: 'move', fromPath: 'old-name.txt', staged: false },
      { path: 'staged.txt', action: 'modify', staged: true },
      { path: 'sub/new.txt', action: 'add', staged: false }
    ])
  })
})
