import { createLoreBranch, listLoreBranches, switchLoreBranch } from './lore-branches'
import { commitLoreStaged } from './lore-commit'
import { readLoreFileDiff } from './lore-file-diff'
import { readLoreHistory } from './lore-history'
import { countLoreInstanceChanges, createLoreInstance, deleteLoreInstance } from './lore-instances'
import { readLoreRemoteState } from './lore-remote-state'
import { pushLoreBranch, syncLoreRepository } from './lore-remote-sync'
import { discardLorePaths, stageLorePaths, stageLoreScope, unstageLorePaths } from './lore-staging'
import { readLoreStatus } from './lore-status'

/** What the app can ask the Lore process to do. */
export const LORE_OPERATIONS = {
  readLoreStatus,
  readLoreRemoteState,
  readLoreFileDiff,
  stageLorePaths,
  stageLoreScope,
  unstageLorePaths,
  discardLorePaths,
  commitLoreStaged,
  listLoreBranches,
  createLoreBranch,
  switchLoreBranch,
  readLoreHistory,
  pushLoreBranch,
  syncLoreRepository,
  createLoreInstance,
  countLoreInstanceChanges,
  deleteLoreInstance
}

export type LoreOperations = typeof LORE_OPERATIONS
export type LoreOperationName = keyof LoreOperations

export type LoreProcessRequest = { id: number; operation: LoreOperationName; args: unknown[] }

export type LoreProcessResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; message: string }
