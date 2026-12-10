import { runLoreCall, runLoreContentCall } from './lore-sdk-call'
import type { LoreBranch } from './lore-types'

export async function listLoreBranches(repositoryPath: string): Promise<LoreBranch[]> {
  const events = await runLoreCall(repositoryPath, (lore, globals) => lore.branchList(globals, {}))
  const branches: LoreBranch[] = []
  for (const event of events) {
    if (event.tagName === 'branchListEntry') {
      branches.push({ name: event.data.name, current: event.data.isCurrent })
    }
  }
  return branches.sort((left, right) => (left.name < right.name ? -1 : 1))
}

/** Lore switches to a branch as it creates it. */
export async function createLoreBranch(repositoryPath: string, name: string): Promise<void> {
  await runLoreCall(repositoryPath, (lore, globals) => lore.branchCreate(globals, { branch: name }))
}

export async function switchLoreBranch(repositoryPath: string, name: string): Promise<void> {
  await runLoreContentCall(repositoryPath, (lore, globals) =>
    lore.branchSwitch(globals, { branch: name })
  )
}
