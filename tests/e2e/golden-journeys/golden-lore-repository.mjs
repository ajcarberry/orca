// Runs as a child process, so Lore's native library and the HOME it keeps state under stay out of the Playwright worker.
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const { lore } = require('@lore-vcs/sdk')
const { LoreSharedStoreMode } = require('@lore-vcs/sdk/types/enums')

const [command, repositoryPath] = process.argv.slice(2)
const globals = { repositoryPath, workingDirectory: repositoryPath }

function write(file, content) {
  mkdirSync(dirname(join(repositoryPath, file)), { recursive: true })
  writeFileSync(join(repositoryPath, file), content)
}

if (command === 'seed' || command === 'seed-shared') {
  // One committed file; `seed` then edits it for the journey to stage and commit.
  // `seed-shared` keeps the store under HOME, so the repository can have workspaces.
  await lore
    .repositoryCreate(
      { ...globals, offline: true },
      {
        repositoryUrl: 'orca-e2e-lore',
        useSharedStore:
          command === 'seed-shared' ? LoreSharedStoreMode.ENABLED : LoreSharedStoreMode.DISABLED
      }
    )
    .collectAsync()
  write('src/index.ts', 'export const hello = "world"\n')
  await lore.fileStage(globals, { paths: ['.'], scan: true }).collectAsync()
  await lore.revisionCommit(globals, { message: 'initial' }).collectAsync()
  if (command === 'seed') {
    write('src/index.ts', 'export const hello = "golden lore loop"\n')
  }
} else if (command === 'inspect') {
  const history = await lore.revisionHistory(globals, { length: 1 }).collectAsync()
  const status = await lore.repositoryStatus(globals, { scan: true, staged: true }).collectAsync()
  console.log(
    JSON.stringify({
      revisionNumber: history.find((event) => event.tagName === 'revisionHistoryEntry').data
        .revisionNumber,
      message: history.find((event) => event.tagName === 'metadata' && event.data.key === 'message')
        .data.value.data,
      changedFiles: status.filter((event) => event.tagName === 'repositoryStatusFile').length
    })
  )
} else {
  throw new Error(`Unknown command: ${command}`)
}
