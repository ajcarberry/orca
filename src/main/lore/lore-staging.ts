import { sep } from 'node:path'
import { resolveLorePaths } from './lore-paths'
import { runLoreContentCall } from './lore-sdk-call'
import { readLoreStatus } from './lore-status'
import type { LoreStatus } from './lore-types'

type ChangeRequest = {
  paths: string[]
  status: LoreStatus
  /** Whether a changed file is one of the request's paths or lies under one. */
  names(filePath: string): boolean
}

/**
 * The request's paths with the working copy they act on. Given a folder, Lore acts on the changed
 * files under it, so those are refused like the paths themselves when a symbolic link is on the way.
 */
async function resolveChangeRequest(
  repositoryPath: string,
  filePaths: string[]
): Promise<ChangeRequest> {
  const paths = await resolveLorePaths(repositoryPath, filePaths)
  const status = await readLoreStatus(repositoryPath)
  const names = (filePath: string): boolean =>
    paths.some((path) => filePath === path || filePath.startsWith(`${path}${sep}`))
  await resolveLorePaths(repositoryPath, status.files.map((file) => file.path).filter(names))
  return { paths, status, names }
}

export async function stageLorePaths(repositoryPath: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) {
    return
  }
  const { paths } = await resolveChangeRequest(repositoryPath, filePaths)
  await runLoreContentCall(repositoryPath, (lore, globals) => lore.fileStage(globals, { paths }))
}

/** `tracked` leaves new files unstaged; `all` stages them too. */
export async function stageLoreScope(
  repositoryPath: string,
  scope: 'all' | 'tracked'
): Promise<void> {
  if (scope === 'all') {
    await runLoreContentCall(repositoryPath, (lore, globals) =>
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
  if (filePaths.length === 0) {
    return
  }
  const { paths, status, names } = await resolveChangeRequest(repositoryPath, filePaths)
  await runLoreContentCall(repositoryPath, (lore, globals) => lore.fileUnstage(globals, { paths }))
  if (!status.files.some((file) => file.action === 'move' && file.staged && names(file.path))) {
    return
  }
  // Lore forgets an unstaged move and loses track of the path it left. Rebuilding its tracked
  // state finds that path again, but it also forgets every other move and unstages everything,
  // so the moves are declared again and what was to stay staged is staged again.
  await runLoreContentCall(repositoryPath, (lore, globals) =>
    lore.repositoryStatus(globals, { scan: true, reset: true })
  )
  for (const file of status.files) {
    if (file.action === 'move') {
      await runLoreContentCall(repositoryPath, (lore, globals) =>
        lore.fileDirtyMove(globals, { fromPath: file.fromPath, toPath: file.path })
      )
    }
  }
  const stillStaged = status.files
    .filter((file) => file.staged && !names(file.path))
    .map((file) => file.path)
  if (stillStaged.length > 0) {
    await runLoreContentCall(repositoryPath, (lore, globals) =>
      lore.fileStage(globals, { paths: stillStaged })
    )
  }
}

export async function discardLorePaths(repositoryPath: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) {
    return
  }
  const { paths, status } = await resolveChangeRequest(repositoryPath, filePaths)
  const added = new Set(
    status.files.filter((file) => file.action === 'add').map((file) => file.path)
  )
  const tracked = paths.filter((filePath) => !added.has(filePath))
  const untracked = paths.filter((filePath) => added.has(filePath))
  if (tracked.length > 0) {
    await runLoreContentCall(repositoryPath, (lore, globals) =>
      lore.fileReset(globals, { paths: tracked })
    )
  }
  if (untracked.length > 0) {
    // Purge deletes what it is pointed at, so it only ever gets files status lists as new.
    await runLoreContentCall(repositoryPath, (lore, globals) =>
      lore.fileReset(globals, { paths: untracked, purge: true })
    )
  }
}
