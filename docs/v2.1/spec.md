# Feature Specification: Plato v2.1

**Feature Branch:** Unassigned

**Created:** 2026-12-18

**Status:** Draft

**Baseline:** [Plato v2 specification](../v2/spec.md)

**Input** — Plato's own words can be shown in Chinese: buttons, titles, messages, Today, Settings, the unlock page and the phone app's "can't reach Plato" page. The learner picks English or Chinese in Settings, and the choice holds on every device. Plato starts in English. The tutor already writes in the learner's language (v2 FR-003), so lessons, outlines and notes do not change. The Chinese reads like an app written in Chinese, not like a translation. Separately, the tutor explains a whole point of the outline before it asks anything, not a short piece at a time.

## User Scenarios & Testing

### User Story 1 - Use Plato in Chinese (Priority: P1)

As a learner who reads Chinese more easily, I want Plato's buttons and messages in Chinese, so that I never stop to work out what a button does.

**Why this priority** — It is the whole release.

**Independent test** — Pick Chinese in Settings, take a lesson on the phone, and read Today, the subject's page and Settings: no English is left except names such as Plato and ChatGPT.

**Acceptance Scenarios**

1. **Given** Plato is in English, **when** the learner picks Chinese under Settings > Preferences > Language, **then** every page of Plato shows Chinese, on the computer and on the phone.
2. **Given** Plato is in Chinese, **when** the phone cannot reach the computer, **then** the app's own "can't reach Plato" page is in Chinese too.
3. **Given** Plato is in Chinese, **when** the learner writes to the tutor in English, **then** the tutor answers in English, and Plato's own words stay Chinese.

### Edge Cases

- A lesson is open on the phone when the language is changed on the computer: the phone shows the new language the next time it loads a page. Text typed in the box and not sent is kept on the device, as in v2, also after that reload.
- The phone app has never reached Plato since it was installed: its "can't reach Plato" page is in English, because Plato starts in English.
- A name or word that is not translated, such as Plato, ChatGPT, Tailscale or a subject's own title, stays as it is in both languages.

## Requirements

### Functional Requirements

- **FR-001** — Settings > Preferences MUST have a Language choice with English and 中文. A new install, and an upgrade from v2, start in English. The choice is saved in Plato, so every browser and the phone app use the same one. Picking a language saves it and changes the page at once, with no **Save** press; text not yet saved in the two boxes of Preferences stays. If it cannot be saved, the choice goes back and the page says so. Other devices show it when they next load a page.
- **FR-002** — In Chinese, every word Plato itself shows MUST be in Chinese: every page and message of v2, the unlock page, the "page not found" page, browser tab titles, and the names a screen reader says, such as 设置 for the gear. Words that come from outside stay as they are: product names (Plato, ChatGPT, Tailscale), what the tutor writes, what the learner writes, and ChatGPT's own pages.
- **FR-003** — The phone app's "can't reach Plato" page MUST use the language Plato last showed on that phone. Before the app has reached Plato once, it is English. The page's **Try again** button and what a screen reader announces on it follow the same language.
- **FR-004** — Plato MUST keep asking the tutor to write in the language the learner writes in (v2 FR-003). The language of Plato's words is not given to the tutor.
- **FR-005** — The Chinese words MUST follow these rules, and the full list of words is kept with the wireframes:
  - It reads like an app written in Chinese, not word for word: "Continue" is 继续学习, "You left partway" is 上次没学完.
  - The tutor is 老师, a subject is 课程, and ChatGPT's plan is always 套餐, never 订阅. The learner is 你, never 您.
  - One space goes between Chinese and a Latin word or a number: 第 1 课, 正在使用 ChatGPT 套餐.
  - Punctuation in Chinese text is full-width (，。？：（）“”), with no space between a mark and the Latin word or number next to it. Something still going on, and a shortened title, end with one "…" (老师正在输入…), never "..." or "……".
  - Each line of the word list is marked as a button, title, state, short message or sentence. Buttons, titles, states and short messages have no full stop. Whole sentences of explanation do, such as the line under a subject's title on Today (老师会先问你几个问题。), the hint in Settings, the line under "page not found", and the text of the "can't reach Plato" page. Hints on the unlock page, such as 密码错误, are short messages. A line that is two clauses joined by a comma, such as 无法连接 Plato，输入的内容已保留, is a short message.
