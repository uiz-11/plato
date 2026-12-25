// "Page not found" under the chat's addresses (v3 D112). T009 moves its words
// to the shell's page and removes this file.

import Link from "next/link"
import { CompassIcon } from "lucide-react"

import ShellLayout from "@/app/(shell)/layout"
import ShellNotFound from "@/app/(shell)/not-found"
import { EmptyIllustration } from "@/components/plato/empty-illustration"
import { GoneCheck } from "@/components/plato/gone-check"
import { buttonVariants } from "@/components/ui/button"
import { testHooksEnabled } from "@/lib/test-hooks"
import { cn } from "@/lib/utils"
import { words } from "@/lib/words"
import { keepEnd } from "@/lib/words/fit"
import { getLanguage } from "@/lib/words/saved"

export default async function ChatNotFound() {
  // Without the gate a build shows today's page, as before there was a chat.
  if (!testHooksEnabled())
    return (
      <ShellLayout>
        <ShellNotFound />
      </ShellLayout>
    )
  const w = words(getLanguage())
  return (
    <>
      <title>{w["tabTitle.pageNotFoundPlato"]}</title>
      {/* A tab with the chat's mark goes to Subjects before this page paints (v2.3 D46). */}
      <GoneCheck />
      <div className="flex min-h-svh flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <EmptyIllustration icon={CompassIcon} />
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">
            {keepEnd(w["notFound.pageNotFound"])}
          </h1>
          <p className="text-sm text-muted-foreground">
            {w["notFound.theresNothingAtThisAddress"]}
          </p>
        </div>
        <Link
          href="/chat"
          className={cn(
            buttonVariants(),
            "min-h-11 focus-visible:ring-ring md:min-h-9"
          )}
        >
          {w["names.backToSubjects"]}
        </Link>
      </div>
    </>
  )
}
