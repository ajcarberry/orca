import type { lore, LoreFluentApi } from '@lore-vcs/sdk'
import type { LoreGlobalArgs } from '@lore-vcs/sdk/types/args'
import type { LoreEvent } from '@lore-vcs/sdk/types/events'

type LoreSdk = { lore: typeof lore }

let loreSdk: Promise<LoreSdk> | undefined

// The SDK loads its native library on import, so it is imported on first use: nothing loads while Lore is unused.
function loadLoreSdk(): Promise<LoreSdk> {
  loreSdk ??= import('@lore-vcs/sdk').catch((error: unknown) => {
    throw new Error('Lore is not supported on this platform', { cause: error })
  })
  return loreSdk
}

export async function runLoreCall(
  repositoryPath: string,
  start: (sdk: typeof lore, globals: LoreGlobalArgs) => LoreFluentApi
): Promise<LoreEvent[]> {
  const sdk = await loadLoreSdk()
  // Without workingDirectory Lore resolves relative paths against the process cwd and ignores them.
  return start(sdk.lore, { repositoryPath, workingDirectory: repositoryPath }).collectAsync()
}

/** Lore's error code for a failed call, read by shape because the SDK class comes from a lazy import. */
export function loreErrorCode(error: unknown): number | undefined {
  return error instanceof Error && 'returnCode' in error && typeof error.returnCode === 'number'
    ? error.returnCode
    : undefined
}

/** Lore's own message for a failed call, without the source locations its error text appends. */
export function loreErrorMessage(error: unknown): string {
  if (
    error instanceof Error &&
    'errorDetail' in error &&
    typeof error.errorDetail === 'object' &&
    error.errorDetail !== null &&
    'message' in error.errorDetail &&
    typeof error.errorDetail.message === 'string' &&
    error.errorDetail.message
  ) {
    return error.errorDetail.message
  }
  return error instanceof Error ? error.message : String(error)
}
