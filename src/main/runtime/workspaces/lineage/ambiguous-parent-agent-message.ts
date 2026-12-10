import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { LINEAGE_PARENT_AMBIGUOUS, RuntimeLineageError } from './runtime-lineage-error'

/** An ambiguous parent's refusal, worded for the agent the create starts. */
export function withAmbiguousParentAgentMessage<T>(
  resolution: Promise<T>,
  request: { startupAgent?: TuiAgent; createdWithAgent?: TuiAgent }
): Promise<T> {
  return resolution.catch(async (error: unknown) => {
    if (error instanceof RuntimeLineageError && error.code === LINEAGE_PARENT_AMBIGUOUS) {
      const { formatAmbiguousCwdParentMessage } =
        await import('./runtime-worktree-lineage-resolution')
      throw new RuntimeLineageError(
        error.code,
        formatAmbiguousCwdParentMessage(request.startupAgent ?? request.createdWithAgent)
      )
    }
    throw error
  })
}
