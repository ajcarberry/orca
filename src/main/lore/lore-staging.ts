import { resolveLorePaths } from './lore-paths'
import { runLoreCall } from './lore-sdk-call'
import { readLoreStatus } from './lore-status'

export async function stageLorePaths(repositoryPath: string, filePaths: string[]): Promise<void> {
  const paths = await resolveLorePaths(repositoryPath, filePaths)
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
  const paths = await resolveLorePaths(repositoryPath, filePaths)
  if (paths.length === 0) {
    return
  }
  const status = await readLoreStatus(repositoryPath)
  const unstagesMove = status.files.some(
    (file) => file.action === 'move' && file.staged && paths.includes(file.path)
  )
  await runLoreCall(repositoryPath, (lore, globals) => lore.fileUnstage(globals, { paths }))
  if (!unstagesMove) {
    return
  }
  // Lore forgets an unstaged move and loses track of the path it left. Rebuilding its tracked
  // state finds that path again, as a delete beside an add, and drops every other unstaged move,
  // so each one is declared again.
  await runLoreCall(repositoryPath, (lore, globals) =>
    lore.repositoryStatus(globals, { scan: true, reset: true })
  )
  for (const move of status.files) {
    if (move.action === 'move' && (!move.staged || paths.includes(move.path))) {
      await runLoreCall(repositoryPath, (lore, globals) =>
        lore.fileDirtyMove(globals, { fromPath: move.fromPath, toPath: move.path })
      )
    }
  }
}

export async function discardLorePaths(repositoryPath: string, filePaths: string[]): Promise<void> {
  const paths = await resolveLorePaths(repositoryPath, filePaths)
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
