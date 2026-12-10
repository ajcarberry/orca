import { eraseRpcMethods, type RpcMethod, type RpcMethodDeclaration } from '../runtime/rpc/core'
import { remoteDiffContentBudget } from '../runtime/rpc/methods/source-control/git/git-diff-methods'
import { getLoreProcessClient } from './lore-process'
import { isLoreRequest, loreHandlerFor } from './lore-source-control-answers'

const GIT_METHOD_PREFIX = 'git.'

/**
 * A runtime git method Lore answers, given its already-parsed params, for a local Lore project's
 * working copy (its root or a workspace's own folder) while Lore is on. Any other target runs the
 * method's own handler, whose git route refuses a Lore project.
 */
function answeredByLore(method: RpcMethod): RpcMethod {
  const answer = method.name.startsWith(GIT_METHOD_PREFIX)
    ? loreHandlerFor(method.name.slice(GIT_METHOD_PREFIX.length))
    : undefined
  if (!answer) {
    return method
  }
  return {
    ...method,
    handler: async (params, context) => {
      const repositoryPath =
        isLoreRequest(params) && typeof params.worktree === 'string'
          ? await context.runtime.resolveRuntimeLoreProject(params.worktree)
          : null
      if (!repositoryPath || !isLoreRequest(params)) {
        return method.handler(params, context)
      }
      const result = await answer(getLoreProcessClient(repositoryPath), repositoryPath, params, {
        maxContentBytes: remoteDiffContentBudget(context.clientKind, context.requestId)
      })
      // A reply needs a result: a mutation answers as its git handler does.
      return result === undefined ? { ok: true } : result
    }
  }
}

/**
 * The runtime git methods, each one Lore answers (lore-source-control-answers.ts) sent to Lore
 * for a Lore project. The desktop's `git:*` channels use the same answers (lore-source-control.ts).
 */
// Typed as given: only a handler is replaced, taking the same parsed params.
export function withLoreRuntimeGit<M extends RpcMethodDeclaration>(methods: readonly M[]): M[]
export function withLoreRuntimeGit(
  methods: readonly RpcMethodDeclaration[]
): RpcMethodDeclaration[] {
  return eraseRpcMethods(methods).map(answeredByLore)
}
