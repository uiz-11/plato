// What both the server and the chat's page hold a message to.

/** The most characters of one message (D46). */
export const MAX_SAY = 10_000

/** How many messages a chat's page is given at once. */
export const PART = 50

// Pictures (D89, D90).
export const MAX_PICTURES = 4
export const MAX_PICTURE = 1024 * 1024
export const MAX_SIDE = 2000
/** The small copy: twice the most the page shows; WebKit can need 432 KB (D89). */
export const MAX_SMALL = 512 * 1024
export const SMALL = { width: 660, height: 640 }

export interface Size {
  width: number
  height: number
}
