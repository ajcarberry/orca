import { omitWorktreeRecordKey } from '../bounded-worktree-record'
import type { EditorSet } from '../types/editor-set-get'
import type { EditorSlice } from '../types/editor-slice'

export function createLoreIdentityState(
  set: EditorSet
): Pick<EditorSlice, 'loreIdentityByWorktree' | 'setLoreIdentity'> {
  return {
    loreIdentityByWorktree: {},
    setLoreIdentity: (worktreeId, identity) =>
      set((s) => {
        const current = s.loreIdentityByWorktree[worktreeId]
        if (
          current?.branchName === identity?.branchName &&
          current?.revisionNumber === identity?.revisionNumber
        ) {
          return s
        }
        return {
          loreIdentityByWorktree: identity
            ? { ...s.loreIdentityByWorktree, [worktreeId]: identity }
            : omitWorktreeRecordKey(s.loreIdentityByWorktree, worktreeId)
        }
      })
  }
}
