import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { TestInfo } from '@playwright/test'
import type { Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import {
  ensureTerminalVisible,
  getActiveWorktreeId,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { removeWorktreeViaStore } from '../terminal/input/dead-terminal'
import { waitForActivePanePtyId } from '../terminal/input/terminal'
import {
  execInTerminal,
  waitForActiveTerminalManager,
  waitForTerminalOutput
} from '../terminal/layout/terminal-pane-operations'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'
import { waitForPtyShellEcho } from '../terminal/lifecycle/terminal-pty-readiness'
import { openSidebarWorkspaceComposer } from '../workspaces/sidebar/sidebar-project-dialog'
import { dismissSetupScriptPrompts } from '../workspaces/sidebar/sidebar-setup-prompt'
import { activateGoldenWorktree, openGoldenSourceControl } from './golden-source-control'

const WORKSPACE_NAME = 'lore-golden'
const COMMITTED_FILE = 'notes.txt'
const DRAFT_FILE = 'draft.txt'

function loreRepository(
  command: 'seed-shared' | 'inspect',
  repositoryPath: string,
  loreHome: string
): { revisionNumber: number; message: string; changedFiles: number } | null {
  const output = execFileSync(
    process.execPath,
    [path.join(__dirname, 'golden-lore-repository.mjs'), command, repositoryPath],
    { encoding: 'utf8', env: { ...process.env, HOME: loreHome }, timeout: 60_000 }
  )
  return command === 'inspect' ? JSON.parse(output) : null
}

function sidebarRow(page: Page, worktreeId: string) {
  return page.locator(`[role="option"][data-worktree-id="${worktreeId}"]`)
}

async function saveScreenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const screenshotPath = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path: screenshotPath })
  await testInfo.attach(name, { path: screenshotPath, contentType: 'image/png' })
}

