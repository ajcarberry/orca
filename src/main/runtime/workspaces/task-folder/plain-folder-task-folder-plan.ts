import fs from 'node:fs/promises'
import path from 'node:path'
import type { TaskFolderMemberCheckout } from '../../../../shared/project/task-folder/task-folder-types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { LoreVcsSettings } from '../../../../shared/lore/lore-vcs-settings'
import {
  createLoreWorkspaceTaskFolder,
  createsLoreWorkspaces,
  deleteLoreWorkspaceFolder,
  type LoreWorkspaceTaskFolder
} from '../../../lore/lore-workspaces'
import {
  computeWorkspaceRoot,
  getWorktreePathSettings
} from '../../../ipc/worktrees/paths/worktree-logic'
import { finishWorktreeNameSegment } from '../../../ipc/worktrees/paths/worktree-name-sanitization'
import { foldLatinAccents } from '../../../../shared/text/latin-accent-folding'
import { resolveProjectPrimaryMembersForWorktree } from './project-worktree-companion-members'
import { materializePlainFolderTaskFolder } from './plain-folder-task-folder'
import { cleanupCompanionMembersForWorktree } from './project-worktree-companion-cleanup'

type WorktreePathSettingsInput = Parameters<typeof getWorktreePathSettings>[1]

type PlainFolderTaskFolder = {
  taskFolderId: string
  taskFolderRoot: string
  members: TaskFolderMemberCheckout[]
}
export type MaterializedFolderTaskFolder = PlainFolderTaskFolder | LoreWorkspaceTaskFolder

function sanitizeWorkspaceSegment(raw: string, fallback: string): string {
  const cleaned = foldLatinAccents(raw)
    .trim()
    .toLowerCase()
    .replaceAll(/[\\/\s]+/g, '-')
    .replaceAll(/[^a-z0-9._-]+/g, '-')
  return finishWorktreeNameSegment(cleaned, process.platform) || fallback
}

function sanitizeBranchName(raw: string, fallback: string): string {
  const cleaned = foldLatinAccents(raw)
    .trim()
    .replaceAll(/\s+/g, '-')
    .replaceAll(/[^a-zA-Z0-9._/-]+/g, '-')
    .split('/')
    .map((segment) => finishWorktreeNameSegment(segment, process.platform))
    .filter(Boolean)
    .join('/')
  return cleaned || fallback
}

/** Computes a unique TaskFolder root path under the configured workspace root for a plain-folder project. */
export async function resolvePlainFolderTaskRootPath(args: {
  repo: Repo
  settings: WorktreePathSettingsInput
  requestedName?: string
  fallbackId: string
}): Promise<{ taskRootPath: string; branchName: string }> {
  const pathSettings = getWorktreePathSettings(args.repo, args.settings)
  const workspaceRoot = computeWorkspaceRoot(args.repo.path, pathSettings)
  const shortId = args.fallbackId.replaceAll(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'task'
  const baseSegment = sanitizeWorkspaceSegment(args.requestedName ?? '', `workspace-${shortId}`)
  const baseBranchName = sanitizeBranchName(args.requestedName ?? '', `workspace-${shortId}`)

  await fs.mkdir(workspaceRoot, { recursive: true })
  let candidate = path.join(workspaceRoot, baseSegment)
  let branchName = baseBranchName
  let suffix = 2
  while (true) {
    try {
      // Exclusive mkdir atomically claims the directory so concurrent creates cannot share a root.
      await fs.mkdir(candidate)
      return { taskRootPath: candidate, branchName }
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'EEXIST' &&
        suffix < 10_000
      ) {
        candidate = path.join(workspaceRoot, `${baseSegment}-${suffix}`)
        branchName = `${baseBranchName}-${suffix}`
        suffix += 1
        continue
      }
      throw error
    }
  }
}

// Lore claims the folder and the branch itself, so a Lore workspace is given its names to try in turn.
const LORE_WORKSPACE_CANDIDATES = 100

