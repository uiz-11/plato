import type { Metadata } from "next"
import { redirect } from "next/navigation"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { isLearner } from "@/lib/auth/learner"
import { safeNextPath } from "@/lib/auth/session"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

import { UnlockForm } from "./unlock-form"

export async function generateMetadata(): Promise<Metadata> {
  return { title: { absolute: words(getLanguage())["tabTitle.unlockPlato"] } }
}

export default async function UnlockPage(props: PageProps<"/unlock">) {
  const { next: raw } = await props.searchParams
  const next = safeNextPath(Array.isArray(raw) ? raw[0] : raw)
  // Already unlocked, or the gate is off in development.
  if (await isLearner()) redirect(next)
  const w = words(getLanguage())

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1 className="text-2xl font-semibold">{w["unlock.plato"]}</h1>
          </CardTitle>
          <CardDescription>
            {w["unlock.enterYourPasscodeToContinue"]}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <UnlockForm next={next} />
        </CardContent>
      </Card>
    </main>
  )
}
