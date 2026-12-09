import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { Store } from '../../persistence/loading-store/store'
import { closeTestStores, createSqliteTestStore } from '../../persistence/persistence-test-harness'
import { addLocalRepoFromPath } from './local-repo-registration'

let sandbox: string
let store: Store

/** A folder Lore would recognise; the marker is all registration looks at. */
async function loreFolder(name: string): Promise<string> {
  const folder = join(sandbox, name)
  await mkdir(join(folder, '.lore'), { recursive: true })
  return folder
}

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-lore-registration-')))
  store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
})

afterEach(async () => {
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

it('registers a Lore repository as lore at its own path, even inside a git checkout', async () => {
  store.updateSettings({ experimentalLoreVcs: true })
  await gitExecFileAsync(['init'], { cwd: sandbox })
  const folder = await loreFolder('game')

  const added = await addLocalRepoFromPath(store, folder)

  expect(added).toMatchObject({ alreadyExisted: false, repo: { kind: 'lore', path: folder } })
  expect(store.getRepos().map((repo) => ({ kind: repo.kind, path: repo.path }))).toEqual([
    { kind: 'lore', path: folder }
  ])
})

it('turns a project saved as a folder into lore when it is added again with Lore on', async () => {
  const folder = await loreFolder('game')
  const first = await addLocalRepoFromPath(store, folder, 'folder')
  expect(first).toMatchObject({ repo: { kind: 'folder' } })

  store.updateSettings({ experimentalLoreVcs: true })
  const again = await addLocalRepoFromPath(store, folder, 'folder')

  expect(again).toMatchObject({ alreadyExisted: true, repo: { kind: 'lore' } })
  expect(store.getRepos().map((repo) => repo.kind)).toEqual(['lore'])
})
