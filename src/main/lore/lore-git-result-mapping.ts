import type { GitDiffResult } from '../../shared/git/diff/git-diff-compare-types'
import type { GitHistoryItem, GitHistoryResult } from '../../shared/git/history/git-history-types'
import type {
  GitFileStatus,
  GitStatusEntry,
  GitStatusResult,
  GitUpstreamStatus
} from '../../shared/git/status/git-status-types'
import type { LoreRemoteState } from '../../shared/lore/lore-remote-state'
import type {
  LoreFileAction,
  LoreFileDiff,
  LoreRevision,
  LoreStatus,
  LoreStatusFile
} from './lore-types'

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
 * A Lore status in the shape the Source Control panel reads. Its branch and revision go in `lore`,
 * never in head or branch: the panel records those on the workspace as a git commit and a git branch.
 */
export function toGitStatusResult(status: LoreStatus): GitStatusResult {
  return {
    entries: status.files.map(toGitStatusEntry),
    conflictOperation: 'unknown',
    lore: { branchName: status.branchName, revisionNumber: status.revisionNumber }
  }
}

/** Lore says only whether each side is ahead, so the git counts stay 0 and the state rides along. */
export function toGitUpstreamStatus(remote: LoreRemoteState): GitUpstreamStatus {
  return { hasUpstream: remote.state !== 'none', ahead: 0, behind: 0, loreRemoteState: remote }
}

function toGitHistoryItem(revision: LoreRevision): GitHistoryItem {
  return {
    id: revision.revision,
    displayId: `r${revision.revisionNumber}`,
    parentIds: revision.parent ? [revision.parent] : [],
    subject: revision.message.split('\n', 1)[0],
    message: revision.message,
    timestamp: revision.timestamp
  }
}

/**
 * One page of at most `limit` revisions, newest first; a revision past the page means more exist.
 * Lore has no upstream refs, so nothing is incoming or outgoing.
 */
export function toGitHistoryResult(revisions: LoreRevision[], limit: number): GitHistoryResult {
  return {
    items: revisions.slice(0, limit).map(toGitHistoryItem),
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: revisions.length > limit,
    limit
  }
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
