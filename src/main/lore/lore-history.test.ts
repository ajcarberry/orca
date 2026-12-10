import { afterEach, describe, expect, it } from 'vitest'
import { readLoreHistory } from './lore-history'
import {
  createLoreTestRepository,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'

afterEach(removeLoreTestRepositories)

describe('readLoreHistory', () => {
  it('lists revisions newest first with number, parent, message and time', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', '1\n')
    const first = await repository.commitAll('first')
    repository.write('a.txt', '2\n')
    const second = await repository.commitAll('second')
    repository.write('a.txt', '3\n')
    const third = await repository.commitAll('third')

    const history = await readLoreHistory(repository.path, 10)

    expect(history.map(({ timestamp: _timestamp, ...revision }) => revision)).toEqual([
      { revision: third.revision, revisionNumber: 3, parent: second.revision, message: 'third' },
      { revision: second.revision, revisionNumber: 2, parent: first.revision, message: 'second' },
      // The first revision's parent is the repository's empty root, which counts as none.
      { revision: first.revision, revisionNumber: 1, parent: null, message: 'first' }
    ])
    // Epoch milliseconds: later than 2020 and not earlier than the revision before.
    const [thirdAt, secondAt, firstAt] = history.map((revision) => revision.timestamp)
    expect(firstAt).toBeGreaterThan(1_577_836_800_000)
    expect(secondAt).toBeGreaterThanOrEqual(firstAt)
    expect(thirdAt).toBeGreaterThanOrEqual(secondAt)
  })

  it('returns at most the requested number of revisions', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', '1\n')
    await repository.commitAll('first')
    repository.write('a.txt', '2\n')
    await repository.commitAll('second')
    repository.write('a.txt', '3\n')
    await repository.commitAll('third')

    const history = await readLoreHistory(repository.path, 2)

    expect(history.map((revision) => revision.message)).toEqual(['third', 'second'])
  })
})
