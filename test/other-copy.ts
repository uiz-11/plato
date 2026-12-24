import { ProviderError } from "@/lib/chatgpt/errors"
import { ConnectionUnavailable } from "@/lib/chatgpt/connection"

/**
 * The error as another bundled copy of the connection throws it: the same name
 * and fields, and no instance of this copy's class.
 */
export function otherCopy(error: unknown): unknown {
  if (
    !(error instanceof ProviderError) &&
    !(error instanceof ConnectionUnavailable)
  )
    return error
  return Object.assign(new Error(error.message), { ...error, name: error.name })
}
