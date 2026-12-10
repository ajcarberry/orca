import type { LoreRemoteState } from '../../../../src/shared/lore/lore-remote-state'
import { createBridgeRpcClient } from '../../mobile-web-shell/bridge/bridge-rpc-client'
import { BRIDGE_PROTOCOL_VERSION } from '../../mobile-web-shell/bridge/protocol/bridge-frame-fields'
import { createBridgeInitFrame } from '../../mobile-web-shell/bridge/protocol/bridge-init-frame'

export const LORE_WORKTREE = 'repo-lore::/work/game'

// What the runtime refuses for a Lore project (lore-runtime-source-control.ts), and the reads that
// only git answers: none of them may leave a Lore page.
const GIT_ONLY = new Set([
  'git.fetch',
  'git.fastForward',
  'git.branchCompare',
  'git.commitCompare',
  'git.commitDiff',
  'git.branchDiff',
  'git.remoteCommitUrl',
  'git.checkIgnored',
  'git.rebaseFromBase',
  'repo.baseRefDefault',
  'repo.searchRefs',
  'worktree.show',
  'github.repoSlug',
  'github.prForBranch',
  'hostedReview.forBranch',
  'hostedReview.getCreationEligibility'
])

type Entry = { path: string; status: 'modified' | 'untracked'; area: 'staged' | 'untracked' }
type Sent = { method: string; params: Record<string, unknown> }
type Reply = { result: unknown } | { error: { code: string; message: string } }

export type LoreHost = ReturnType<typeof connectedLorePage>

/** A paired page whose shell answers as the desktop runtime answers for a local Lore project. */
export function connectedLorePage(options: { remote?: LoreRemoteState; entries?: Entry[] } = {}) {
  const sent: Sent[] = []
  const refused: string[] = []
  const lore = { branchName: 'main', revisionNumber: 3 }
  let remote: LoreRemoteState = options.remote ?? {
    state: 'tracked',
    localAhead: false,
    remoteAhead: false
  }
  let entries: Entry[] = options.entries ?? [
    { path: 'notes.txt', status: 'untracked', area: 'untracked' }
  ]

  const answer = (method: string, params: Record<string, unknown>): Reply => {
    if (GIT_ONLY.has(method)) {
      refused.push(method)
      return { error: { code: 'runtime_error', message: 'Not supported for Lore projects' } }
    }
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
        return {
          result: {
            hasUpstream: remote.state === 'tracked',
            ahead: 0,
            behind: 0,
            loreRemoteState: remote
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
        return { error: { code: 'method_not_found', message: `Unknown method ${method}` } }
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
          state: 'connected',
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
    isGitOnly: (method: string) => GIT_ONLY.has(method),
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