test('@golden creates a Lore workspace, commits in it, and switches back', async ({
  electronApp,
  orcaPage,
  registerPostElectronShutdownCleanup
}, testInfo) => {
  // Seeds a Lore shared store, makes a second Lore working copy and commits in it through the desktop.
  test.setTimeout(240_000)
  const sandbox = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'orca-e2e-lore-workspace-')))
  registerPostElectronShutdownCleanup(async () =>
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  )
  const repositoryPath = path.join(sandbox, 'game')
  const workspaceDir = path.join(sandbox, 'workspaces')
  const workspacePath = path.join(workspaceDir, WORKSPACE_NAME)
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
  await activateGoldenWorktree(orcaPage, repositoryPath, repositoryPath)
  const originalWorktreeId = await waitForActiveWorktree(orcaPage)
  await ensureTerminalVisible(orcaPage)
  await waitForActiveTerminalManager(orcaPage, 30_000)
  const originalPtyId = await waitForActivePanePtyId(orcaPage, 30_000)
  let workspaceId: string | null = null

  try {
    await openSidebarWorkspaceComposer(orcaPage)
    const composer = orcaPage.getByRole('dialog', { name: /Create (Workspace|Worktree)/i })
    await expect(composer).toBeVisible()
    await composer.getByPlaceholder(/Type a name|Workspace name/i).fill(WORKSPACE_NAME)
    await composer.getByRole('button', { name: /^Create( (Workspace|Worktree))?\b/i }).click()
    await expect(composer).toBeHidden({ timeout: 30_000 })
    await expect(
      orcaPage.locator('[role="option"][aria-current="page"]').filter({ hasText: WORKSPACE_NAME })
    ).toBeVisible({ timeout: 30_000 })
    workspaceId = await waitForActiveWorktree(orcaPage)
    expect(workspaceId).not.toBe(originalWorktreeId)
    await expect(sidebarRow(orcaPage, workspaceId)).toHaveAttribute('aria-current', 'page')
    expect(existsSync(path.join(workspacePath, '.lore'))).toBe(true)

    // Its terminal starts in the workspace's own working copy.
    await createTerminalTabFromMenu(orcaPage)
    await waitForActiveTerminalManager(orcaPage, 30_000)
    const workspacePtyId = await waitForActivePanePtyId(orcaPage)
    expect(workspacePtyId).not.toBe(originalPtyId)
    await waitForPtyShellEcho(orcaPage, workspacePtyId, 15_000)
    await execInTerminal(
      orcaPage,
      workspacePtyId,
      process.platform === 'win32' ? "Write-Output ('cwd:' + $PWD.Path)" : 'echo "cwd:""$PWD"'
    )
    await waitForTerminalOutput(orcaPage, `cwd:${workspacePath}`, 15_000)

    writeFileSync(path.join(workspacePath, COMMITTED_FILE), 'from the workspace\n')
    await openGoldenSourceControl(orcaPage, repositoryPath, {
      branchName: WORKSPACE_NAME,
      worktreePath: workspacePath
    })
    await expect(orcaPage.getByTestId('source-control-branch-context')).toContainText(
      WORKSPACE_NAME
    )
    const unstagedRow = orcaPage
      .locator('[data-testid="source-control-entry"][data-source-control-area="untracked"]')
      .filter({ hasText: COMMITTED_FILE })
    await expect(unstagedRow).toBeVisible({ timeout: 20_000 })
    // Hover-revealed: keyboard reaches it without the row's status letter in the way.
    const stageButton = unstagedRow.getByRole('button', { name: 'Stage' })
    await stageButton.focus()
    await stageButton.press('Enter')
    const stagedRow = orcaPage
      .locator('[data-testid="source-control-entry"][data-source-control-area="staged"]')
      .filter({ hasText: COMMITTED_FILE })
    await expect(stagedRow).toBeVisible({ timeout: 10_000 })
    await orcaPage.getByRole('textbox', { name: 'Commit message' }).fill('test: lore workspace')
    await orcaPage.getByRole('button', { name: 'Commit', exact: true }).click()
    await expect(stagedRow).toHaveCount(0, { timeout: 20_000 })
    await expect
      .poll(() => loreRepository('inspect', workspacePath, appHome), {
        timeout: 20_000,
        message: 'The workspace did not get the commit'
      })
      .toEqual({ revisionNumber: 2, message: 'test: lore workspace', changedFiles: 0 })
    expect(existsSync(path.join(repositoryPath, COMMITTED_FILE))).toBe(false)
    await expect(orcaPage.getByTestId('source-control-lore-revision')).toHaveText('r2', {
      timeout: 10_000
    })
    await expect(orcaPage.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0)
    await saveScreenshot(orcaPage, testInfo, 'lore-workspace-source-control')

    // The delete dialog says what deleting loses, before the confirm.
    writeFileSync(path.join(workspacePath, DRAFT_FILE), 'not committed\n')
    await expect(
      orcaPage.locator('[data-testid="source-control-entry"]').filter({ hasText: DRAFT_FILE })
    ).toBeVisible({ timeout: 20_000 })
    await sidebarRow(orcaPage, workspaceId)
      .locator('[data-worktree-context-menu-scope="worktree"]')
      .first()
      .click({ button: 'right' })
    await orcaPage.getByRole('menuitem', { name: /^Delete\b/ }).click()
    const deleteDialog = orcaPage.getByRole('dialog', { name: `Delete ${WORKSPACE_NAME}?` })
    await expect(deleteDialog).toBeVisible()
    await expect(deleteDialog).toContainText(
      'Deletes this workspace’s folder from disk, with any uncommitted changes. Its Lore branch is kept.'
    )
    await expect(deleteDialog).toContainText('1 uncommitted', { timeout: 20_000 })
    await expect(deleteDialog).toContainText(DRAFT_FILE)
    await saveScreenshot(orcaPage, testInfo, 'lore-workspace-delete-dialog')
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(deleteDialog).toBeHidden()
    expect(existsSync(path.join(workspacePath, DRAFT_FILE))).toBe(true)

    await sidebarRow(orcaPage, originalWorktreeId).click()
    await expect(sidebarRow(orcaPage, originalWorktreeId)).toHaveAttribute('aria-current', 'page', {
      timeout: 20_000
    })
    await expect
      .poll(() => getActiveWorktreeId(orcaPage), {
        timeout: 20_000,
        message: 'store did not activate the original workspace after sidebar click'
      })
      .toBe(originalWorktreeId)
    await ensureTerminalVisible(orcaPage)
    await waitForActiveTerminalManager(orcaPage, 30_000)
    expect(await waitForActivePanePtyId(orcaPage, 30_000)).toBe(originalPtyId)
  } finally {
    if (workspaceId) {
      if ((await getActiveWorktreeId(orcaPage).catch(() => null)) !== originalWorktreeId) {
        await sidebarRow(orcaPage, originalWorktreeId)
          .click()
          .catch(() => undefined)
      }
      await removeWorktreeViaStore(orcaPage, workspaceId)
    }
  }
})
