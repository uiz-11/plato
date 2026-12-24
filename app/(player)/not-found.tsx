import Link from "next/link"
import { CompassIcon } from "lucide-react"

import { EmptyIllustration } from "@/components/plato/empty-illustration"
import { GoneCheck } from "@/components/plato/gone-check"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { words } from "@/lib/words"
import { keepEnd } from "@/lib/words/fit"
import { getLanguage } from "@/lib/words/saved"

// An unknown session (§8.1): full-window like the player, with a way back.
// Next 16 takes no title from a group's not-found file (the e2e of D28), so
// the page renders its own <title>, which React puts in the head.
export default async function NotFound() {
  const w = words(await getLanguage())
  return (
    <>
      <title>{w["tabTitle.subject"](w["notFound.sessionNotFound"])}</title>
      {/* A tab with the lesson's mark goes to Today before this page paints (v2.3 D46). */}
      <GoneCheck />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <EmptyIllustration icon={CompassIcon} />
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">
            {keepEnd(w["notFound.sessionNotFound"])}
          </h1>
          <p className="text-sm text-muted-foreground">
            {w["notFound.theresNoSessionAtThis"]}
          </p>
        </div>
        <Link
          href="/"
          className={cn(buttonVariants(), "min-h-11 focus-visible:ring-ring")}
        >
          {w["notFound.backToToday"]}
        </Link>
      </div>
    </>
  )
}
