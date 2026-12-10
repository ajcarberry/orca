import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readLoreFileDiff } from './lore-file-diff'
import {
  createLoreTestOutsideFolder,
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

  it('reports a large original as too large, whether the file was shrunk or deleted', async () => {
    const repository = await createLoreTestRepository()
    repository.write('shrunk.txt', 'x'.repeat(11 * 1024 * 1024))
    repository.write('gone.txt', 'x'.repeat(11 * 1024 * 1024))
    await repository.commitAll('first')
    repository.write('shrunk.txt', 'x\n')
    repository.remove('gone.txt')

    expect(await readLoreFileDiff(repository.path, 'shrunk.txt')).toEqual({ kind: 'too-large' })
    expect(await readLoreFileDiff(repository.path, 'gone.txt')).toEqual({ kind: 'too-large' })
  })

  it('reports an added or a deleted binary file as binary', async () => {
    const repository = await createLoreTestRepository()
    repository.write('gone.bin', new Uint8Array([0, 1, 2, 255]))
    await repository.commitAll('first')
    repository.remove('gone.bin')
    repository.write('new.bin', new Uint8Array([0, 1, 2, 255]))

    expect(await readLoreFileDiff(repository.path, 'gone.bin')).toEqual({ kind: 'binary' })
    expect(await readLoreFileDiff(repository.path, 'new.bin')).toEqual({ kind: 'binary' })
  })

  it('refuses a symbolic link, and a path behind one, without reading what it points at', async () => {
    const outside = createLoreTestOutsideFolder()
    writeFileSync(join(outside, 'secret.txt'), 'SENTINEL\n')
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')
    repository.remove('a.txt')
    repository.link('a.txt', join(outside, 'secret.txt'))
    repository.link('linked', outside)

    await expect(readLoreFileDiff(repository.path, 'a.txt')).rejects.toThrow(
      'Access denied: a.txt is a symbolic link'
    )
    await expect(readLoreFileDiff(repository.path, 'linked/secret.txt')).rejects.toThrow(
      'Access denied: linked is a symbolic link'
    )
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('SENTINEL\n')
  })

  it('diffs a file that became a folder as deleted', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'one\n')
    await repository.commitAll('first')
    repository.remove('a.txt')
    repository.write('a.txt/inside.txt', 'inside\n')

    expect(await readLoreFileDiff(repository.path, 'a.txt')).toEqual({
      kind: 'text',
      patch: '--- a.txt@1\n+++ /dev/null\n@@ -1 +0,0 @@\n-one\n',
      originalContent: 'one\n',
      modifiedContent: ''
    })
  })
})
