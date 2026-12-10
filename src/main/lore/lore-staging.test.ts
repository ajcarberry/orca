import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createLoreTestOutsideFolder,
  createLoreTestRepository,
  removeLoreTestRepositories,
  type LoreTestRepository
} from './lore-repository.test-fixture'
import {
  LORE_SERVER_BINARY,
  startLoreTestServer,
  type LoreTestServer
} from './lore-server.test-fixture'
import { discardLorePaths, stageLorePaths, stageLoreScope, unstageLorePaths } from './lore-staging'
import { readLoreStatus } from './lore-status'

let server: LoreTestServer | undefined

afterEach(async () => {
  await server?.stop()
  server = undefined
  await removeLoreTestRepositories()
})

async function repositoryWithEdits(): Promise<LoreTestRepository> {
  const repository = await createLoreTestRepository()
  repository.write('a.txt', 'a\n')
  repository.write('b.txt', 'b\n')
  await repository.commitAll('first')
  repository.write('a.txt', 'a\nedited\n')
  repository.write('b.txt', 'b\nedited\n')
  repository.write('new.txt', 'new\n')
  return repository
}

async function stagedPaths(repository: LoreTestRepository): Promise<string[]> {
  const status = await readLoreStatus(repository.path)
  return status.files.filter((file) => file.staged).map((file) => file.path)
}

