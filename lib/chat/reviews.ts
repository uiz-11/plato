import { testHooksEnabled } from "../test-hooks"

// v3.3: the chat Reviews is one subject and one chat, both under this id,
// which no page can make (D1, D5).
export const REVIEWS = "reviews"

/**
 * Until the pages of Reviews are there (v3.3 T003), its chat is not found
 * without the test hooks (D9).
 */
export const reviewsShut = (chatId: string) =>
  chatId === REVIEWS && !testHooksEnabled()
