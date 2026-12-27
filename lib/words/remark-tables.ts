// Tables in the teacher's Markdown (v3 FR-004): GFM's tables and nothing else of
// GFM, which would change how ~~x~~, addresses and footnotes show. The chat
// and the line in the list of subjects read the same way.

import { gfmTableFromMarkdown } from "mdast-util-gfm-table"
import { gfmTable } from "micromark-extension-gfm-table"
import type {} from "remark-parse"
import type { Processor } from "unified"

export function remarkTables(this: Processor) {
  const data = this.data()
  ;(data.micromarkExtensions ??= []).push(gfmTable())
  ;(data.fromMarkdownExtensions ??= []).push(gfmTableFromMarkdown())
}
