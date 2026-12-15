import { ExternalLinkIcon } from "lucide-react"

import { getSourcesView } from "@/lib/dal/course"

// Sources (§9.4, spec F9, WF-C3): grouped by kind, dated in one column. Each
// number matches the citation chips in briefs, which link to `#s<n>`.
export default async function SourcesPage(
  props: PageProps<"/courses/[courseId]/sources">
) {
  const { courseId } = await props.params
  const view = await getSourcesView(courseId)

  return (
    <div className="flex flex-col gap-6">
      {view.groups.map((g, i) => {
        const id = `source-group-${i + 1}`
        return (
          <section
            key={g.group}
            aria-labelledby={id}
            className="flex flex-col gap-1"
          >
            <h2 id={id} className="text-xs font-medium text-muted-foreground">
              {g.group}
            </h2>
            <ul className="flex flex-col divide-y">
              {g.sources.map((s) => (
                // The row stays square so its divider is straight; the
                // rounded citation highlight is on the inner block (#68),
                // 8 px past the text on both sides and 4 px off the dividers.
                // On it, light mode's muted text is darker, to pass 4.5:1.
                <li
                  key={s.id}
                  id={s.anchor}
                  data-slot="source-row"
                  className="group scroll-mt-20 py-1"
                >
                  <div className="-mx-2 flex items-baseline gap-3 rounded-md px-2 py-1 text-sm group-target:bg-foreground/8 not-dark:group-target:[--muted-foreground:oklch(0.439_0_0)] dark:group-target:bg-muted">
                    <span className="w-5 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                      <span className="sr-only">Source </span>
                      {s.number}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="-my-2 block min-h-11 rounded-sm py-3 underline-offset-4 focus-ring hover:underline md:my-0 md:min-h-0 md:py-0"
                      >
                        <span className="text-muted-foreground">
                          {s.publisher} ·{" "}
                        </span>
                        {s.title}
                        <ExternalLinkIcon
                          aria-hidden
                          className="ml-1 inline size-3 align-baseline text-muted-foreground"
                        />
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                      {s.position && (
                        <span className="text-xs text-muted-foreground">
                          Position: {s.position}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {/* Years only, as in WF-C3; the full date stays in the
                        markup. */}
                      <time dateTime={s.date}>{s.date.slice(0, 4)}</time>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
