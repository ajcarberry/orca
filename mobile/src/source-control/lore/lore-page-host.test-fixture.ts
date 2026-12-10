import type { LoreRemoteState } from '../../../../src/shared/lore/lore-remote-state'
import { createBridgeRpcClient } from '../../mobile-web-shell/bridge/bridge-rpc-client'
import { BRIDGE_PROTOCOL_VERSION } from '../../mobile-web-shell/bridge/protocol/bridge-frame-fields'
import { createBridgeInitFrame } from '../../mobile-web-shell/bridge/protocol/bridge-init-frame'

export const LORE_WORKTREE = 'repo-lore::/work/game'

type Entry = { path: string; status: 'modified' | 'untracked'; area: 'staged' | 'untracked' }
type Sent = { method: string; params: Record<string, unknown> }
type Reply = { result: unknown } | { error: { code: string; message: string } }

export type LoreHost = ReturnType<typeof connectedLorePage>

/**
 * A paired page whose shell answers as the desktop runtime answers for a local Lore project. Every
 * request it has no answer for is one the runtime refuses for Lore, and is listed in `refused`.
 */
export function connectedLorePage(
  options: {
    /** `read-fails`: the runtime answers the remote state's read with an error. */
    remote?: LoreRemoteState | 'read-fails'
    entries?: Entry[]
    connection?: 'connected' | 'disconnected'
  } = {}
) {
  const sent: Sent[] = []
  const refused: string[] = []
  const remoteReadFails = options.remote === 'read-fails'
  const lore = { branchName: 'main', revisionNumber: 3 }
  let remote: LoreRemoteState = (options.remote !== 'read-fails' && options.remote) || {
    state: 'tracked',
    localAhead: false,
    remoteAhead: false
  }
  let entries: Entry[] = options.entries ?? [
    { path: 'notes.txt', status: 'untracked', area: 'untracked' }
  ]

  const answer = (method: string, params: Record<string, unknown>): Reply => {
    switch (method) {
      case 'repo.list':
        return {
          result: {
            repos: [{ id: 'repo-lore', displayName: 'game', path: '/work/game', kind: 'lore' }]
          }
        }
      case 'settings.get':
        return { result: {} }
      case 'git.status':
        return { result: { entries, conflictOperation: 'unknown', lore: { ...lore } } }
      case 'git.upstreamStatus':
        if (remoteReadFails) {
          return { error: { code: 'runtime_error', message: 'Lore server unreachable' } }
        }
        return {
          result: {
            hasUpstream: remote.state === 'tracked',
            ahead: 0,
            behind: 0,
            loreRemoteState: remote
          }
        }
      case 'worktree.show':
        return { result: { worktree: { id: LORE_WORKTREE, branch: '', diffComments: [] } } }
      case 'git.diff':
        return {
          result: {
            kind: 'text',
            originalContent: '',
            modifiedContent: 'notes\n',
            originalIsBinary: false,
            modifiedIsBinary: false
          }
        }
      case 'git.stage':
        entries = entries.map((entry) =>
          entry.path === params.filePath ? { ...entry, status: 'modified', area: 'staged' } : entry
        )
        return { result: { ok: true } }
      case 'git.commit':
        entries = entries.filter((entry) => entry.area !== 'staged')
        lore.revisionNumber += 1
        remote = { state: 'tracked', localAhead: true, remoteAhead: false }
        return { result: { success: true } }
      case 'git.push':
        remote = { state: 'tracked', localAhead: false, remoteAhead: false }
        return { result: { ok: true } }
      case 'git.pull':
        return { result: { ok: true } }
      // Deleting a Lore workspace deletes its folder, so every uncommitted change is at risk.
      case 'git.atRiskLocalFiles':
        return {
          result: {
            count: entries.length,
            samplePaths: entries.map((entry) => entry.path),
            paths: entries.map((entry) => entry.path),
            complete: true
          }
        }
      case 'git.localBranches':
        return { result: { current: lore.branchName, branches: ['main', 'feature'] } }
      case 'git.checkout':
        lore.branchName = String(params.branch)
        return { result: { ok: true, branch: lore.branchName } }
      case 'git.history':
        return {
          result: {
            items: [
              {
                id: 'r2',
                displayId: 'r2',
                parentIds: ['r1'],
                subject: 'first revision',
                message: 'first revision',
                timestamp: Date.now()
              }
            ],
            hasMore: false,
            limit: 50
          }
        }
      default:
        refused.push(method)
        return { error: { code: 'runtime_error', message: 'Not supported for Lore projects' } }
    }
  }

  // The shell's side of the bridge, set once the page listens.
  const shell: { deliver: ((json: string) => void) | null } = { deliver: null }
  const client = createBridgeRpcClient({
    send: (json) => {
      const frame: unknown = JSON.parse(json)
      if (!isRequestFrame(frame)) {
        return
      }
      const params = isRecord(frame.params) ? frame.params : {}
      sent.push({ method: frame.method, params })
      // An offline host answers nothing.
      if (options.connection === 'disconnected') {
        return
      }
      const reply = answer(frame.method, params)
      const payload =
        'result' in reply
          ? { id: frame.id, ok: true, result: reply.result }
          : { id: frame.id, ok: false, error: reply.error }
      queueMicrotask(() =>
        shell.deliver?.(
          JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, type: 'reply', id: frame.id, payload })
        )
      )
    },
    onMessage: (listener) => {
      shell.deliver = listener
      return () => {}
    }
  })
  shell.deliver?.(
    JSON.stringify(
      createBridgeInitFrame({
        sessionId: 'sess-1',
        buildId: 'test-build',
        connection: {
          state: options.connection ?? 'connected',
          reconnectAttempt: 0,
          lastConnectedAt: 1,
          lastInboundAt: 1,
          generation: 1
        },
        route: { pathname: `/h/host-1/source-control/${LORE_WORKTREE}`, params: {} },
        pageRoutes: ['/h/[hostId]/source-control/[worktreeId]'],
        granted: ['navigate', 'back-claim'],
        host: { id: 'host-1', name: 'Mac', endpoint: 'wss://example.test', lastConnected: 1 },
        storage: {}
      })
    )
  )

  return {
    client,
    sent,
    refused,
    count: (method: string) => sent.filter((request) => request.method === method).length,
    last: (method: string) => sent.findLast((request) => request.method === method)?.params
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isRequestFrame(
  frame: unknown
): frame is { type: 'request'; id: string; method: string; params?: unknown } {
  return (
    isRecord(frame) &&
    frame.type === 'request' &&
    typeof frame.id === 'string' &&
    typeof frame.method === 'string'
  )
}
