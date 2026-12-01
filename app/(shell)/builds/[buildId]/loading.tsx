import { Skeleton } from "@/components/ui/skeleton"

// The build page's skeleton (§8.2): the title, status and six stages.
export default function Loading() {
  return (
    <div
      role="status"
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6"
    >
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-9 w-2/3" />
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-56 rounded-xl" />
    </div>
  )
}
