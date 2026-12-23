import { notFound } from "next/navigation"

import { Prose } from "@/components/plato/tutor/prose"
import { testHooksEnabled } from "@/lib/test-hooks"
import { aboutZh, dayZh } from "@/lib/words/format"
import { keepEnd, Nowrap } from "@/lib/words/fit"
import { langOf } from "@/lib/words/lang"
import { LIST } from "@/lib/words/list"
import type { Entry } from "@/lib/words/kinds"

// v2.1 T003 (D44, D45, D49; SC-005): the page the fit sweeps of
// e2e/v21-fit.spec.ts draw into. Every Title line of the list, the phrases
// that must not break, the Latin cases and the font checks, each in a box as
// wide as the sweep says (`--w`). Not found unless `PLATO_TEST_HOOKS=1`.
export const dynamic = "force-dynamic"

/** Lines the sweep adds to the list's own (D44). */
const EXTRA_TITLES = [
  "Istio 入门 2",
  "学习 Istio",
  "第 3 课（续）",
  "入门。",
  "这次先不讲：怎么安装、怎么写配置、新版本先给少数人试",
]

/** Every Title line of the list in Chinese: a fixed line as it is, a fn on its samples. */
function titles(): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = []
  for (const [key, entry] of Object.entries(LIST) as [string, Entry][]) {
    if (entry.kind !== "Title") continue
    if (!("samples" in entry)) out.push({ key, text: entry.zh })
    else
      entry.samples.forEach((a, i) =>
        out.push({
          key: `${key}#${i}`,
          text: (entry.zh as (...a: unknown[]) => string)(...a),
        })
      )
  }
  EXTRA_TITLES.forEach((text, i) => out.push({ key: `extra#${i}`, text }))
  return out
}

const PHRASES = [
  (LIST["subject.lesson3"] as { zh: (n: number) => string }).zh(1),
  dayZh({ month: 12, day: 3 }),
  dayZh({ year: 2025, month: 12, day: 3 }),
  aboutZh(15),
]
const FILLER = "字".repeat(60)

const box = { width: "var(--w)" }

export default function TestFit() {
  if (!testHooksEnabled()) notFound()
  const t = titles()
  return (
    <div className="p-0">
      <section id="titles">
        {t.map(({ key, text }) =>
          (["helper", "bare"] as const).map((mode) => (
            <div
              key={`${key}-${mode}`}
              data-key={key}
              data-mode={mode}
              data-text={text}
              lang={langOf(text)}
              style={box}
              className="text-base"
            >
              {mode === "helper" ? keepEnd(text) : text}
            </div>
          ))
        )}
      </section>
      <section id="phrases">
        {PHRASES.map((p) =>
          (["span", "bare"] as const).map((mode) =>
            Array.from({ length: 41 }, (_, n) => (
              <div
                key={`${p}-${mode}-${n}`}
                data-phrase={p}
                data-mode={mode}
                lang="zh-Hans"
                style={box}
                className="text-sm"
              >
                {FILLER.slice(0, n)}
                <span data-p>{mode === "span" ? <Nowrap>{p}</Nowrap> : p}</span>
                之后继续写字
              </div>
            ))
          )
        )}
      </section>
      <section id="latin">
        <p
          data-case="word"
          lang="zh-Hans"
          style={box}
          className="text-sm break-words"
        >
          请先装 <span data-w>Orchestrator</span> 再继续
        </p>
        <p
          data-case="mark"
          lang="zh-Hans"
          style={box}
          className="text-sm break-words"
        >
          字字字字字字字字字字字字字字字字字字字字字字字字{" "}
          <span data-w>Tailscale。</span>
        </p>
        <p
          data-case="path"
          lang="en"
          style={box}
          className="text-sm break-words"
        >
          /Users/learner/Library/Application
          Support/Plato/built/course-sources/a-very-long-folder-name/file.json
        </p>
      </section>
      <section id="fonts">
        <div id="zh-title" lang="zh-Hans" style={box} className="text-base">
          {"十个汉字的标题啊啊啊"}
        </div>
        <div id="en-title" lang="en" style={box} className="text-base">
          Ten tokens
        </div>
        <div id="zh-line" lang="zh-Hans" className="text-base">
          这是一行列表里的话
        </div>
        <div id="zh-block">
          <Prose>{"这是“老师”写的一段话…"}</Prose>
        </div>
        <div id="en-block">
          <Prose>{"Plato’s answer is “this”…"}</Prose>
        </div>
        <div
          id="en-title-in-page"
          lang="en"
          className="inline-block text-base whitespace-nowrap"
        >
          Plato’s “title”…
        </div>
        <div
          id="en-title-plain"
          className="inline-block text-base whitespace-nowrap"
        >
          Plato’s “title”…
        </div>
        <div
          id="zh-marks"
          lang="zh-Hans"
          className="text-base whitespace-nowrap"
        >
          这是“引用”…（括号）
        </div>
      </section>
    </div>
  )
}
