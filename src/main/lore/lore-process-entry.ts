import {
  LORE_OPERATIONS,
  type LoreProcessRequest,
  type LoreProcessResponse
} from './lore-operations'
import { loreErrorMessage } from './lore-sdk-call'

function reply(response: LoreProcessResponse): void {
  // The callback swallows a send that races the parent's exit.
  process.send?.(response, () => undefined)
}

process.on('message', (request: LoreProcessRequest) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the parent sends an operation's name with that operation's own arguments.
  const operation = LORE_OPERATIONS[request.operation] as (...args: unknown[]) => Promise<unknown>
  void Promise.resolve()
    .then(() => operation(...request.args))
    .then(
      (value) => reply({ id: request.id, ok: true, value }),
      (error: unknown) => reply({ id: request.id, ok: false, message: loreErrorMessage(error) })
    )
})

process.on('disconnect', () => process.exit(0))
