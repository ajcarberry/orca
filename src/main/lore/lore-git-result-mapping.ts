import type { GitDiffResult } from '../../shared/git/diff/git-diff-compare-types'
import type {
  GitFileStatus,
  GitStatusEntry,
  GitStatusResult
} from '../../shared/git/status/git-status-types'
import type { LoreFileAction, LoreFileDiff, LoreStatus, LoreStatusFile } from './lore-types'

const FILE_STATUSES: Record<LoreFileAction, GitFileStatus> = {
  add: 'added',
  modify: 'modified',
  delete: 'deleted',
  move: 'renamed'
}

function toGitStatusEntry(file: LoreStatusFile): GitStatusEntry {
  // The panel lists a new file that is not staged as untracked.
  if (file.action === 'add' && !file.staged) {
    return { path: file.path, status: 'untracked', area: 'untracked' }
  }
  return {
    path: file.path,
    status: FILE_STATUSES[file.action],
    area: file.staged ? 'staged' : 'unstaged',
    ...(file.fromPath ? { oldPath: file.fromPath } : {})
  }
}

/**
 * A Lore status in the shape the Source Control panel reads. It carries no head or branch: the
 * panel records those on the workspace as a git commit and a git branch.
 */
export function toGitStatusResult(status: LoreStatus): GitStatusResult {
  return { entries: status.files.map(toGitStatusEntry), conflictOperation: 'unknown' }
}

export function toGitDiffResult(diff: LoreFileDiff): GitDiffResult {
  if (diff.kind !== 'text') {
    return {
      kind: 'binary',
      originalContent: '',
      modifiedContent: '',
      originalIsBinary: true,
      modifiedIsBinary: true,
      ...(diff.kind === 'too-large' ? { tooLarge: true } : {})
    }
  }
  return {
    kind: 'text',
    originalContent: diff.originalContent,
    modifiedContent: diff.modifiedContent,
    originalIsBinary: false,
    modifiedIsBinary: false
  }
}
