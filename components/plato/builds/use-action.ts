"use client"

import { useTransition } from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { toast } from "sonner"

/**
 * A runnable action with its pending state and failure toast: a thrown
 * action says "Couldn't reach Plato. Try again." and changes nothing, and
 * the page refreshes after it either way (v1.4 B, "When an action fails";
 * D58).
 */
export function useAction() {
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function run<T>(action: () => Promise<T>, then: (r: T) => void) {
    startTransition(async () => {
      try {
        then(await action())
      } catch (err) {
        unstable_rethrow(err)
        toast.error("Couldn't reach Plato. Try again.")
      }
      router.refresh()
    })
  }
  return { pending, run }
}
