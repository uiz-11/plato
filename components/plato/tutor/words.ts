// The words v2 shows, as plain strings in one file (plan: Building it
// without breaking `main`). Nothing more is built for another language now.

import type { ConnectionWords } from "@/components/plato/chatgpt/connection-settings"

export const words = {
  placeholder: "Say it or type it…",
  writing: "Writing…",
  send: "Send",
  stop: "Stop",
  tryAgain: "Try again",
  openSettings: "Open Settings",
  leave: "Leave the lesson",
  newSubject: "New subject",
  lesson: "Lesson",
  you: "You",
  leftOut: "Leaving out:",
  ended: "This lesson has ended.",
  unreachable: "Can’t reach Plato. What you write is kept.",
  usageLimit: "Usage limit reached",
  cannotUse: "Can’t use ChatGPT",
  couldNotFinish: "Your tutor couldn’t finish",
  box: "Your message",
  usingPlan: "Using ChatGPT plan",
} as const

/** Settings, Connections: what the wireframes' G changes (v2 D52). */
export const settingsWords: ConnectionWords = {
  planUsageOff: "Plan usage is off. Allow it in ChatGPT to continue.",
  needsReconnecting:
    "ChatGPT no longer accepts this account's session. Reconnect to continue.",
  connectHere: "Connect to learn with your ChatGPT plan",
  connectFromComputer:
    "Connect from your computer to learn with your ChatGPT plan",
  disconnected: "Disconnected. Your notes stay available.",
  disconnectDialog: "Your notes stay.",
  tab: true,
}

/** Settings, Preferences (wireframes F and S8; v2 D59). */
export const preferencesWords = {
  heading: "Settings",
  tabs: { preferences: "Preferences", connections: "Connections" },
  learner: "What your tutor knows about you",
  notes: "How your tutor teaches you",
  empty:
    "Your tutor writes this after your first lesson. You can write here too.",
  save: "Save",
  saved: "Saved",
  failed: "Couldn't save. Try again.",
  tooLong: (n: number) =>
    `Too long by ${n} ${n === 1 ? "character" : "characters"}. Shorten it to save.`,
} as const
