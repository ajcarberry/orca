import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listLoreBranches } from './lore-branches'
import { countLoreInstanceChanges, createLoreInstance, deleteLoreInstance } from './lore-instances'
import {
  createLoreTestOutsideFolder,
  createLoreTestRepository,
  removeLoreTestRepositories,
  type LoreTestRepository
} from './lore-repository.test-fixture'
import { runLoreCall } from './lore-sdk-call'
import { readLoreStatus } from './lore-status'

afterEach(removeLoreTestRepositories)

/** A shared-store repository with one revision, and a folder beside it for its instances. */
async function repositoryForInstances(): Promise<{ source: LoreTestRepository; folder: string }> {
  const source = await createLoreTestRepository({ sharedStore: true })
  source.write('src/a.txt', 'one\n')
  await source.commitAll('first')
  return { source, folder: createLoreTestOutsideFolder() }
}

describe('Lore instances', () => {
  it('makes a clean working copy on a new branch and leaves the source with its changes', async () => {
    const { source, folder } = await repositoryForInstances()
    source.write('src/a.txt', 'one\nedited\n')
    source.write('untracked.txt', 'new\n')
    source.write('staged.txt', 'staged\n')
    await source.stage(['staged.txt'])
    const target = join(folder, 'agent-1')

    const created = await createLoreInstance(source.path, [{ path: target, branchName: 'agent-1' }])

    expect(created).toEqual({ path: target, branchName: 'agent-1' })
    expect(readdirSync(target).sort()).toEqual(['.lore', 'src'])
    expect(await readLoreStatus(target)).toMatchObject({ branchName: 'agent-1', files: [] })
    expect(await countLoreInstanceChanges(source.path, target)).toBe(0)
    expect((await readLoreStatus(source.path)).files).toEqual([
      { path: join('src', 'a.txt'), action: 'modify', staged: false },
      { path: 'staged.txt', action: 'add', staged: true },
      { path: 'untracked.txt', action: 'add', staged: false }
    ])
    expect((await readLoreStatus(source.path)).branchName).toBe('main')
  })

  it('leaves a plain status of the new working copy with none of the files it started without', async () => {
    const { source, folder } = await repositoryForInstances()
    source.write('untracked.txt', 'new\n')
    source.write('staged.txt', 'staged\n')
    await source.stage(['staged.txt'])
    // Looking at the source's files, as its Source Control panel does, puts them in Lore's record.
    await readLoreStatus(source.path)
    const target = join(folder, 'agent-1')

    await createLoreInstance(source.path, [{ path: target, branchName: 'agent-1' }])

    // What `lore status` prints in a terminal: Lore's record of the files, without looking at them.
    const remembered = await runLoreCall(target, (lore, globals) =>
      lore.repositoryStatus(globals, { staged: true })
    )
    expect(
      remembered.flatMap((event) =>
        event.tagName === 'repositoryStatusFile' ? event.data.path : []
      )
    ).toEqual([])
  })

  it('refuses a repository that keeps its own store, and leaves nothing behind', async () => {
    const source = await createLoreTestRepository()
    source.write('a.txt', 'one\n')
    await source.commitAll('first')
    const target = join(createLoreTestOutsideFolder(), 'agent-1')

    await expect(
      createLoreInstance(source.path, [{ path: target, branchName: 'agent-1' }])
    ).rejects.toThrow('This Lore repository keeps its own store, so it cannot have more workspaces')
    expect(existsSync(target)).toBe(false)
  })

  it('refuses a folder inside the repository', async () => {
    const { source } = await repositoryForInstances()

    await expect(
      createLoreInstance(source.path, [
        { path: join(source.path, 'src', 'inner'), branchName: 'agent-1' }
      ])
    ).rejects.toThrow('A Lore workspace cannot be inside its repository')
  })

  it('takes the next candidate when the folder or the branch name is in use', async () => {
    const { source, folder } = await repositoryForInstances()
    const candidates = [
      { path: join(folder, 'agent'), branchName: 'agent' },
      { path: join(folder, 'agent-2'), branchName: 'agent-2' },
      { path: join(folder, 'agent-3'), branchName: 'agent-3' }
    ]
    const first = await createLoreInstance(source.path, candidates)
    await deleteLoreInstance(source.path, first.path)
    mkdirSync(join(folder, 'agent-2'))

    const second = await createLoreInstance(source.path, candidates)

    expect(first.branchName).toBe('agent')
    // The folder `agent` is free again, but its branch outlives it; `agent-2` is a folder already.
    expect(second).toEqual(candidates[2])
    expect((await listLoreBranches(source.path)).map((branch) => branch.name)).toEqual([
      'agent',
      'agent-3',
      'main'
    ])
  })

  it('gives two requests for the same name at once a working copy and a branch each', async () => {
    const { source, folder } = await repositoryForInstances()
    const candidates = [
      { path: join(folder, 'agent'), branchName: 'agent' },
      { path: join(folder, 'agent-2'), branchName: 'agent-2' }
    ]

    const created = await Promise.all([
      createLoreInstance(source.path, candidates),
      createLoreInstance(source.path, candidates)
    ])

    expect(created.map((instance) => instance.branchName).sort()).toEqual(['agent', 'agent-2'])
    for (const instance of created) {
      expect(await readLoreStatus(instance.path)).toMatchObject({
        branchName: instance.branchName,
        files: []
      })
    }
  })

  it('counts the changed files of a working copy', async () => {
    const { source, folder } = await repositoryForInstances()
    const { path } = await createLoreInstance(source.path, [
      { path: join(folder, 'agent'), branchName: 'agent' }
    ])
    writeFileSync(join(path, 'src', 'a.txt'), 'changed\n')
    writeFileSync(join(path, 'new.txt'), 'new\n')

    expect(await countLoreInstanceChanges(source.path, path)).toBe(2)
  })

  it('deletes a working copy with its folder, and the source and its branch stay', async () => {
    const { source, folder } = await repositoryForInstances()
    const { path } = await createLoreInstance(source.path, [
      { path: join(folder, 'agent'), branchName: 'agent' }
    ])
    writeFileSync(join(path, 'new.txt'), 'uncommitted\n')

    await deleteLoreInstance(source.path, path)

    expect(existsSync(path)).toBe(false)
    expect(existsSync(join(source.path, 'src', 'a.txt'))).toBe(true)
    expect((await listLoreBranches(source.path)).map((branch) => branch.name)).toEqual([
      'agent',
      'main'
    ])
    // The same folder can be used again, so its registration is gone too.
    await expect(
      createLoreInstance(source.path, [{ path, branchName: 'agent-again' }])
    ).resolves.toEqual({ path, branchName: 'agent-again' })
  })

  it('deletes nothing, and counts nothing, at a path that is not one of the repository’s other working copies', async () => {
    const { source, folder } = await repositoryForInstances()
    const plainFolder = join(folder, 'not-an-instance')
    mkdirSync(plainFolder)
    writeFileSync(join(plainFolder, 'keep.txt'), 'keep\n')
    source.write('uncommitted.txt', 'new\n')
    // The repository under another spelling of its path is still the repository.
    const rootAlias = join(folder, 'root-alias')
    symlinkSync(source.path, rootAlias)

    for (const [root, path] of [
      [source.path, source.path],
      [source.path, rootAlias],
      [rootAlias, source.path],
      [source.path, join(source.path, 'src')],
      [source.path, plainFolder],
      [source.path, dirname(source.path)]
    ]) {
      expect(await countLoreInstanceChanges(root, path)).toBe(0)
      await deleteLoreInstance(root, path)
    }

    expect(existsSync(join(source.path, 'src', 'a.txt'))).toBe(true)
    expect(existsSync(join(source.path, 'uncommitted.txt'))).toBe(true)
    expect(existsSync(join(plainFolder, 'keep.txt'))).toBe(true)
  })

  it('leaves alone another repository that now sits at a working copy’s old path', async () => {
    const { source, folder } = await repositoryForInstances()
    const { path } = await createLoreInstance(source.path, [
      { path: join(folder, 'agent'), branchName: 'agent' }
    ])
    const other = await createLoreTestRepository({ sharedStore: true })
    other.write('keep.txt', 'keep\n')
    await other.commitAll('other')
    other.write('uncommitted.txt', 'new\n')
    renameSync(path, join(folder, 'agent-moved-aside'))
    renameSync(other.path, path)

    expect(await countLoreInstanceChanges(source.path, path)).toBe(0)
    await deleteLoreInstance(source.path, path)

    expect(existsSync(join(path, 'keep.txt'))).toBe(true)
    expect(existsSync(join(path, 'uncommitted.txt'))).toBe(true)
  })

  it('forgets a working copy whose folder was removed by hand', async () => {
    const { source, folder } = await repositoryForInstances()
    const { path } = await createLoreInstance(source.path, [
      { path: join(folder, 'agent'), branchName: 'agent' }
    ])
    rmSync(path, { recursive: true, force: true })

    await deleteLoreInstance(source.path, path)
    // Asked again once Lore has forgotten it, there is nothing left to do.
    await deleteLoreInstance(source.path, path)

    await expect(
      createLoreInstance(source.path, [{ path, branchName: 'agent-again' }])
    ).resolves.toEqual({ path, branchName: 'agent-again' })
  })
})
