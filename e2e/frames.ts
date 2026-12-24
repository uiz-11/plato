import type { Page } from "@playwright/test"

// What a page showed, frame by frame (v2.3 D49), shared by v2.3's specs.

export type Frame = { t: string; v: boolean; u: string }

/**
 * Records, on every animation frame and DOM change, the page's text and
 * whether it is visible: the text it lays out (text nodes outside scripts and display:none ancestors; not `innerText`, which also drops hidden text), and the computed
 * `visibility` of <html> and <body> (D49). Frames go to the test as they are
 * seen, so a document the page leaves keeps its frames.
 */
export async function record(page: Page): Promise<Frame[]> {
  const frames: Frame[] = []
  await page.exposeBinding("__frame", (_src, f: Frame) => void frames.push(f))
  await page.addInitScript(() => {
    const send = (window as unknown as { __frame: (f: unknown) => void })
      .__frame
    let last = ""
    const rec = () => {
      const b = document.body
      if (!b) return
      const v =
        getComputedStyle(document.documentElement).visibility === "visible" &&
        getComputedStyle(b).visibility === "visible"
      // The text the page lays out: not its scripts (the data React draws
      // from) and nothing under a display:none ancestor, such as the 404's
      // <div hidden>. `checkVisibility()` leaves `visibility` to `v` below.
      let t = ""
      const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) {
        const el = walk.currentNode.parentElement
        if (el && el.tagName !== "SCRIPT" && el.checkVisibility())
          t += walk.currentNode.nodeValue
      }
      const key = `${v}${t}`
      if (key === last) return
      last = key
      void send({ t, v, u: location.pathname })
    }
    new MutationObserver(rec).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
    const loop = () => {
      rec()
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  return frames
}
export const shown = (frames: Frame[], words: string) =>
  frames.filter((f) => f.v && f.t.includes(words))
