import { Skeleton } from "@/components/ui/skeleton"

// Settings' skeleton (§8.2): the heading and the connection row.
export default function Loading() {
  return (
    <div
      role="status"
      className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6"
    >
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-24 rounded-xl" />
    </div>
  )
}
