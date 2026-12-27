import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { connection } from "next/server"

import { Diagram } from "@/components/plato/teacher/diagram"
import {
  LOOKS,
  NAMED,
  RULE_FIXTURES,
  SLOW,
  madeUp,
  shapes,
  type Fixture,
} from "@/lib/diagram/fixtures"
import { testHooksEnabled } from "@/lib/test-hooks"

export const metadata: Metadata = { title: "Diagrams" }

/**
 * v2 T003, D32: the diagrams the tests measure, drawn by the lesson's own
 * component, test hooks only. `?set=named` (the default: the task's, every look, and one that
 * shows its description), `shapes`, `made` or `rules` (T014's);
 * `made` takes `from` and `to` to show a part of the 1,000.
 */
export default async function Page(props: PageProps<"/test/diagrams">) {
  // The variable is read when asked, not when built (D32).
  await connection()
  if (!testHooksEnabled()) notFound()
  const { set, from, to } = await props.searchParams
  let list: Fixture[]
  if (set === "shapes") list = shapes()
  else if (set === "rules") list = RULE_FIXTURES
  else if (set === "made") {
    const all = madeUp()
    list = all.slice(
      Number(from ?? 0) || 0,
      Number(to ?? all.length) || all.length
    )
  } else list = [...NAMED, LOOKS, SLOW]
  return (
    <main className="mx-auto max-w-[720px] px-4 py-6 leading-6">
      {list.map((d) => (
        <section key={d.name} data-fixture={d.name} className="mb-8">
          <h2 className="mb-2 text-xs text-muted-foreground">{d.name}</h2>
          <div data-entry="diagram">
            <Diagram
              boxes={d.boxes}
              arrows={d.arrows}
              description={d.description}
            />
          </div>
        </section>
      ))}
    </main>
  )
}
