import * as z from 'zod'
import type { LoreRemoteState } from '../../../../src/shared/lore/lore-remote-state'
import { defineHostQuery, useHostQuery } from '../../query/host-query'
import type { HostQueryTarget } from '../../query/host-query-key'
import { useLastShownData } from '../../query/use-last-shown-data'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

const UNREACHABLE: LoreRemoteState = { state: 'unreachable' }

const loreRemoteStateSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('unreachable') }),
  z.object({ state: z.literal('not-signed-in') }),
  z.object({ state: z.literal('tracked'), localAhead: z.boolean(), remoteAhead: z.boolean() })
])

// A Lore project's upstream status carries no counts, only where it stands against its remote.
const loreRemoteStateRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'git.lore-remote-state',
    method: 'git.upstreamStatus',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'lore-remote-state',
      z
        .looseObject({ loreRemoteState: loreRemoteStateSchema })
        .transform((reply): LoreRemoteState => reply.loreRemoteState)
    )
  })
)

// Asks the server, so it is read once per status read: on open, on focus and after every write.
const loreRemoteStateQuery = defineHostQuery<{ read: number }, LoreRemoteState>({
  family: 'git.loreRemoteState',
  staleTime: Infinity,
  gcTime: 60_000,
  // A remote that could not be read is unreachable, as the desktop shows it.
  fetch: async (client, target) => {
    try {
      return loreRemoteStateRead.interpret(
        await loreRemoteStateRead.request(client, { worktree: `id:${target.worktree ?? ''}` })
      )
    } catch {
      return UNREACHABLE
    }
  }
})

/** A Lore checkout's remote state, read again with each status read that lands; null for git. */
export function useMobileLoreRemoteState(args: {
  hostId: string
  client: RpcClient | null
  connState: ConnectionState
  target: HostQueryTarget
  statusIdentityKey: string
  lore: boolean
  /** When the shown status was read; null while none has landed or one is out. */
  statusReadAt: number | null
}): LoreRemoteState | null {
  const { hostId, client, connState, target, lore, statusReadAt } = args
  const query = useHostQuery(
    loreRemoteStateQuery,
    { hostId, client },
    target,
    { read: statusReadAt ?? 0 },
    { enabled: lore && statusReadAt !== null && connState === 'connected' }
  )
  // The last state stays up while the next read is out, so the header does not blink.
  const shown = useLastShownData(lore ? query.data : undefined, args.statusIdentityKey)
  return lore ? (shown ?? null) : null
}
