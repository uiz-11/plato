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

/** The shell's navigation (v2 D130). */
export const navWords = {
  today: "Today",
  settings: "Settings",
  newSubject: "New subject",
} as const

/** The two one-time prompts, with the words the wireframes' G changes (v2 D131). */
export const promptWords = {
  offerTitle: "Learn with your ChatGPT plan",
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

/** Today's blocks, the subject's page and its notes (wireframes C and D; v2 D83). */
export const subjectWords = {
  today: "Today",
  notes: "Notes",
  firstMeeting: "First meeting",
  whatsNext: "What’s next",
  finished: "Finished",
  leftPartway: "You left partway",
  usageReached: "ChatGPT usage limit reached",
  chooseNext: "Start to choose what’s next",
  about: (minutes: number) => `About ${minutes} min`,
  continue: "Continue",
  start: "Start",
  tryAgain: "Try again",
  manageUsage: "Manage usage",
  openSettings: "Open Settings",
  /** What is left, by the second C table: "this lesson" or "lesson N". */
  work: {
    going: {
      both: (l: string) =>
        `Your tutor is writing your note and preparing ${l}. You can close Plato.`,
      next: (l: string) => `Your tutor is preparing ${l}. You can close Plato.`,
      note: () => "Your tutor is writing your note. You can close Plato.",
    },
    usage_limit: {
      both: (l: string) =>
        `ChatGPT usage limit reached before your tutor finished your note and ${l}.`,
      next: (l: string) =>
        `ChatGPT usage limit reached before your tutor finished preparing ${l}.`,
      note: () =>
        "ChatGPT usage limit reached before your tutor finished your note.",
    },
    cannot_use: {
      both: (l: string) =>
        `Plato can’t use your ChatGPT account, so your note and ${l} aren’t finished.`,
      next: (l: string) =>
        `Plato can’t use your ChatGPT account, so ${l} isn’t prepared.`,
      note: () =>
        "Plato can’t use your ChatGPT account, so your note isn’t finished.",
    },
    could_not_finish: {
      both: (l: string) => `Your tutor couldn’t finish your note and ${l}.`,
      next: (l: string) => `Your tutor couldn’t prepare ${l}.`,
      note: () => "Your tutor couldn’t finish your note.",
    },
  },
  thisLesson: "this lesson",
  lessonN: (n: number) => `lesson ${n}`,
  fixTitle: "Fix your ChatGPT connection",
  fixText: "Plato needs it to continue.",
  notNow: "Not now",
  goToSettings: "Go to Settings",
  noSubject: "What do you want to learn?",
  noSubjectSub: "A tutor starts with a few questions",
  back: "Back",
  outline: "Outline",
  noNotes: "No notes yet.",
  writingNote: "Your tutor is writing this note",
  noteNotFinished: "Note not finished",
  lessonLine: (n: number, when: string) => `Lesson ${n} · ${when}`,
  note: "Note",
  explanation: "Your explanation",
  said: "What you said",
  stuck: "Where you got stuck",
  think: "Think about it until next time",
  wholePage: "See the whole page",
} as const
