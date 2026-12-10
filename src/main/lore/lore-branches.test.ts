import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLoreBranch, listLoreBranches, switchLoreBranch } from './lore-branches'
import {
  createLoreTestRepository,
  removeLoreTestRepositories
} from './lore-repository.test-fixture'
import {
  LORE_SERVER_BINARY,
  startLoreTestServer,
  type LoreTestServer
} from './lore-server.test-fixture'
import { readLoreStatus } from './lore-status'

let server: LoreTestServer | undefined

afterEach(async () => {
  await server?.stop()
  server = undefined
  await removeLoreTestRepositories()
})

describe('Lore branches', () => {
  it('lists the branches and marks the current one', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    await repository.commitAll('first')

    expect(await listLoreBranches(repository.path)).toEqual([{ name: 'main', current: true }])
  })

  it('creates a branch and switches to it', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    await repository.commitAll('first')

    await createLoreBranch(repository.path, 'feature/x')

    expect(await listLoreBranches(repository.path)).toEqual([
      { name: 'feature/x', current: true },
      { name: 'main', current: false }
    ])
  })

  it('switches branches and brings the files of the target branch', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    await repository.commitAll('first')
    await createLoreBranch(repository.path, 'feature/x')
    repository.write('only-on-feature.txt', 'x\n')
    await repository.commitAll('on feature')

    await switchLoreBranch(repository.path, 'main')
    expect((await readLoreStatus(repository.path)).branchName).toBe('main')
    expect(existsSync(join(repository.path, 'only-on-feature.txt'))).toBe(false)

    await switchLoreBranch(repository.path, 'feature/x')
    expect((await readLoreStatus(repository.path)).branchName).toBe('feature/x')
    expect(existsSync(join(repository.path, 'only-on-feature.txt'))).toBe(true)
  })

  it('refuses to switch away from uncommitted changes, and keeps them', async () => {
    const repository = await createLoreTestRepository()
    repository.write('a.txt', 'a\n')
    await repository.commitAll('first')
    await createLoreBranch(repository.path, 'feature/x')
    repository.write('a.txt', 'on feature\n')
    await repository.commitAll('on feature')
    repository.write('a.txt', 'not committed\n')

    await expect(switchLoreBranch(repository.path, 'main')).rejects.toThrow(
      'Local modifications prevent synchronization'
    )

    expect((await readLoreStatus(repository.path)).branchName).toBe('feature/x')
    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('not committed\n')
  })
})

describe.skipIf(!LORE_SERVER_BINARY)('Lore branches against a local server', () => {
  it('switches to a branch whose files only the server has', async () => {
    server = await startLoreTestServer()
    const repository = await createLoreTestRepository({ url: server.repositoryUrl('branches') })
    repository.write('a.txt', 'base\n')
    await repository.commitAll('base')
    await repository.push()
    await createLoreBranch(repository.path, 'feature')
    repository.write('a.txt', 'feature\n')
    await repository.commitAll('feature')

    await switchLoreBranch(repository.path, 'main')
    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('base\n')
    expect((await readLoreStatus(repository.path)).branchName).toBe('main')

    await switchLoreBranch(repository.path, 'feature')
    expect(readFileSync(join(repository.path, 'a.txt'), 'utf8')).toBe('feature\n')
  })
})
