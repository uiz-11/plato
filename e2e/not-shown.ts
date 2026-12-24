import { expect, type Locator } from "@playwright/test"

/**
 * `what`, a message that goes by itself after 4 s, is not on the page. Counted
 * once, after the time one takes to come up: `toHaveCount(0)` tries again for
 * 5 s, so it waits a wrong message out and passes.
 */
export async function notShown(what: Locator): Promise<void> {
  await what.page().waitForTimeout(500)
  expect(await what.count()).toBe(0)
}
