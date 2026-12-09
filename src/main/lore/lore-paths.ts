import { lstat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import {
  isPathAbsentError,
  validateGitRelativeFilePath
} from '../filesystem/local-file-io/filesystem-path-containment'

/**
 * Repository-relative paths that stay inside the repository on disk. Lore follows a symbolic link
 * when it reads, restores or deletes a path, so a link anywhere on the way is refused. Every path
 * is checked before the caller acts on the first one.
 */
export async function resolveLorePaths(
  repositoryPath: string,
  filePaths: string[]
): Promise<string[]> {
  const paths = filePaths.map((filePath) => validateGitRelativeFilePath(repositoryPath, filePath))
  for (const filePath of paths) {
    await refuseSymbolicLinks(repositoryPath, filePath)
  }
  return paths
}

async function refuseSymbolicLinks(repositoryPath: string, filePath: string): Promise<void> {
  let current = ''
  for (const name of filePath.split(sep)) {
    current = current ? join(current, name) : name
    let entry
    try {
      entry = await lstat(join(repositoryPath, current))
    } catch (error) {
      if (isPathAbsentError(error)) {
        // Nothing below a missing entry exists, so nothing below it can be a link.
        return
      }
      throw error
    }
    if (entry.isSymbolicLink()) {
      throw new Error(`Access denied: ${current} is a symbolic link`)
    }
  }
}
