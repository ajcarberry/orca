import { EventEmitter } from 'node:events'
import type { forkProcess } from '@orca/process-host/fork-process'
import { WorkerThreadRequestQueue } from '../worker-threads/worker-thread-request-queue'
import type { WorkerRequestTransport } from '../worker-threads/worker-thread-transport'
import type {
  LoreOperationName,
  LoreOperations,
  LoreProcessRequest,
  LoreProcessResponse
} from './lore-operations'

type LoreProcess = ReturnType<typeof forkProcess>

export type LoreProcessClient = {
  call<Name extends LoreOperationName>(
    operation: Name,
    ...args: Parameters<LoreOperations[Name]>
  ): Promise<Awaited<ReturnType<LoreOperations[Name]>>>
  dispose(): void
}

const MINUTE_MS = 60_000

// Work on the local repository scales with its size, so it gets time. A call that asks the server
// can block for minutes when the server is gone, so remote state, which only asks, and a diff,
// which is bounded in size and may read from the server, get little.
const DEFAULT_CALL_TIMEOUT_MS = 10 * MINUTE_MS
const CALL_TIMEOUTS_MS: Partial<Record<LoreOperationName, number>> = {
  readLoreRemoteState: MINUTE_MS / 2,
  readLoreFileDiff: MINUTE_MS / 2,
  pushLoreBranch: 30 * MINUTE_MS,
  syncLoreRepository: 30 * MINUTE_MS
}

function loreProcessTransport(child: LoreProcess): WorkerRequestTransport {
  const events = new EventEmitter()
  const kill = (): void => {
    child.kill('SIGKILL')
  }
  // A process stuck in a Lore call cannot hear the IPC channel close.
  process.once('exit', kill)
  child.once('close', () => process.off('exit', kill))
  child.stderr?.on('data', (chunk) => console.error('[lore]', String(chunk).trimEnd()))
  child.on('message', (message) => events.emit('message', message))
  child.on('error', (error) => events.emit('error', error))
  child.on('exit', (code) => events.emit('exit', code ?? 1))
  return Object.assign(events, {
    postMessage(request: LoreProcessRequest): void {
      if (child.connected) {
        child.send(request, () => undefined)
      }
    },
    unref(): void {
      child.unref()
      child.channel?.unref()
    },
    async terminate(): Promise<number> {
      kill()
      return 0
    }
  })
}

/**
 * Runs Lore in its own process. A Lore call can block for minutes when its server goes away and
 * cannot be cancelled, so a call that passes its deadline ends with the process, and the next
 * call starts a new one.
 */
export function createLoreProcessClient(fork: () => LoreProcess): LoreProcessClient {
  const queue = new WorkerThreadRequestQueue<LoreProcessRequest, LoreProcessResponse>({
    factory: () => loreProcessTransport(fork()),
    idleTeardownMs: 60_000,
    maxConsecutiveDeaths: 2,
    createUnavailableError: (message) => new Error(message),
    describeTimeout: (timeoutMs) => `Lore did not answer within ${timeoutMs}ms`,
    describeExit: (code) => `The Lore process exited with code ${code}`,
    describeCrashLoop: (lastError) => `The Lore process keeps failing: ${lastError}`,
    onUnavailable: (error) => console.warn('[lore] The Lore process could not start', error)
  })

  async function call(operation: LoreOperationName, args: unknown[]): Promise<unknown> {
    const response = await queue.dispatch(
      (id) => ({ id, operation, args }),
      CALL_TIMEOUTS_MS[operation] ?? DEFAULT_CALL_TIMEOUT_MS
    )
    if (!response.ok) {
      throw new Error(response.message)
    }
    return response.value
  }

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the process runs the named operation with these arguments, so its answer has that operation's return type.
    call: (operation, ...args) => call(operation, args) as never,
    dispose: () => queue.dispose()
  }
}
