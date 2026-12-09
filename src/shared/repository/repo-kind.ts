import type { RepoKind } from './repo-types'

/** Any record carrying a project kind; rows that cross a wire hold it as a plain string. */
type RepoKindSource = { kind?: string | null }

/** A record saved before kinds existed has none and is git; any other value Orca does not know is never git. */
export function getRepoKind(repo: RepoKindSource): RepoKind {
  if (repo.kind === undefined || repo.kind === null || repo.kind === 'git') {
    return 'git'
  }
  return repo.kind === 'lore' ? 'lore' : 'folder'
}

/** Git repos get a workspace per git worktree; folder and Lore projects use the folder itself. */
export function getRepoWorkspaceLayout(repo: RepoKindSource): 'git' | 'folder' {
  return getRepoKind(repo) === 'git' ? 'git' : 'folder'
}

/** True for every project with the folder workspace layout, Lore projects included. */
export function isFolderRepo(repo: RepoKindSource): boolean {
  return getRepoWorkspaceLayout(repo) === 'folder'
}

export function isGitRepoKind(repo: RepoKindSource): boolean {
  return getRepoKind(repo) === 'git'
}

export function isLoreRepo(repo: RepoKindSource): boolean {
  return getRepoKind(repo) === 'lore'
}

/** Whether the Source Control panel can show changes for the project: git, or Lore while Lore support is on. */
export function hasWorkingTreeSourceControl(repo: RepoKindSource, loreEnabled: boolean): boolean {
  return isGitRepoKind(repo) || (isLoreRepo(repo) && loreEnabled)
}

const REPO_KIND_LABELS: Record<RepoKind, string> = { git: 'Git', folder: 'Folder', lore: 'Lore' }

export function getRepoKindLabel(repo: RepoKindSource): string {
  return REPO_KIND_LABELS[getRepoKind(repo)]
}