- **FR-006** — Chinese characters MUST use the device's own fonts (PingFang on Apple devices, Microsoft YaHei on Windows); Plato ships no Chinese font. Latin letters and numbers in a Chinese line stay in Plato's own font, as in English. Chinese punctuation, "…" and quotation marks included, is drawn in the Chinese font, so that it sits and sizes as Chinese does. A page in Chinese is marked as Simplified Chinese, so that the browser and a screen reader read it as such and never pick Traditional or Japanese shapes.
- **FR-007** — Chinese MUST need no more room than the layout gives English, down to a 320 px wide phone:
  - Every button keeps its height and padding, and every row of buttons and the line under the box still fit on one line.
  - A long subject title is shortened with "…" as in English, while 第 1 课 is never shortened.
  - A number stays on one line with the words it belongs to (第 1 课, 12 月 3 日, 约 15 分钟).
  - A Latin word is not split across two lines, unless it is wider than the line, such as a long path the tutor wrote.
  - In Plato's own titles, the last line never holds one Chinese character alone, or one followed only by punctuation. In titles the tutor writes, such as an outline point or a note's title, Plato avoids it but cannot promise it. A one-character title is not counted.
- **FR-008** — Dates and lengths that Plato writes MUST follow the language: 今天, 昨天, 12 月 3 日 (2025 年 12 月 3 日 in another year), 约 15 分钟. Today, yesterday and this year are counted by Plato's learning day, as in English. The 2,000-character limit in Settings keeps v2's count: every Chinese character counts as one, including rare ones like 𠮷 that computers store as two units.
- **FR-009** — Plato MUST ask the tutor to explain a whole point of the outline in one turn, asking nothing on the way, and to end that turn by asking whether the learner has questions. The question still names what was explained and asks nothing else (v2 FR-005). A turn can be longer than before to hold the whole point. This covers the turns that explain a point; the closing turn (v2 FR-006), a turn that answers the learner's own question, a turn that only asks about points taught before (v2 FR-007), the first meeting and the work after the lesson are as in v2.

### Changes to the Baseline

- v2 Assumptions: "Plato's own buttons and pages in Chinese" moves from out of scope into this release.
- v1.6 SC-006: the phone app's "can't reach Plato" page follows Plato's language as well as the device's light or dark.
- v2 FR-005: the tutor stops after each point, not after each thing it explains (FR-009). v2 Key Entities, Point: "each with its stop" becomes "with one stop at its end". v2 User Story 2's "stop now and then" and v2 SC-010's "at least one stop that names what was just explained" are read as FR-009 says.

### Key Entities

- **Language** — English or 中文: the language of Plato's own words, saved once for all devices. It does not decide the language of the tutor.

## Success Criteria

### Measurable Outcomes

