import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LoreFileAction } from '@lore-vcs/sdk/types/enums'
import { validateGitRelativeFilePath } from '../filesystem/local-file-io/filesystem-path-containment'
import { runLoreCall } from './lore-sdk-call'
import type { LoreFileDiff } from './lore-types'

const BINARY_PATCH = 'Binary files differ\n'
// Lore refuses to diff a file past this size.
const MAX_DIFF_FILE_BYTES = 8 * 1024 * 1024

/** `fromPath` is the path a moved file had in the current revision. */
export async function readLoreFileDiff(
  repositoryPath: string,
  requestedPath: string,
  requestedFromPath?: string
): Promise<LoreFileDiff> {
  const filePath = validateGitRelativeFilePath(repositoryPath, requestedPath)
  const fromPath =
    requestedFromPath === undefined
      ? undefined
      : validateGitRelativeFilePath(repositoryPath, requestedFromPath)
  const size = await stat(join(repositoryPath, filePath)).then(
    (file) => file.size,
    () => 0
  )
  if (size > MAX_DIFF_FILE_BYTES) {
    return { kind: 'too-large' }
  }
  // One revision for the patch and the original, so a commit in between cannot mix two snapshots.
  const revision = await readCurrentRevision(repositoryPath)
  const events = await runLoreCall(repositoryPath, (lore, globals) =>
    lore.fileDiff(globals, { paths: [filePath], sourceRevision: revision })
  )
  const diff = events.find((event) => event.tagName === 'fileDiff')?.data
  if (diff?.patch === BINARY_PATCH) {
    return { kind: 'binary' }
  }

  const originalPath = fromPath ?? (diff?.action === LoreFileAction.ADD ? undefined : filePath)
  const [originalContent, modifiedContent] = await Promise.all([
    originalPath ? readRevisionFile(repositoryPath, originalPath, revision) : '',
    diff?.action === LoreFileAction.DELETE ? '' : readFile(join(repositoryPath, filePath), 'utf8')
  ])
  return { kind: 'text', patch: diff?.patch ?? '', originalContent, modifiedContent }
}

async function readCurrentRevision(repositoryPath: string): Promise<string> {
  const events = await runLoreCall(repositoryPath, (lore, globals) =>
    lore.repositoryStatus(globals, { revisionOnly: true })
  )
  const revision = events.find((event) => event.tagName === 'repositoryStatusRevision')?.data
  if (!revision) {
    throw new Error('Lore reported no current revision')
  }
  return revision.revision
}

async function readRevisionFile(
  repositoryPath: string,
  filePath: string,
  revision: string
): Promise<string> {
  // Lore writes the revision's copy to a path of our choosing; the checkout is not touched.
  const exportDirectory = await mkdtemp(join(tmpdir(), 'orca-lore-diff-'))
  try {
    const output = join(exportDirectory, 'original')
    await runLoreCall(repositoryPath, (lore, globals) =>
      lore.fileWrite(globals, { path: filePath, revision, output })
    )
    return await readFile(output, 'utf8')
  } finally {
    await rm(exportDirectory, { recursive: true, force: true })
  }
}
