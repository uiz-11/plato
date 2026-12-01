import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { BuildView } from "@/components/plato/builds/build-view"
import { getBuildPage } from "@/lib/dal/builds"

export const metadata: Metadata = { title: "Build" }

// A build's page (spec FR-015, FR-016; v1.1 WF-D): the request, its status
// and actions, each stage and its log. It stays available after the build
// ends. The shell's event stream keeps it live.
export default async function BuildPage(props: PageProps<"/builds/[buildId]">) {
  const { buildId } = await props.params
  const view = await getBuildPage(buildId)
  if (!view) notFound()
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <BuildView view={view} />
    </div>
  )
}
