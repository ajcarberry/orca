import { access, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { createLoreBranch, listLoreBranches } from './lore-branches'
import { loreErrorMessage, runLoreCall, runLoreContentCall } from './lore-sdk-call'
import { readLoreStatus } from './lore-status'

/** Where a working copy goes and the branch it starts on. */
export type LoreInstanceCandidate = { path: string; branchName: string }

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

/** Lore's refusals that mean nothing but "this repository or this place cannot hold a working copy". */
function describeCloneRefusal(error: unknown): Error | undefined {
  const message = loreErrorMessage(error)
  if (message.includes('only an instance on a shared store can be cloned')) {
    return new Error(
      'This Lore repository keeps its own store, so it cannot have more workspaces',
      { cause: error }
    )
  }
  if (message.includes('inside the working tree')) {
    return new Error('A Lore workspace cannot be inside its repository', { cause: error })
  }
  if (message.includes('by sharing data blocks')) {
    return new Error('A Lore workspace must be on the same disk as its repository', {
      cause: error
    })
  }
  return undefined
}

async function listInstancePaths(repositoryPath: string): Promise<string[]> {
  const events = await runLoreCall(repositoryPath, (lore, globals) =>
    lore.repositoryInstanceList(globals, {})
  )
  return events.flatMap((event) =>
    event.tagName === 'repositoryInstance' ? [event.data.path] : []
  )
}

async function removeInstance(instancePath: string): Promise<void> {
  await runLoreCall(instancePath, (lore, globals) => lore.repositoryInstanceDelete(globals, {}))
}

/**
 * A second working copy of the repository at `sourcePath`: clean, at the source's revision, on a
 * new branch. Takes the first candidate whose folder and branch name are both free. Lore refuses a
 * folder or a branch name that is taken, so two requests at once cannot end up sharing either.
 */
export async function createLoreInstance(
  sourcePath: string,
  candidates: LoreInstanceCandidate[]
): Promise<LoreInstanceCandidate> {
  for (const candidate of candidates) {
    const branches = await listLoreBranches(sourcePath)
    if (
      branches.some((branch) => branch.name === candidate.branchName) ||
      (await exists(candidate.path))
    ) {
      continue
    }
    try {
      await runLoreContentCall(sourcePath, (lore, globals) =>
        lore.repositoryInstanceClone(globals, { targetPath: candidate.path })
      )
    } catch (error) {
      const refusal = describeCloneRefusal(error)
      if (refusal) {
        throw refusal
      }
      // Lore's "invalid arguments" is its refusal of the folder: another request took it just now.
      if (loreErrorMessage(error).includes('invalid arguments')) {
        continue
      }
      throw error
    }
    try {
      // The clone carries the source's staged, changed and new files; a workspace starts without them.
      await runLoreContentCall(candidate.path, (lore, globals) =>
        lore.fileUnstage(globals, { paths: ['.'] })
      )
      await runLoreContentCall(candidate.path, (lore, globals) =>
        lore.fileReset(globals, { paths: ['.'], purge: true })
      )
      await createLoreBranch(candidate.path, candidate.branchName)
    } catch (error) {
      await removeInstance(candidate.path)
      // Another request created this branch between the check above and now.
      if (loreErrorMessage(error).includes('already exists')) {
        continue
      }
      throw error
    }
    return candidate
  }
  throw new Error('No free name is left for a new Lore workspace')
}

/** The path as the file system names it, or as given when nothing is there. */
async function canonicalPath(path: string): Promise<string> {
  return realpath(path).catch(() => path)
}

/** Whether the repository at `rootPath` lists a working copy at `instancePath` that is not itself. */
async function isOtherInstance(rootPath: string, instancePath: string): Promise<boolean> {
  const [root, instance] = await Promise.all([canonicalPath(rootPath), canonicalPath(instancePath)])
  if (root === instance) {
    return false
  }
  const listed = await Promise.all((await listInstancePaths(rootPath)).map(canonicalPath))
  return listed.includes(instance)
}

/** How many files a working copy of the repository at `rootPath` has changed, staged or not; none for a path that is not one. */
export async function countLoreInstanceChanges(
  rootPath: string,
  instancePath: string
): Promise<number> {
  if (!(await isOtherInstance(rootPath, instancePath)) || !(await exists(instancePath))) {
    return 0
  }
  return (await readLoreStatus(instancePath)).files.length
}

/**
 * Removes a working copy the repository at `rootPath` lists at `instancePath`, with its folder and
 * whatever is uncommitted in it; one whose folder is already gone is only forgotten. The repository
 * itself, and a folder it does not list, are left alone.
 */
export async function deleteLoreInstance(rootPath: string, instancePath: string): Promise<void> {
  if (!(await isOtherInstance(rootPath, instancePath))) {
    return
  }
  if (await exists(join(instancePath, '.lore'))) {
    await removeInstance(instancePath)
    return
  }
  await runLoreCall(rootPath, (lore, globals) => lore.repositoryInstancePrune(globals, {}))
}
