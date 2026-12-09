import { afterEach, describe, expect, it } from 'vitest'
import { readLoreFileDiff } from './lore-file-diff'
import {
  createLoreTestRepository,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'

afterEach(removeLoreTestRepositories)

describe('readLoreFileDiff', () => {
  it('returns the patch and both contents of a modified text file', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')
    repository.write('a.txt', 'one\ntwo\n')

    expect(await readLoreFileDiff(repository.path, 'a.txt')).toEqual({
      kind: 'text',
      patch: '--- a.txt@1\n+++ a.txt\n@@ -1,0 +2 @@\n+two\n',
      originalContent: 'one\n',
      modifiedContent: 'one\ntwo\n'
    })
  })

  it('reports a binary file as binary with no patch', async () => {
    const repository = await createLoreTestRepository()
    repository.write('b.bin', new Uint8Array([0, 1, 2, 255, 0, 7]))
    await repository.commitAll('first')
    repository.write('b.bin', new Uint8Array([9, 9, 0, 1]))

    expect(await readLoreFileDiff(repository.path, 'b.bin')).toEqual({ kind: 'binary' })
  })

  it('diffs an added file against nothing and a deleted file to nothing', async () => {
    const repository = await createLoreTestRepository()
    repository.write('gone.txt', 'bye\n')
    await repository.commitAll('first')
    repository.write('new.txt', 'new\n')
    repository.remove('gone.txt')

    expect(await readLoreFileDiff(repository.path, 'new.txt')).toEqual({
      kind: 'text',
      patch: '--- /dev/null\n+++ new.txt\n@@ -0,0 +1 @@\n+new\n',
      originalContent: '',
      modifiedContent: 'new\n'
    })
    expect(await readLoreFileDiff(repository.path, 'gone.txt')).toEqual({
      kind: 'text',
      patch: '--- gone.txt@1\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n',
      originalContent: 'bye\n',
      modifiedContent: ''
    })
  })

  it('reads the original of a moved file from the path it had', async () => {
    const repository = await createLoreTestRepository()
    repository.write('old-name.txt', 'moved\n')
    await repository.commitAll('first')
    await repository.move('old-name.txt', 'new-name.txt')
    repository.write('new-name.txt', 'moved\nand edited\n')

    expect(await readLoreFileDiff(repository.path, 'new-name.txt', 'old-name.txt')).toMatchObject({
      kind: 'text',
      originalContent: 'moved\n',
      modifiedContent: 'moved\nand edited\n'
    })
  })
  it('reports a file too large to diff without reading it', async () => {
    const repository = await createLoreTestRepository()
    repository.write('big.txt', 'x\n')
    await repository.commitAll('first')
    repository.write('big.txt', 'x'.repeat(11 * 1024 * 1024))

    expect(await readLoreFileDiff(repository.path, 'big.txt')).toEqual({ kind: 'too-large' })
  })
})
