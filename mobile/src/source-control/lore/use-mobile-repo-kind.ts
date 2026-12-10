import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import type { RepoKind } from '../../../../src/shared/repository/repo-types'
import { getRepoKind } from '../../../../src/shared/repository/repo-kind'
import { getRepoIdFromWorktreeId } from '../../../../src/shared/worktree/id'
import {
  hostRepoCatalogQuery,
  NO_HOST_LIST_INPUT,
  relayedHostRepoCatalogQuery
} from '../../host-screen/catalog/host-list-queries'
import { useHostQuery } from '../../query/host-query'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

/**
 * The kind of the project a worktree belongs to, from the host's project list; null until that list
 * has answered. A list that cannot be read, or a project it does not name, reads as git, as before.
 */
export function useMobileRepoKind(args: {
  hostId: string
  client: RpcClient | null
  connState: ConnectionState
  /** The host that runs the worktree; a relayed server's list is read through its own client. */
  exec: ExecutionHostId
  worktreeId: string
}): RepoKind | null {
  const { exec } = args
  const { data, isError } = useHostQuery(
    exec === LOCAL_EXECUTION_HOST_ID ? hostRepoCatalogQuery : relayedHostRepoCatalogQuery,
    { hostId: args.hostId, client: args.client },
    { exec },
    NO_HOST_LIST_INPUT,
    { enabled: args.connState === 'connected' }
  )
  if (!data) {
    return isError ? 'git' : null
  }
  const repoId = getRepoIdFromWorktreeId(args.worktreeId)
  const twins = data.catalog.filter((candidate) => candidate.id === repoId)
  // The same repo id can live on several hosts; prefer this route's host.
  const repo =
    twins.length === 1
      ? twins[0]
      : twins.find((candidate) => getRepoExecutionHostId(candidate) === exec)
  return repo ? getRepoKind({ kind: typeof repo.kind === 'string' ? repo.kind : undefined }) : 'git'
}