describe('Lore staging', () => {
  it('stages one file and leaves the others unstaged', async () => {
    const repository = await repositoryWithEdits()

    await stageLorePaths(repository.path, ['a.txt'])

    expect(await stagedPaths(repository)).toEqual(['a.txt'])
  })

  it('stages and unstages many files at once', async () => {
    const repository = await repositoryWithEdits()

    await stageLorePaths(repository.path, ['a.txt', 'b.txt', 'new.txt'])
    expect(await stagedPaths(repository)).toEqual(['a.txt', 'b.txt', 'new.txt'])

    await unstageLorePaths(repository.path, ['a.txt', 'new.txt'])
    expect(await stagedPaths(repository)).toEqual(['b.txt'])
  })

  it('stages only tracked changes for the tracked scope and everything for the all scope', async () => {
    const repository = await repositoryWithEdits()

    await stageLoreScope(repository.path, 'tracked')
    expect(await stagedPaths(repository)).toEqual(['a.txt', 'b.txt'])

    await stageLoreScope(repository.path, 'all')
    expect(await stagedPaths(repository)).toEqual(['a.txt', 'b.txt', 'new.txt'])
  })

  it('does nothing for an empty list', async () => {
    const repository = await repositoryWithEdits()

    await stageLorePaths(repository.path, [])
    await discardLorePaths(repository.path, [])

    expect(await stagedPaths(repository)).toEqual([])
    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('a\nedited\n')
  })

  it('discards the listed changes, removes a listed new file and touches nothing else', async () => {
    const repository = await repositoryWithEdits()

    await discardLorePaths(repository.path, ['a.txt', 'new.txt'])

    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('a\n')
    expect(existsSync(join(repository.path, 'new.txt'))).toBe(false)
    expect(readFileSync(join(repository.path, 'b.txt'), 'utf8')).toBe('b\nedited\n')
    expect((await readLoreStatus(repository.path)).files).toEqual([
      { path: 'b.txt', action: 'modify', staged: false }
    ])
  })

  it('restores a deleted file, and leaves the new files of a listed folder in place', async () => {
    const repository = await repositoryWithEdits()
    repository.remove('a.txt')
    repository.write('drafts/one.txt', 'draft\n')

    await discardLorePaths(repository.path, ['a.txt', 'drafts'])

    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('a\n')
    expect(readFileSync(join(repository.path, 'drafts/one.txt'), 'utf8')).toBe('draft\n')
  })

  it('refuses a path outside the repository before it changes anything', async () => {
    const repository = await repositoryWithEdits()

    await expect(discardLorePaths(repository.path, ['a.txt', '../outside.txt'])).rejects.toThrow(
      'Access denied'
    )

    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('a\nedited\n')
  })

  it('refuses to stage, unstage or discard through a symbolic link, and leaves its target alone', async () => {
    const outside = createLoreTestOutsideFolder()
    writeFileSync(join(outside, 'secret.txt'), 'SENTINEL\n')
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    await repository.commitAll('first')
    repository.remove('a.txt')
    repository.link('a.txt', join(outside, 'secret.txt'))
    repository.link('link.txt', join(outside, 'secret.txt'))
    repository.link('linked', outside)

    for (const act of [stageLorePaths, unstageLorePaths, discardLorePaths]) {
      await expect(act(repository.path, ['a.txt'])).rejects.toThrow(
        'Access denied: a.txt is a symbolic link'
      )
      await expect(act(repository.path, ['link.txt'])).rejects.toThrow(
        'Access denied: link.txt is a symbolic link'
      )
      await expect(act(repository.path, ['linked/secret.txt'])).rejects.toThrow(
        'Access denied: linked is a symbolic link'
      )
    }

    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('SENTINEL\n')
    expect(await stagedPaths(repository)).toEqual([])
  })

  it('refuses a folder that holds a changed file behind a symbolic link, and leaves its target alone', async () => {
    const outside = createLoreTestOutsideFolder()
    writeFileSync(join(outside, 'secret.txt'), 'SENTINEL\n')
    const repository = await createLoreTestRepository()
    repository.write('dir/a.txt', 'a\n')
    await repository.commitAll('first')
    repository.remove('dir/a.txt')
    repository.link('dir/a.txt', join(outside, 'secret.txt'))

    for (const act of [stageLorePaths, unstageLorePaths, discardLorePaths]) {
      await expect(act(repository.path, ['dir'])).rejects.toThrow(
        'Access denied: dir/a.txt is a symbolic link'
      )
    }

    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('SENTINEL\n')
    expect(await stagedPaths(repository)).toEqual([])
  })

  it('stages a tracked file that became a symbolic link as deleted when everything is staged', async () => {
    const outside = createLoreTestOutsideFolder()
    writeFileSync(join(outside, 'secret.txt'), 'SENTINEL\n')
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    await repository.commitAll('first')
    repository.remove('a.txt')
    repository.link('a.txt', join(outside, 'secret.txt'))
    repository.link('link.txt', join(outside, 'secret.txt'))
    repository.link('linked', outside)

    await stageLoreScope(repository.path, 'all')

    expect((await readLoreStatus(repository.path)).files).toEqual([
      { path: 'a.txt', action: 'delete', staged: true }
    ])
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('SENTINEL\n')
  })

  it('keeps every moved file one change, and what stays staged, when a staged move is unstaged', async () => {
    const repository = await createLoreTestRepository()
    for (const file of ['old.txt', 'kept-old.txt', 'loose-old.txt', 'edited.txt', 'other.txt']) {
      repository.write(file, `${file}\n`)
    }
    await repository.commitAll('first')
    await repository.move('old.txt', 'new.txt')
    await repository.move('kept-old.txt', 'kept-new.txt')
    await repository.move('loose-old.txt', 'loose-new.txt')
    repository.write('edited.txt', 'edited\n')
    repository.write('other.txt', 'other\nedited\n')
    repository.write('added.txt', 'added\n')

    await stageLorePaths(repository.path, [
      'new.txt',
      'kept-new.txt',
      'edited.txt',
      'other.txt',
      'added.txt'
    ])
    await unstageLorePaths(repository.path, ['new.txt', 'other.txt'])

    expect((await readLoreStatus(repository.path)).files).toEqual([
      { path: 'added.txt', action: 'add', staged: true },
      { path: 'edited.txt', action: 'modify', staged: true },
      { path: 'kept-new.txt', action: 'move', fromPath: 'kept-old.txt', staged: true },
      { path: 'loose-new.txt', action: 'move', fromPath: 'loose-old.txt', staged: false },
      { path: 'new.txt', action: 'move', fromPath: 'old.txt', staged: false },
      { path: 'other.txt', action: 'modify', staged: false }
    ])
  })
})

describe.skipIf(!LORE_SERVER_BINARY)('Lore staging against a local server', () => {
  it('discards a change and a deletion whose originals only the server has', async () => {
    server = await startLoreTestServer()
    const repository = await createLoreTestRepository({ url: server.repositoryUrl('discard') })
    repository.write('a.txt', 'one\n')
    repository.write('b.txt', 'two\n')
    await repository.commitAll('first')
    await repository.push()
    repository.write('a.txt', 'edited\n')
    repository.remove('b.txt')

    await discardLorePaths(repository.path, ['a.txt', 'b.txt'])

    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('one\n')
    expect(readFileSync(join(repository.path, 'b.txt'), 'utf8')).toBe('two\n')
    expect((await readLoreStatus(repository.path)).files).toEqual([])
  })
})
