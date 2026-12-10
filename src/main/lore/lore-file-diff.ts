import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LoreErrorCode } from '@lore-vcs/sdk/types/enums'
import { isBinaryBuffer } from '../../shared/file-preview/binary-buffer'
import {
  isPathAbsentError,
  validateGitRelativeFilePath
} from '../filesystem/local-file-io/filesystem-path-containment'
import { resolveLorePaths } from './lore-paths'
import { loreErrorCode, runLoreCall, runLoreRemoteCall } from './lore-sdk-call'
import { readLoreRevision } from './lore-status'
import type { LoreFileDiff } from './lore-types'

const BINARY_PATCH = 'Binary files differ\n'
// Lore refuses to diff a working file past this size, and takes minutes over an original that large.
const MAX_DIFF_FILE_BYTES = 8 * 1024 * 1024

/** `fromPath` is the path a moved file had in the current revision; it is read from there only. */
export async function readLoreFileDiff(
  repositoryPath: string,
  requestedPath: string,
  requestedFromPath?: string
): Promise<LoreFileDiff> {
  const [filePath] = await resolveLorePaths(repositoryPath, [requestedPath])
  const originalPath =
    requestedFromPath === undefined
      ? filePath
      : validateGitRelativeFilePath(repositoryPath, requestedFromPath)
  // One revision for the patch and the original, so a commit in between cannot mix two snapshots.
  const { revision } = await readLoreRevision(repositoryPath)
  const [originalSize, modifiedSize] = await Promise.all([
    readRevisionFileSize(repositoryPath, originalPath, revision),
    readWorkingFileSize(join(repositoryPath, filePath))
  ])
  if ((originalSize ?? 0) > MAX_DIFF_FILE_BYTES || (modifiedSize ?? 0) > MAX_DIFF_FILE_BYTES) {
    return { kind: 'too-large' }
  }

  let run = runLoreCall
  let original: Buffer = Buffer.alloc(0)
  if (originalSize !== undefined) {
    try {
      original = await readRevisionFile(run, repositoryPath, originalPath, revision)
    } catch (error) {
      if (loreErrorCode(error) !== LoreErrorCode.ADDRESS_NOT_FOUND) {
        throw error
      }
      // The revision's content is not on this machine, so it and the patch come from the server.
      run = runLoreRemoteCall
      original = await readRevisionFile(run, repositoryPath, originalPath, revision)
    }
  }
  const modified =
    modifiedSize === undefined ? Buffer.alloc(0) : await readFile(join(repositoryPath, filePath))
  // Lore only calls a modified file binary; an added or deleted one comes back as a text patch.
  if (isBinaryBuffer(original) || isBinaryBuffer(modified)) {
    return { kind: 'binary' }
  }
  const events = await run(repositoryPath, (lore, globals) =>
    lore.fileDiff(globals, { paths: [filePath], sourceRevision: revision })
  )
  const patch = events.find((event) => event.tagName === 'fileDiff')?.data.patch ?? ''
  if (patch === BINARY_PATCH) {
    return { kind: 'binary' }
  }
  return {
    kind: 'text',
    patch,
    originalContent: original.toString('utf8'),
    modifiedContent: modified.toString('utf8')
  }
}

/** The size the file has in the revision, or undefined when the revision has no such file. */
async function readRevisionFileSize(
  repositoryPath: string,
  filePath: string,
  revision: string
): Promise<number | undefined> {
  const events = await runLoreCall(repositoryPath, (lore, globals) =>
    lore.fileInfo(globals, { paths: [filePath], revision })
  )
  const info = events.find((event) => event.tagName === 'fileInfo')?.data
  return info && !info.flagAdded ? info.size : undefined
}

/** The size of the file on disk, or undefined when no file is there. */
async function readWorkingFileSize(absolutePath: string): Promise<number | undefined> {
  try {
    const entry = await stat(absolutePath)
    return entry.isFile() ? entry.size : undefined
  } catch (error) {
    if (isPathAbsentError(error)) {
      return undefined
    }
    throw error
  }
}

async function readRevisionFile(
  run: typeof runLoreCall,
  repositoryPath: string,
  filePath: string,
  revision: string
): Promise<Buffer> {
  // Lore writes the revision's copy to a path of our choosing; the checkout is not touched.
  const exportDirectory = await mkdtemp(join(tmpdir(), 'orca-lore-diff-'))
  try {
    const output = join(exportDirectory, 'original')
    await run(repositoryPath, (lore, globals) =>
      lore.fileWrite(globals, { path: filePath, revision, output })
    )
    return await readFile(output)
  } finally {
    await rm(exportDirectory, { recursive: true, force: true })
  }
}
