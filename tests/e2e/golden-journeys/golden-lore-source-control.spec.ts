import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'
import { openGoldenSourceControl } from './golden-source-control'

const CHANGED_FILE = 'index.ts'

function loreRepository(
  command: 'seed' | 'inspect',
  repositoryPath: string,
  loreHome: string
): string {
  return execFileSync(
    process.execPath,
    [path.join(__dirname, 'golden-lore-repository.mjs'), command, repositoryPath],
    { encoding: 'utf8', env: { ...process.env, HOME: loreHome }, timeout: 60_000 }
  )
}

test('@golden stages and commits a file in a Lore project through Source Control', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}, testInfo) => {
  const sandbox = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'orca-e2e-lore-')))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  )
  const repositoryPath = path.join(sandbox, 'game')
  const loreHome = path.join(sandbox, 'home')
  mkdirSync(repositoryPath)
  mkdirSync(loreHome)
  loreRepository('seed', repositoryPath, loreHome)

  await waitForSessionReady(orcaPage)
  const added = await orcaPage.evaluate(async (repoPath) => {
    const store = window.__store
    if (!store) {
      throw new Error('window.__store is not available')
    }
    await store.getState().updateSettings({ experimentalLoreVcs: true })
    return window.api.repos.add({ path: repoPath })
  }, repositoryPath)
  expect(added).toMatchObject({ repo: { kind: 'lore' } })

  await openGoldenSourceControl(orcaPage, repositoryPath, {
    branchName: 'main',
    worktreePath: repositoryPath
  })

  const unstagedRow = orcaPage
    .locator('[data-testid="source-control-entry"][data-source-control-area="unstaged"]')
    .filter({ hasText: CHANGED_FILE })
  await expect(unstagedRow).toBeVisible()
  const stageButton = unstagedRow.getByRole('button', { name: 'Stage' })
  await stageButton.focus()
  await stageButton.press('Enter')
  await expect(unstagedRow).toHaveCount(0, { timeout: 10_000 })

  const stagedRow = orcaPage
    .locator('[data-testid="source-control-entry"][data-source-control-area="staged"]')
    .filter({ hasText: CHANGED_FILE })
  await expect(stagedRow).toBeVisible({ timeout: 10_000 })
  await orcaPage.getByRole('textbox', { name: 'Commit message' }).fill('test: golden lore loop')
  const screenshotPath = testInfo.outputPath('lore-source-control.png')
  await orcaPage.screenshot({ path: screenshotPath })
  await testInfo.attach('lore-source-control', { path: screenshotPath, contentType: 'image/png' })
  await orcaPage.getByRole('button', { name: 'Commit', exact: true }).click()

  await expect(stagedRow).toHaveCount(0, { timeout: 20_000 })
  await expect
    .poll(() => JSON.parse(loreRepository('inspect', repositoryPath, loreHome)), {
      timeout: 20_000,
      message: 'The Lore repository did not get the commit'
    })
    .toEqual({ revisionNumber: 2, message: 'test: golden lore loop', changedFiles: 0 })
  await expect(orcaPage.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0)
})