- **SC-001** — With Chinese picked on the computer, the phone app, reloaded, shows Chinese, and a second browser shows Chinese after a reload. Every page, the unlock page included, comes from the server already in the saved language and marked as such, before any script runs, so no English shows first. The "page not found" page is the one exception (the maintainer's pick): without scripts it only has to answer 404 with the Chinese words in its page data, and once scripts run its language mark and tab title are Chinese; a short blank page before that is allowed, and no English shows at any point. The page changes with no **Save** press, and unsaved text in the two boxes stays. With saving made to fail by a test hook, which is off in the real app, the choice goes back and the message is in the language the page is in; with the hook off, the same pick is saved. Two picks in quick succession end on the last one, also when the first answers late. Picking English turns all of them back. A new install and an upgraded v2 open in English.
- **SC-002** — In Chinese, on the computer and at 390 px and 320 px, every page and state in the wireframes (Today in each state, a lesson with each line under the box, the subject's page, the note, Settings with both tabs and every connection state, every dialog, the unlock page, "page not found") is scanned: its text, the names a screen reader gets, placeholders and the tab title hold no Latin word except product names, subject titles, what the tutor or learner wrote, numbers and web addresses. Removing one Chinese line from Plato's words makes this fail. In English the same pages are as in v2. Text typed and not sent stays after the language is changed on another device and the page reloads, and a subject titled in English keeps its title in Chinese Plato.
- **SC-003** — The "can't reach Plato" page is in the language of the last Plato page the phone showed, and in English when the app never showed one. The language counts as shown once a page, the unlock page included, has loaded, or the language was switched on it. So it follows a switch made on the phone without a reload, and it stays as last shown when the language was switched on the computer while the app only checked the connection without loading a page. Cold start and return from the background are both checked, and so are **Try again**, the trying state, and what a screen reader announces when Plato still cannot be reached.
- **SC-004** — With a scripted tutor that records what it is given, a lesson run with Plato in Chinese and the same lesson in English give the tutor identical input. A change that adds Plato's language to it makes this fail. With Plato in Chinese, a learner's message in English and the scripted tutor's English answer show as they were written, with Plato's own words around them in Chinese.
- **SC-005** — In Chinese:
  - at 390 px and 320 px, every row of buttons and every line under the box is on one line, uncut and not overflowing, and no button is taller or has other padding than in English;
  - a 60-character subject title ends with "…" while 第 N 课 stays whole;
  - 第 1 课, 12 月 3 日 and 约 15 分钟 are never split across two lines, also at a width where the line would break there;
  - a 40-character path written by the tutor breaks to fit the line, while a 12-letter word is moved whole;
  - swept over every width from 300 to 430 px, in Chrome and in the phone's WebKit: no title Plato writes ends with one Chinese character alone, and neither does the 这次先不讲 line of the wireframes, which ends with 试 alone at some widths under the browser's default wrapping;
  - with the clock moved by a test hook, dates read 今天, 昨天, 12 月 3 日 and, for another year, 2025 年 12 月 3 日, across midnight of the learning day and the turn of the year; plan.md lists the lengths to check;
  - the page is marked as Simplified Chinese, and the fonts asked for put PingFang SC and Microsoft YaHei first for Chinese characters and punctuation, and Plato's own font for Latin letters and numbers; no Chinese font file is loaded. On the phone, the Chinese, "…" and quotation marks are seen drawn in PingFang.
- **SC-006** — Every line of the word list passes a check over the whole list: one space between Chinese and a Latin word or number, none between a mark and the Latin word or number next to it, full-width marks only, one "…", no 订阅 and no 您, and a full stop exactly on the lines marked as sentences. The text Plato shows equals the list's Chinese column, line for line, both ways. The maintainer approves the list when she merges the wireframes.
- **SC-007** — With a scripted tutor that records what it is given, every turn that explains a point asks for the whole point in one turn with the question at its end, and no turn asks for a stop after each explanation or for a short turn, and the closing turn's request is as in v2; a copy of the v2 request planted in the instructions makes this fail. In the maintainer's first real lesson after the release, QA reading its page finds one question per point taught, at the end of the turn that explains it and naming what was explained, and no question inside that turn; turns that were stopped, failed or cut by the lesson's limit are left out of the count. A long turn still shows its first piece before the next is ready and ends within 1 s of **Stop** (v2 SC-002), and the lesson's time limit still counts it (v2 FR-006). No lesson is run for this check alone.

## Assumptions

- v2 keeps the words of its new pages in one file (v2 plan). The pages kept from v1.6 (the unlock page, Connections, the phone app) still hold their own words, and plan.md moves them to the same place.
- The 12 px text, such as the line under the box and the 我 label, stays 12 px. The maintainer looks at it on her phone before release; if she finds it hard to read, the size is brought to her before anything changes.
- Nothing here spends ChatGPT usage.
- The phone app's Sources sheet belongs to v1's courses and goes with them in v2; it is not translated.
- Out of scope: what Plato shows only in a terminal (the passcode question when installing, logs) and the README, which stay English; other languages, following the device's language by itself, Chinese for ChatGPT's own sign-in and usage pages, and a Chinese name for Plato.
