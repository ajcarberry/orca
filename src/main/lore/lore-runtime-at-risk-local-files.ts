import type { WorktreeAtRiskLocalFiles } from '../../shared/worktree/removal/at-risk-local-files'
import { getLoreProcessClient } from './lore-process'

// As many as git's answer names.
const SAMPLE_PATH_LIMIT = 3
const MAX_RETURNED_PATHS = 200

/** Deleting a Lore workspace deletes its folder, so what it loses is every uncommitted change. */
export async function readLoreRuntimeAtRiskLocalFiles(
  repositoryPath: string
): Promise<WorktreeAtRiskLocalFiles> {
  const { files } = await getLoreProcessClient(repositoryPath).call(
    'readLoreStatus',
    repositoryPath
  )
  const paths = files.map((file) => file.path)
  return {
    count: paths.length,
    samplePaths: paths.slice(0, SAMPLE_PATH_LIMIT),
    paths: paths.slice(0, MAX_RETURNED_PATHS),
    complete: true
  }
}
