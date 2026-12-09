export type LoreFileAction = 'add' | 'modify' | 'delete' | 'move'

export type LoreStatusFile = {
  path: string
  action: LoreFileAction
  /** Set for a move: the path the file had in the current revision. */
  fromPath?: string
  /** Lore stages a path as a whole, so a file is never both staged and unstaged. */
  staged: boolean
}

export type LoreRevisionIdentity = {
  branchName: string
  revision: string
  revisionNumber: number
}

export type LoreStatus = LoreRevisionIdentity & { files: LoreStatusFile[] }

export type LoreRemoteState =
  | { state: 'none' }
  | { state: 'unreachable' }
  | { state: 'not-signed-in' }
  | { state: 'tracked'; localAhead: boolean; remoteAhead: boolean }

export type LoreFileDiff =
  | { kind: 'text'; patch: string; originalContent: string; modifiedContent: string }
  | { kind: 'binary' }
  | { kind: 'too-large' }

export type LoreBranch = { name: string; current: boolean }

export type LoreRevision = {
  revision: string
  revisionNumber: number
  message: string
  /** Epoch milliseconds. */
  timestamp: number
}

export type LoreRemoteSyncResult =
  | { outcome: 'done'; revisionNumber: number }
  | { outcome: 'no-remote' }