/** The folders and branch names a new Lore workspace tries in turn, named as a task root is. */
export function loreWorkspaceCandidates(args: {
  repo: Repo
  settings: WorktreePathSettingsInput
  requestedName?: string
  fallbackId: string
}): { path: string; branchName: string }[] {
  const workspaceRoot = computeWorkspaceRoot(
    args.repo.path,
    getWorktreePathSettings(args.repo, args.settings)
  )
  const shortId = args.fallbackId.replaceAll(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'task'
  const segment = sanitizeWorkspaceSegment(args.requestedName ?? '', `workspace-${shortId}`)
  const branchName = sanitizeBranchName(args.requestedName ?? '', `workspace-${shortId}`)
  return Array.from({ length: LORE_WORKSPACE_CANDIDATES }, (_, index) => {
    const suffix = index === 0 ? '' : `-${index + 1}`
    return { path: path.join(workspaceRoot, segment + suffix), branchName: branchName + suffix }
  })
}

/** Materializes a Lore project's working copy, or a plain-folder multi-repo TaskFolder for a local multi-repo Project; returns null otherwise. */
export async function maybeMaterializePlainFolderTaskFolder(args: {
  store: Parameters<typeof resolveProjectPrimaryMembersForWorktree>[0]
  repo: Repo
  settings: WorktreePathSettingsInput & LoreVcsSettings
  requestedName?: string
  baseBranch?: string
  memberBaseBranches?: Record<string, string>
  fallbackId: string
}): Promise<MaterializedFolderTaskFolder | null> {
  if (createsLoreWorkspaces(args.repo, args.settings)) {
    return createLoreWorkspaceTaskFolder(
      args.repo.path,
      loreWorkspaceCandidates(args),
      args.baseBranch
    )
  }
  if (getRepoExecutionHostId(args.repo) !== LOCAL_EXECUTION_HOST_ID) {
    return null
  }
  const plan = resolveProjectPrimaryMembersForWorktree(args.store, args.repo)
  if (!plan) {
    return null
  }
  const { taskRootPath, branchName } = await resolvePlainFolderTaskRootPath({
    repo: args.repo,
    settings: args.settings,
    requestedName: args.requestedName,
    fallbackId: args.fallbackId
  })
  return materializePlainFolderTaskFolder({
    plan,
    taskRootPath,
    branchName,
    baseBranch: args.baseBranch,
    memberBaseBranches: args.memberBaseBranches
  })
}

export function taskFolderMetaFields(
  materialized: MaterializedFolderTaskFolder | null,
  preferredDisplayName?: string
): Partial<{
  taskFolderId: string
  taskFolderRoot: string
  taskFolderMembers: TaskFolderMemberCheckout[]
  displayName: string
}> {
  const displayName =
    preferredDisplayName || (materialized ? path.basename(materialized.taskFolderRoot) : '')
  return {
    ...(preferredDisplayName !== undefined ? { displayName } : {}),
    ...(materialized && 'members' in materialized
      ? {
          taskFolderId: materialized.taskFolderId,
          taskFolderRoot: materialized.taskFolderRoot,
          taskFolderMembers: materialized.members
        }
      : {}),
    // A Lore workspace stores no members: task folder cleanup would take even an empty list as its own.
    ...(materialized && !('members' in materialized)
      ? { taskFolderRoot: materialized.taskFolderRoot }
      : {})
  }
}

/** Runs `persist` and rolls back a materialized folder if persistence throws. */
export async function persistWithTaskFolderRollback<T>(
  materialized: MaterializedFolderTaskFolder | null,
  persist: () => T
): Promise<T> {
  try {
    return persist()
  } catch (error) {
    if (materialized && !('members' in materialized)) {
      await deleteLoreWorkspaceFolder(
        materialized.loreRepositoryPath,
        materialized.taskFolderRoot,
        true
      ).catch(() => undefined)
    } else if (materialized) {
      await cleanupCompanionMembersForWorktree({
        taskFolderRoot: materialized.taskFolderRoot,
        members: materialized.members,
        anchorCheckoutPath: '',
        force: true,
        forceBranchDelete: true,
        deleteBranch: true
      }).catch(() => undefined)
    }
    throw error
  }
}
