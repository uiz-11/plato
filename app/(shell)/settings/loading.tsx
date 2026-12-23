import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"
import { Skeleton } from "@/components/ui/skeleton"

// Settings' skeleton (§8.2): the heading and the connection row.
export default function Loading() {
  const w = words(getLanguage())
  return (
    <div
      role="status"
      className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6"
    >
      <span className="sr-only">{w["names.loading"]}</span>
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-24 rounded-xl" />
    </div>
  )
}
