// @orca-isolated-worker
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { forkProcess } from '@orca/process-host/fork-process'
import type { lore as loreSdk } from '@lore-vcs/sdk'
import { LoreSharedStoreMode } from '@lore-vcs/sdk/types/enums'
import { transientLockRemovalOptions } from '../../shared/file-write/windows-transient-lock-removal'
import { createLoreProcessClient, type LoreProcessClient } from './lore-process-client'

// Lore keeps global state under HOME and reads it natively, so this process gets a throwaway home before the SDK loads.
const loreHome = mkdtempSync(join(tmpdir(), 'orca-lore-home-'))
process.env.HOME = loreHome
process.on('exit', () => rmSync(loreHome, transientLockRemovalOptions()))

const testFolders: string[] = []

/** Every Lore process a test starts inherits this process's HOME, so it must be the throwaway one. */
export function requireThrowawayLoreHome(): void {
  if (process.env.HOME === userInfo().homedir) {
    throw new Error('Lore tests must not run against the real home directory')
  }
}

async function loadLore(): Promise<typeof loreSdk> {
  requireThrowawayLoreHome()
  return (await import('@lore-vcs/sdk')).lore
}

/** The Lore process client, forking the entry from source; the app forks the built entry. */
export function createSourceLoreProcessClient(): LoreProcessClient {
  requireThrowawayLoreHome()
  return createLoreProcessClient(() =>
    forkProcess({
      modulePath: resolve('src/main/lore/lore-process-entry.ts'),
      execArgv: ['--import', 'tsx'],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      env: process.env
    })
  )
}

export type LoreTestRepository = {
  path: string
  write(file: string, content: string | Uint8Array): void
  remove(file: string): void
  /** Makes `file` a symbolic link to `target`. */
  link(file: string, target: string): void
  /** Renames on disk and tells Lore, which otherwise sees a delete and an add. */
  move(from: string, to: string): Promise<void>
  stage(files: string[]): Promise<void>
  commitAll(message: string): Promise<{ revision: string; revisionNumber: number }>
  latestRevision(): Promise<{ revisionNumber: number; message: string }>
  push(): Promise<void>
}

/**
 * A repository that keeps its store inside its own `.lore`, or in the shared store under the
 * throwaway home with `sharedStore`: offline by default, on a server when given a URL. `clone`
 * takes an existing repository from that URL.
 */
export async function createLoreTestRepository(options?: {
  url?: string
  clone?: boolean
  sharedStore?: boolean
}): Promise<LoreTestRepository> {
  const lore = await loadLore()
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-repo-')))
  testFolders.push(path)
  const globals = { repositoryPath: path, workingDirectory: path }
  const store = {
    useSharedStore: options?.sharedStore
      ? LoreSharedStoreMode.ENABLED
      : LoreSharedStoreMode.DISABLED
  }
  if (options?.url && options.clone) {
    await lore.repositoryClone(globals, { repositoryUrl: options.url, ...store }).collectAsync()
  } else if (options?.url) {
    await lore.repositoryCreate(globals, { repositoryUrl: options.url, ...store }).collectAsync()
  } else {
    await lore
      .repositoryCreate(
        { ...globals, offline: true },
        { repositoryUrl: 'orca-lore-test', ...store }
      )
      .collectAsync()
  }

  return {
    path,
    write(file, content) {
      mkdirSync(dirname(join(path, file)), { recursive: true })
      writeFileSync(join(path, file), content)
    },
    remove(file) {
      rmSync(join(path, file))
    },
    link(file, target) {
      symlinkSync(target, join(path, file))
    },
    async move(from, to) {
      renameSync(join(path, from), join(path, to))
      await lore.fileDirtyMove(globals, { fromPath: from, toPath: to }).collectAsync()
    },
    async stage(files) {
      await lore.fileStage(globals, { paths: files }).collectAsync()
    },
    async commitAll(message) {
      await lore.fileStage(globals, { paths: ['.'], scan: true }).collectAsync()
      const events = await lore.revisionCommit(globals, { message }).collectAsync()
      const committed = events.find((event) => event.tagName === 'revisionCommitRevision')
      if (!committed) {
        throw new Error('Lore reported no revision for the commit')
      }
      return { revision: committed.data.revision, revisionNumber: committed.data.revisionNumber }
    },
    async latestRevision() {
      const events = await lore.revisionHistory(globals, { length: 1 }).collectAsync()
      const entry = events.find((event) => event.tagName === 'revisionHistoryEntry')
      const message = events.find(
        (event) => event.tagName === 'metadata' && event.data.key === 'message'
      )
      if (!entry || message?.tagName !== 'metadata') {
        throw new Error('Lore reported no latest revision')
      }
      return { revisionNumber: entry.data.revisionNumber, message: String(message.data.value.data) }
    },
    async push() {
      await lore.branchPush(globals, {}).collectAsync()
    }
  }
}

/** A folder outside every test repository, removed with them. */
export function createLoreTestOutsideFolder(): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-outside-')))
  testFolders.push(path)
  return path
}

export async function removeLoreTestRepositories(): Promise<void> {
  for (const path of testFolders.splice(0)) {
    // Lore finishes its store writes in the background after a call returns.
    await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
