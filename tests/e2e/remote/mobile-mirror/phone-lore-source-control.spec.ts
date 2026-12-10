import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from '../../desktop/electron-fixtures/orca-app'
import { waitForActiveWorktree, waitForSessionReady } from '../../desktop/renderer-probes/store'
import { activateGoldenWorktree } from '../../golden-journeys/golden-source-control'
import { removeWorktreeViaStore } from '../../terminal/input/dead-terminal'
import { dismissSetupScriptPrompts } from '../../workspaces/sidebar/sidebar-setup-prompt'
import { createDesktopMobilePairingOffer } from '../paired-runtime/client-hosts/paired-electron-client'
import { pairMobileClient } from './paired-mobile-client'

const PHONE_WORKSPACE = 'phone-lore'
const CHANGED_FILE = 'notes.txt'

type LoreInspection = { revisionNumber: number; message: string; changedFiles: number }

function loreRepository(
  command: 'seed-shared' | 'inspect',
  repositoryPath: string,
  loreHome: string
): LoreInspection | null {
  const output = execFileSync(
    process.execPath,
    [
      path.join(__dirname, '../../golden-journeys/golden-lore-repository.mjs'),
      command,
      repositoryPath
    ],
    { encoding: 'utf8', env: { ...process.env, HOME: loreHome }, timeout: 60_000 }
  )
  return command === 'inspect' ? JSON.parse(output) : null
}

test('the paired phone reads, stages and commits a Lore project, and makes a workspace in it', async ({
  electronApp,
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Seeds a Lore shared store, pairs a phone and makes a second Lore working copy, each one a slow step.
  test.setTimeout(180_000)
  const sandbox = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'orca-e2e-phone-lore-')))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  )
  const repositoryPath = path.join(sandbox, 'game')
  const workspaceDir = path.join(sandbox, 'workspaces')
  mkdirSync(repositoryPath)
  // A shared store lives under HOME, so it must be the HOME the app's Lore process reads.
  const appHome = await electronApp.evaluate(({ app }) => app.getPath('home'))
  loreRepository('seed-shared', repositoryPath, appHome)

  await waitForSessionReady(orcaPage)
  await dismissSetupScriptPrompts(orcaPage)
  const added = await orcaPage.evaluate(
    async ({ repoPath, workspaceDir }) => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is not available')
      }
      await store.getState().updateSettings({ experimentalLoreVcs: true, workspaceDir })
      return window.api.repos.add({ path: repoPath })
    },
    { repoPath: repositoryPath, workspaceDir }
  )
  expect(added).toMatchObject({ repo: { kind: 'lore' } })
  if (!('repo' in added)) {
    throw new Error('The Lore project was not added')
  }
  await activateGoldenWorktree(orcaPage, repositoryPath, repositoryPath)
  const worktree = `id:${await waitForActiveWorktree(orcaPage)}`
  writeFileSync(path.join(repositoryPath, CHANGED_FILE), 'from the phone\n')

  const phone = pairMobileClient(await createDesktopMobilePairingOffer(orcaPage))
  let workspaceId: string | null = null
  try {
    expect(await phone.call('git.status', { worktree })).toMatchObject({
      entries: [{ path: CHANGED_FILE, status: 'untracked', area: 'untracked' }],
      lore: { branchName: 'main', revisionNumber: 1 }
    })
    await phone.call('git.stage', { worktree, filePath: CHANGED_FILE })
    expect(await phone.call('git.commit', { worktree, message: 'test: from the phone' })).toEqual({
      success: true
    })
    expect(loreRepository('inspect', repositoryPath, appHome)).toEqual({
      revisionNumber: 2,
      message: 'test: from the phone',
      changedFiles: 0
    })

    // As the phone's New Workspace sheet sends a typed name with no branch choice.
    const created = await phone.call<{ worktree: { id: string; path: string } }>(
      'worktree.create',
      {
        repo: `id:${added.repo.id}`,
        setupDecision: 'inherit',
        name: PHONE_WORKSPACE,
        displayName: PHONE_WORKSPACE,
        displayNameKind: 'user'
      },
      60_000
    )
    workspaceId = created.worktree.id
    expect(created.worktree.path).toBe(path.join(workspaceDir, PHONE_WORKSPACE))
    expect(existsSync(path.join(workspaceDir, PHONE_WORKSPACE, '.lore'))).toBe(true)
    expect(await phone.call('git.status', { worktree: `id:${workspaceId}` })).toMatchObject({
      entries: [],
      lore: { branchName: PHONE_WORKSPACE, revisionNumber: 2 }
    })
  } finally {
    phone.dispose()
    if (workspaceId) {
      await removeWorktreeViaStore(orcaPage, workspaceId)
    }
  }
})
