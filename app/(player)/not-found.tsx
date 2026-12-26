import { GoneCheck } from "@/components/plato/gone-check"
import ShellNotFound from "@/app/(shell)/not-found"

// An unknown chat: "Page not found" over the whole window, as the chat is.
export default function NotFound() {
  return (
    <>
      {/* A tab with the chat's mark goes to Subjects before this page paints (v2.3 D46). */}
      <GoneCheck />
      <div className="flex min-h-svh flex-col">
        <ShellNotFound />
      </div>
    </>
  )
}
