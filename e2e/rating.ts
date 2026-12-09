import { expect, type Page } from "@playwright/test"

/**
 * A review's ratings are ignored for a moment after **Show answer** (#139):
 * waits until they count, before a test taps or presses one.
 */
export async function ratingsReady(page: Page) {
  await expect(
    page.getByRole("group", { name: "How well did you remember?" })
  ).toHaveAttribute("data-ready", "true")
}
