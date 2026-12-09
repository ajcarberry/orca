import { validateGitRelativeFilePath } from '../filesystem/local-file-io/filesystem-path-containment'
import { runLoreCall } from './lore-sdk-call'
import { readLoreStatus } from './lore-status'

/** Every path is checked to lie inside the repository before the first one is acted on. */
function pathsInside(repositoryPath: string, filePaths: string[]): string[] {
  return filePaths.map((filePath) => validateGitRelativeFilePath(repositoryPath, filePath))
}

export async function stageLorePaths(repositoryPath: string, filePaths: string[]): Promise<void> {
  const paths = pathsInside(repositoryPath, filePaths)
  if (paths.length === 0) {
    return
  }
  await runLoreCall(repositoryPath, (lore, globals) => lore.fileStage(globals, { paths }))
}

/** `tracked` leaves new files unstaged; `all` stages them too. */
export async function stageLoreScope(
  repositoryPath: string,
  scope: 'all' | 'tracked'
): Promise<void> {
  if (scope === 'all') {
    await runLoreCall(repositoryPath, (lore, globals) =>
      lore.fileStage(globals, { paths: ['.'], scan: true })
    )
    return
  }
  const status = await readLoreStatus(repositoryPath)
  await stageLorePaths(
    repositoryPath,
    status.files.filter((file) => file.action !== 'add' && !file.staged).map((file) => file.path)
  )
}

export async function unstageLorePaths(repositoryPath: string, filePaths: string[]): Promise<void> {
  const paths = pathsInside(repositoryPath, filePaths)
  if (paths.length === 0) {
    return
  }
  await runLoreCall(repositoryPath, (lore, globals) => lore.fileUnstage(globals, { paths }))
}

export async function discardLorePaths(repositoryPath: string, filePaths: string[]): Promise<void> {
  const paths = pathsInside(repositoryPath, filePaths)
  if (paths.length === 0) {
    return
  }
  const status = await readLoreStatus(repositoryPath)
  const added = new Set(
    status.files.filter((file) => file.action === 'add').map((file) => file.path)
  )
  const tracked = paths.filter((filePath) => !added.has(filePath))
  const untracked = paths.filter((filePath) => added.has(filePath))
  if (tracked.length > 0) {
    await runLoreCall(repositoryPath, (lore, globals) =>
      lore.fileReset(globals, { paths: tracked })
    )
  }
  if (untracked.length > 0) {
    // Purge deletes what it is pointed at, so it only ever gets files status lists as new.
    await runLoreCall(repositoryPath, (lore, globals) =>
      lore.fileReset(globals, { paths: untracked, purge: true })
    )
  }
}
