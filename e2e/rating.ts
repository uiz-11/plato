import { expect, type Page } from "@playwright/test"

/**
 * A review's ratings are ignored for a moment after **Show answer** (#139),
 * and a Recall short answer's after **Submit** (v1.4 D13): waits until they
 * count, before a test taps or presses one.
 */
export async function ratingsReady(
  page: Page,
  group:
    | "How well did you remember?"
    | "Your answer was" = "How well did you remember?"
) {
  await expect(page.getByRole("group", { name: group })).toHaveAttribute(
    "data-ready",
    "true"
  )
}
