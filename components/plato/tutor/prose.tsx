// The Markdown of the tutor's pieces, drawn the same in the lesson, the note
// and the whole page (v2 plan: Text, code and formulas; decisions D19, D20).
// It runs in the browser because pieces arrive by stream.

import type { Element, Root as HastRoot } from "hast"
import { toJsxRuntime } from "hast-util-to-jsx-runtime"
import type { Root as MdastRoot, Nodes, Parents } from "mdast"
import type { ComponentProps, ComponentType, ReactNode } from "react"
import { Fragment, jsx, jsxs } from "react/jsx-runtime"
import rehypeKatex from "rehype-katex"
import remarkMath from "remark-math"
import remarkParse from "remark-parse"
import remarkRehype from "remark-rehype"
import { unified, type Plugin } from "unified"
import { visit } from "unist-util-visit"

import { DisplayMath } from "@/components/plato/display-math"
import { cn } from "@/lib/utils"
import { langBlocks } from "@/lib/words/rehype-lang"

import { SourceMark } from "./source-mark"

const FLOW = new Set(["root", "blockquote", "listItem"])

/**
 * What the plan forbids shows as its words: raw HTML as its source, a picture
 * as its alt text, a link as the words inside it, with no address (D19).
 */
function plainWords() {
  return (tree: MdastRoot) => {
    visit(tree, (node: Nodes, index, parent: Parents | undefined) => {
      if (!parent || index === undefined) return
      const words = (value: string): Nodes =>
        FLOW.has(parent.type)
          ? { type: "paragraph", children: [{ type: "text", value }] }
          : { type: "text", value }
      if (node.type === "html") {
        parent.children[index] = words(node.value) as never
      } else if (node.type === "image" || node.type === "imageReference") {
        parent.children[index] = words(node.alt ?? "") as never
      } else if (node.type === "link" || node.type === "linkReference") {
        parent.children.splice(index, 1, ...(node.children as never[]))
        return index
      } else if (node.type === "definition") {
        parent.children.splice(index, 1)
        return index
      }
    })
  }
}

const CITE = /\[([fk]\d+)\]/g

/**
 * A fact's id in square brackets, such as [f3], becomes a mark for the source
 * number; the page draws it only if the lesson's material has that fact, so
 * an id that is not there is removed (D125). Code is left as written.
 */
function citations() {
  return (tree: MdastRoot) => {
    visit(tree, "text", (node, index, parent: Parents | undefined) => {
      if (!parent || index === undefined || !CITE.test(node.value)) return
      CITE.lastIndex = 0
      const out: Nodes[] = []
      let from = 0
      for (const m of node.value.matchAll(CITE)) {
        if (m.index > from)
          out.push({ type: "text", value: node.value.slice(from, m.index) })
        out.push({
          type: "emphasis",
          children: [],
          data: { hName: "span", hProperties: { "data-cite": m[1] } },
        } as never)
        from = m.index + m[0].length
      }
      if (from < node.value.length)
        out.push({ type: "text", value: node.value.slice(from) })
      parent.children.splice(index, 1, ...(out as never[]))
      return index + out.length
    })
  }
}

const reader = (marks: Plugin<[], MdastRoot>) =>
  unified()
    .use(remarkParse)
    // A single $ is always a dollar sign: "$5 and $6" is money.
    .use(remarkMath, { singleDollarTextMath: false })
    .use(plainWords)
    .use(marks)
    .use(remarkRehype)
    // A formula KaTeX cannot read stays as its source, in the text's colour.
    .use(rehypeKatex, { throwOnError: false, errorColor: "inherit" })
    // Each block carries its language, so Chinese marks and English ones are
    // drawn in their own face (v2.1 D43).
    .use(langBlocks)
    .freeze()

const lessonReader = reader(citations)
/** A chat has no sources: square brackets stay as written. */
const plainReader = reader(() => {})

/** The tree of a piece's Markdown. */
export function proseTree(markdown: string, cites = true): HastRoot {
  const processor = cites ? lessonReader : plainReader
  return processor.runSync(processor.parse(markdown)) as HastRoot
}

const components = {
  span: (props: ComponentProps<"span"> & { node?: Element }) => {
    const { node, ...rest } = props
    void node
    const fact = (rest as Record<string, unknown>)["data-cite"]
    if (typeof fact === "string") return <SourceMark fact={fact} />
    return typeof rest.className === "string" &&
      rest.className.split(" ").includes("katex-display") ? (
      <DisplayMath {...rest} />
    ) : (
      <span {...rest} />
    )
  },
}

export function Prose({
  children,
  className,
  pre,
  cites,
}: {
  children: string
  className?: string
  /** How the chat draws a block of code (v3 T005); lessons give none. */
  pre?: ComponentType<{ node: Element }>
  /** False where there are no sources to number. */
  cites?: boolean
}): ReactNode {
  return (
    <div className={cn("plato-prose", className)}>
      {toJsxRuntime(proseTree(children, cites), {
        Fragment,
        jsx,
        jsxs,
        components: pre ? { ...components, pre } : components,
        passNode: Boolean(pre),
      })}
    </div>
  )
}
