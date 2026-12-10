import fs from 'node:fs/promises'
import path from 'node:path'
import type { TaskFolderMemberCheckout } from '../../../../shared/project/task-folder/task-folder-types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import { createsLoreWorkspaces } from '../../../../shared/lore/lore-workspace'
import type { LoreVcsSettings } from '../../../../shared/lore/lore-vcs-settings'
import { createLoreWorkspaceFolder, deleteLoreWorkspaceFolder } from '../../../lore/lore-workspaces'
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
/** A Lore working copy the workspace owns; Lore deletes it, never the task folder cleanup. */
type LoreWorkspaceTaskFolder = { taskFolderRoot: string; loreRepositoryPath: string }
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

type TaskRootNameArgs = {
  repo: Repo
  settings: WorktreePathSettingsInput
  requestedName?: string
  fallbackId: string
}

// A taken name gets `-2`, `-3`, … after it.
const MAX_TASK_ROOT_SUFFIX = 10_000

/** The workspace root and the first task root name for a new workspace of a plain-folder project. */
function taskRootNaming(args: TaskRootNameArgs): {
  workspaceRoot: string
  candidate: (suffix?: number) => { path: string; branchName: string }
} {
  const pathSettings = getWorktreePathSettings(args.repo, args.settings)
  const workspaceRoot = computeWorkspaceRoot(args.repo.path, pathSettings)
  const shortId = args.fallbackId.replaceAll(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'task'
  const baseSegment = sanitizeWorkspaceSegment(args.requestedName ?? '', `workspace-${shortId}`)
  const baseBranchName = sanitizeBranchName(args.requestedName ?? '', `workspace-${shortId}`)
  return {
    workspaceRoot,
    candidate: (suffix) => ({
      path: path.join(workspaceRoot, suffix ? `${baseSegment}-${suffix}` : baseSegment),
      branchName: suffix ? `${baseBranchName}-${suffix}` : baseBranchName
    })
  }
}

/** Computes a unique TaskFolder root path under the configured workspace root for a plain-folder project. */
export async function resolvePlainFolderTaskRootPath(
  args: TaskRootNameArgs
): Promise<{ taskRootPath: string; branchName: string }> {
  const { workspaceRoot, candidate } = taskRootNaming(args)
  await fs.mkdir(workspaceRoot, { recursive: true })
  for (let suffix = 1; ; suffix += 1) {
    const { path: taskRootPath, branchName } = candidate(suffix === 1 ? undefined : suffix)
    try {
      // Exclusive mkdir atomically claims the directory so concurrent creates cannot share a root.
      await fs.mkdir(taskRootPath)
      return { taskRootPath, branchName }
    } catch (error) {
      const taken = error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST'
      if (!taken || suffix + 1 >= MAX_TASK_ROOT_SUFFIX) {
        throw error
      }
    }
  }
}

// Lore claims the folder and the branch itself, so its candidates are only names; a few suffice.
const LORE_WORKSPACE_CANDIDATES = 100

async function createLoreWorkspaceTaskFolder(
  args: TaskRootNameArgs & { baseBranch?: string }
): Promise<LoreWorkspaceTaskFolder> {
  if (args.baseBranch) {
    throw new Error(
      'A Lore workspace starts at the project’s current revision; it cannot take a base branch'
    )
  }
  const { workspaceRoot, candidate } = taskRootNaming(args)
  await fs.mkdir(workspaceRoot, { recursive: true })
  const candidates = Array.from({ length: LORE_WORKSPACE_CANDIDATES }, (_, index) =>
    candidate(index === 0 ? undefined : index + 1)
  )
  const created = await createLoreWorkspaceFolder(args.repo.path, candidates)
  return { taskFolderRoot: created.path, loreRepositoryPath: args.repo.path }
}

/**
 * Materializes the folder a new workspace of a local folder project owns: a Lore working copy for a
 * Lore project while Lore is on, or a plain-folder multi-repo TaskFolder when the folder repo belongs
 * to a local multi-repo Project. Returns null when the workspace owns no folder.
 */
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
    return createLoreWorkspaceTaskFolder(args)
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
