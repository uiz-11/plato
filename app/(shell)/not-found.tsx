import Link from "next/link"
import { CompassIcon } from "lucide-react"

import { EmptyIllustration } from "@/components/plato/empty-illustration"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"
import { keepEnd } from "@/lib/words/fit"

// Next 16 takes no title from a group's not-found file (the e2e of D28), so
// the page renders its own <title>, which React puts in the head.
export default async function NotFound() {
  const w = words(await getLanguage())
  return (
    <>
      <title>{w["tabTitle.pageNotFoundPlato"]}</title>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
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
          href="/"
          data-slot="back-arrow"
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
