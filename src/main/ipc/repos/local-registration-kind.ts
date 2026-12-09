import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { RepoKind } from '../../../shared/repository/repo-types'

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

/** Lore keeps a repository's state in `.lore`; `.urc` is the name older clients used. A folder with its own `.git` is a git repository even with a Lore marker beside it. */
async function isLoreRepository(folderPath: string): Promise<boolean> {
  const [lore, urc, git] = await Promise.all(
    ['.lore', '.urc', '.git'].map((entry) => exists(join(folderPath, entry)))
  )
  return (lore || urc) && !git
}

/**
 * The kind a local folder registers as. A Lore repository registers as lore whichever of git or
 * folder was asked for, because the add flows only ever ask for those two.
 */
export async function resolveLocalRegistrationKind(
  folderPath: string,
  requestedKind: unknown,
  loreEnabled: boolean
): Promise<{ kind: RepoKind } | { error: string }> {
  const requested = requestedKind ?? 'git'
  if (requested !== 'git' && requested !== 'folder') {
    return { error: `Unknown project kind: ${String(requested)}` }
  }
  if (loreEnabled && (await isLoreRepository(folderPath))) {
    return { kind: 'lore' }
  }
  return { kind: requested }
}
