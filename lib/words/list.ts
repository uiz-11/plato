import { aboutEn, aboutZh, dayEn, dayZh, type When } from "./format"
import { fn, line } from "./kinds"

/**
 * The tutor's description of a diagram: its own text, whichever language it is
 * in. The wireframes' example has it in both, so a pair stands for that.
 */
export type Described = string | { en: string; zh: string }
const said = (d: Described, language: "en" | "zh") =>
  typeof d === "string" ? d : d[language]

/** A blue box of a diagram, or a small one inside the box named `at`. */
export interface Blue {
  words: string
  at?: string
}

// Every word Plato shows, in English and Chinese: the wireframes' details
// page, section B (v2.1 T001, D1, D2). A test keeps this list and that page
// equal. Code asks for a line by its key, never by its English text.
export const LIST = {
  "lesson.newSubject": line("Title", "New subject", "新课程"),
  "lesson.subjectLesson": fn(
    "Title",
    (s: string, n: number) => `${s} · Lesson ${n}`,
    (s, n) => `${s} · 第 ${n} 课`,
    [["Istio", 1]]
  ),
  "lesson.you": line("Title", "You", "我"),
  "lesson.sayItOrTypeIt": line(
    "State",
    "Say it or type it…",
    "打字或语音输入…"
  ),
  "lesson.send": line("Button", "Send", "发送"),
  "lesson.writing": line("State", "Writing…", "老师正在输入…"),
  "lesson.stop": line("Button", "Stop", "停止"),
  "lesson.leavingOut": fn(
    "Title",
    (rest: string) => `Leaving out: ${rest}`,
    (rest) => `这次先不讲：${rest}`,
    [["…"]]
  ),
  "underBox.usingChatgptPlanManageUsage": line(
    "State",
    "Using ChatGPT plan · Manage usage",
    "正在使用 ChatGPT 套餐 · 管理用量"
  ),
  "underBox.usageLimitReachedManageUsage": line(
    "State",
    "Usage limit reached · Manage usage · Try again",
    "额度已用完 · 管理用量 · 重试"
  ),
  "underBox.cantUseChatgptOpenSettings": line(
    "State",
    "Can’t use ChatGPT · Open Settings · Try again",
    "ChatGPT 连接异常 · 去设置 · 重试"
  ),
  "underBox.yourTutorCouldntFinishTry": line(
    "State",
    "Your tutor couldn’t finish · Try again",
    "回复失败 · 重试"
  ),
  "underBox.cantReachPlatoWhatYou": line(
    "Message",
    "Can’t reach Plato. What you write is kept.",
    "无法连接 Plato，输入的内容已保留"
  ),
  "underBox.thisLessonHasEnded": line(
    "State",
    "This lesson has ended.",
    "这节课已结束"
  ),
  "underBox.openSettings": line("Button", "Open Settings", "去设置"),
  "today.today": line("Title", "Today", "今天"),
  "today.notes": line("Button", "Notes ›", "笔记 ›"),
  "today.start": line("Button", "Start", "开始学习"),
  "today.continue": line("Button", "Continue", "继续学习"),
  "today.tryAgain": line("Button", "Try again", "重试"),
  // v2.3 D47: on Today, after a page learns its subject was deleted elsewhere.
  "today.deletedElsewhere": line(
    "Message",
    "This subject was deleted on another device or tab.",
    "这门课程已在其他设备或标签页删除"
  ),
  "today.deleted": fn(
    "Message",
    (name: string) => `Deleted “${name}”.`,
    (name) => `已删除“${name}”`,
    [["<name>"]]
  ),
  "today.about": fn(
    "State",
    (minutes: number) => aboutEn(minutes),
    (minutes) => aboutZh(minutes),
    [[1], [15], [59], [60], [90]]
  ),
  "today.youLeftPartway": line("State", "You left partway", "上次没学完"),
  "today.chatgptUsageLimitReached": line(
    "State",
    "ChatGPT usage limit reached",
    "ChatGPT 额度已用完"
  ),
  "today.firstMeeting": line("Title", "First meeting", "认识一下"),
  "today.whatsNext": line("Title", "What’s next", "接下来学什么"),
  "today.finished": line("State", "Finished", "已学完"),
  "today.startToChooseWhatsNext": line(
    "Sentence",
    "Start to choose what’s next",
    "点“开始学习”，选下一步学什么。"
  ),
  "today.whatDoYouWantTo": line(
    "Title",
    "What do you want to learn?",
    "你想学什么？"
  ),
  "today.aTutorStartsWithA": line(
    "Sentence",
    "A tutor starts with a few questions",
    "老师会先问你几个问题。"
  ),
  "afterLesson.yourTutorIsWritingYour": line(
    "Sentence",
    "Your tutor is writing your note and preparing this lesson. You can close Plato.",
    "老师正在整理笔记、准备下一课，你可以先去忙别的。"
  ),
  "afterLesson.yourTutorIsPreparingThis": line(
    "Sentence",
    "Your tutor is preparing this lesson. You can close Plato.",
    "老师正在准备下一课，你可以先去忙别的。"
  ),
  "afterLesson.yourTutorIsWritingYour2": line(
    "Sentence",
    "Your tutor is writing your note. You can close Plato.",
    "老师正在整理笔记，你可以先去忙别的。"
  ),
  "afterLesson.chatgptUsageLimitReachedBefore": line(
    "Sentence",
    "ChatGPT usage limit reached before your tutor finished your note and this lesson. Manage usage",
    "ChatGPT 额度已用完，笔记和下一课还没准备好。管理用量"
  ),
  "afterLesson.chatgptUsageLimitReachedBefore2": line(
    "Sentence",
    "ChatGPT usage limit reached before your tutor finished preparing this lesson. Manage usage",
    "ChatGPT 额度已用完，下一课还没准备好。管理用量"
  ),
  "afterLesson.chatgptUsageLimitReachedBefore3": line(
    "Sentence",
    "ChatGPT usage limit reached before your tutor finished your note. Manage usage",
    "ChatGPT 额度已用完，笔记还没整理好。管理用量"
  ),
  "afterLesson.platoCantUseYourChatgpt": line(
    "Sentence",
    "Plato can’t use your ChatGPT account, so your note and this lesson aren’t finished. Open Settings",
    "ChatGPT 连接异常，笔记和下一课还没准备好。去设置"
  ),
  "afterLesson.platoCantUseYourChatgpt2": line(
    "Sentence",
    "Plato can’t use your ChatGPT account, so this lesson isn’t prepared. Open Settings",
    "ChatGPT 连接异常，下一课还没准备好。去设置"
  ),
  "afterLesson.platoCantUseYourChatgpt3": line(
    "Sentence",
    "Plato can’t use your ChatGPT account, so your note isn’t finished. Open Settings",
    "ChatGPT 连接异常，笔记还没整理好。去设置"
  ),
  "afterLesson.yourTutorCouldntFinishYour": line(
    "Sentence",
    "Your tutor couldn’t finish your note and this lesson.",
    "笔记和下一课没能准备好。"
  ),
  "afterLesson.yourTutorCouldntPrepareThis": line(
    "Sentence",
    "Your tutor couldn’t prepare this lesson.",
    "下一课没能准备好。"
  ),
  "afterLesson.yourTutorCouldntFinishYour2": line(
    "Sentence",
    "Your tutor couldn’t finish your note.",
    "笔记没能整理好。"
  ),
  // v2.3 D28: deleting a subject from its page.
  "subject.deleteSubjectMenu": line("Button", "Delete subject…", "删除课程…"),
  "subject.deleteName": fn(
    "Title",
    (name: string) => `Delete “${name}”?`,
    (name) => `删除“${name}”？`,
    [["<name>"], ["Rust"]]
  ),
  "subject.itsOutlineLessonsNotes": line(
    "Sentence",
    "Its outline, lessons, notes and sources will be deleted. This can’t be undone.",
    "它的大纲、每节课、笔记和资料会一起删除，删除后无法恢复。"
  ),
  "subject.cancel": line("Button", "Cancel", "取消"),
  "subject.deleteSubject": line("Button", "Delete subject", "删除课程"),
  "subject.deleting": line("State", "Deleting…", "正在删除…"),
  "subject.couldntDelete": line(
    "Message",
    "Couldn’t delete. Try again.",
    "删除失败，请重试"
  ),
  "subject.outline": line("Title", "Outline", "大纲"),
  "subject.notes": line("Title", "Notes", "笔记"),
  "subject.backToday": line("Button", "‹ Today", "‹ 今天"),
  "subject.backSubject": fn(
    "Button",
    (name: string) => `‹ ${name}`,
    (name) => `‹ ${name}`,
    [["Istio"]]
  ),
  "subject.backNewSubject": line("Button", "‹ New subject", "‹ 新课程"),
  "subject.backNote": line("Button", "‹ Note", "‹ 笔记"),
  "subject.lessonDay": fn(
    "State",
    (n: number, when: When) => `Lesson ${n} · ${dayEn(when)}`,
    (n, when) => `第 ${n} 课 · ${dayZh(when)}`,
    [
      [2, "today"],
      [1, "yesterday"],
      [1, { month: 12, day: 3 }],
      [1, { year: 2025, month: 12, day: 3 }],
      [1, { year: 2025, month: 12, day: 30 }],
    ]
  ),
  "subject.lessonLength": fn(
    "State",
    (n: number, minutes: number) => `Lesson ${n} · ${aboutEn(minutes)}`,
    (n, minutes) => `第 ${n} 课 · ${aboutZh(minutes)}`,
    [[3, 15]]
  ),
  "subject.noNotesYet": line("State", "No notes yet.", "暂无笔记"),
  "subject.yourTutorIsWritingThis": line(
    "State",
    "Your tutor is writing this note",
    "笔记整理中…"
  ),
  "subject.noteNotFinished": line("State", "Note not finished", "笔记未完成"),
  "subject.yourExplanation": line("Title", "Your explanation", "你的理解"),
  "subject.whatYouSaid": line("Title", "What you said", "你的原话"),
  "subject.whereYouGotStuck": line(
    "Title",
    "Where you got stuck",
    "卡住的地方"
  ),
  "subject.thinkAboutItUntilNext": line(
    "Title",
    "Think about it until next time",
    "课后思考"
  ),
  "subject.seeTheWholePage": line("Button", "See the whole page", "查看全文"),
  "subject.lesson3": fn(
    "Title",
    (n: number) => `Lesson ${n}`,
    (n) => `第 ${n} 课`,
    [[3]]
  ),
  "subject.yourTutorIsWritingYour": fn(
    "Sentence",
    (n: number) =>
      `Your tutor is writing your note and preparing lesson ${n}. You can close Plato.`,
    (n) => `老师正在整理笔记、准备第 ${n} 课，你可以先去忙别的。`,
    [[2]]
  ),
  "subject.yourTutorIsPreparingLesson": fn(
    "Sentence",
    (n: number) => `Your tutor is preparing lesson ${n}. You can close Plato.`,
    (n) => `老师正在准备第 ${n} 课，你可以先去忙别的。`,
    [[2]]
  ),
  "subject.chatgptUsageLimitReachedBefore": fn(
    "Sentence",
    (n: number) =>
      `ChatGPT usage limit reached before your tutor finished your note and lesson ${n}. Manage usage`,
    (n) => `ChatGPT 额度已用完，笔记和第 ${n} 课还没准备好。管理用量`,
    [[2]]
  ),
  "subject.chatgptUsageLimitReachedBefore2": fn(
    "Sentence",
    (n: number) =>
      `ChatGPT usage limit reached before your tutor finished preparing lesson ${n}. Manage usage`,
    (n) => `ChatGPT 额度已用完，第 ${n} 课还没准备好。管理用量`,
    [[2]]
  ),
  "subject.platoCantUseYourChatgpt": fn(
    "Sentence",
    (n: number) =>
      `Plato can’t use your ChatGPT account, so your note and lesson ${n} aren’t finished. Open Settings`,
    (n) => `ChatGPT 连接异常，笔记和第 ${n} 课还没准备好。去设置`,
    [[2]]
  ),
  "subject.platoCantUseYourChatgpt2": fn(
    "Sentence",
    (n: number) =>
      `Plato can’t use your ChatGPT account, so lesson ${n} isn’t prepared. Open Settings`,
    (n) => `ChatGPT 连接异常，第 ${n} 课还没准备好。去设置`,
    [[2]]
  ),
  "subject.yourTutorCouldntFinishYour": fn(
    "Sentence",
    (n: number) => `Your tutor couldn’t finish your note and lesson ${n}.`,
    (n) => `笔记和第 ${n} 课没能准备好。`,
    [[2]]
  ),
  "subject.yourTutorCouldntPrepareLesson": fn(
    "Sentence",
    (n: number) => `Your tutor couldn’t prepare lesson ${n}.`,
    (n) => `第 ${n} 课没能准备好。`,
    [[2]]
  ),
  "source.number": fn(
    "Title",
    (n: number) => `Source ${n}`,
    (n) => `来源 ${n}`,
    [[1]]
  ),
  "source.open": fn(
    "Button",
    (host: string) => `Open ${host}`,
    (host) => `打开 ${host}`,
    [["istio.io"]]
  ),
  "preferences.settings": line("Title", "Settings", "设置"),
  "preferences.preferences": line("Title", "Preferences", "偏好"),
  "preferences.connections": line("Title", "Connections", "连接"),
  "preferences.language": line("Title", "Language", "语言"),
  "preferences.english": line("Button", "English", "English"),
  "preferences.chinese": line("Button", "中文", "中文"),
  "preferences.learner": line(
    "Title",
    "What your tutor knows about you",
    "老师对你的了解"
  ),
  "preferences.notes": line("Title", "How your tutor teaches you", "教学方式"),
  "preferences.empty": line(
    "Sentence",
    "Your tutor writes this after your first lesson. You can write here too.",
    "上完第 1 课，老师会写在这里，你也可以自己改。"
  ),
  "preferences.save": line("Button", "Save", "保存"),
  "preferences.saved": line("State", "Saved", "已保存"),
  "preferences.failed": line(
    "Message",
    "Couldn’t save. Try again.",
    "保存失败，请重试"
  ),
  "preferences.tooLong": fn(
    "Message",
    (n: number) =>
      `Too long by ${n} ${n === 1 ? "character" : "characters"}. Shorten it to save.`,
    (n) => `超出 ${n} 字，请删减后保存`,
    [[143], [1]]
  ),
  "connections.connected": line("State", "Connected", "已连接"),
  "connections.notConnected": line("State", "Not connected", "未连接"),
  "connections.planUsageOff": line("State", "Plan usage off", "未授权使用套餐"),
  "connections.needsReconnecting": line(
    "State",
    "Needs reconnecting",
    "需重新连接"
  ),
  "connections.notEligible": line("State", "Not eligible", "该账号暂不支持"),
  "connections.manageUsage": line("Button", "Manage usage", "管理用量"),
  "connections.chatgptAccount": line(
    "Title",
    "ChatGPT account",
    "ChatGPT 账号"
  ),
  "connections.switchAccount": line("Button", "Switch account", "切换账号"),
  "connections.disconnect": line("Button", "Disconnect", "断开连接"),
  "connections.reconnect": line("Button", "Reconnect", "重新连接"),
  "connections.checkAgain": line("Button", "Check again", "重新检测"),
  "connections.checkEligibility": line(
    "Button",
    "Check eligibility",
    "检测是否可用"
  ),
  "connections.allowPlanUsage": line(
    "Button",
    "Allow plan usage",
    "授权使用套餐"
  ),
  "connections.continueWithChatgpt": line(
    "Button",
    "Continue with ChatGPT",
    "使用 ChatGPT 登录"
  ),
  "connections.chooseAChatgptAccount": line(
    "Title",
    "Choose a ChatGPT account",
    "选择 ChatGPT 账号"
  ),
  "connections.chatgptSettings": line(
    "Button",
    "ChatGPT settings",
    "ChatGPT 设置"
  ),
  "connections.connectToLearnWithYour": line(
    "Title",
    "Connect to learn with your ChatGPT plan",
    "连接 ChatGPT 账号，用你的套餐学习"
  ),
  "connections.connectFromYourComputerTo": line(
    "Title",
    "Connect from your computer to learn with your ChatGPT plan",
    "请在电脑上连接 ChatGPT 账号"
  ),
  "connections.platoGetsYourBasicAccount": line(
    "Sentence",
    "Plato gets your basic account details, such as email and profile, and can ask to use your plan. It can’t see your ChatGPT conversations.",
    "Plato 会获取你的账号基本信息（如邮箱和头像），并可申请使用你的套餐，但看不到你的 ChatGPT 对话。"
  ),
  "connections.planUsageIsOffAllow": line(
    "Sentence",
    "Plan usage is off. Allow it in ChatGPT to continue.",
    "未授权使用套餐，请在 ChatGPT 中授权后继续。"
  ),
  "connections.chatgptNoLongerAcceptsThis": line(
    "Sentence",
    "ChatGPT no longer accepts this account’s session. Reconnect to continue.",
    "ChatGPT 登录已失效，请重新连接。"
  ),
  "connections.chatgptRefusedPlanUsageFor": line(
    "Sentence",
    "ChatGPT refused plan usage for this account or workspace. Check again or switch accounts.",
    "该账号或工作区暂不支持使用套餐，请重新检测或切换账号。"
  ),
  "connections.openThePlatoAppOn": line(
    "Sentence",
    "Open the Plato app on your Mac and set up ChatGPT in its Settings.",
    "请在 Mac 上打开 Plato，在设置中连接 ChatGPT。"
  ),
  "connections.connectedToChatgpt": line(
    "Message",
    "Connected to ChatGPT.",
    "已连接 ChatGPT"
  ),
  "connections.signedInPlanUsageStays": line(
    "Message",
    "Signed in. Plan usage stays off until you allow it.",
    "已登录，授权后才能使用套餐"
  ),
  "connections.planUsageWasntAllowedSo": line(
    "Message",
    "Plan usage wasn’t allowed, so your current account stays active.",
    "未授权使用套餐，继续使用当前账号"
  ),
  "connections.chatgptSignInWasCancelled": line(
    "Message",
    "ChatGPT sign-in was cancelled. Nothing changed.",
    "已取消登录，设置未改变"
  ),
  "connections.chatgptSignedInADifferent": line(
    "Message",
    "ChatGPT signed in a different account. To add it, choose Continue with ChatGPT.",
    "ChatGPT 登录的是另一个账号，要添加它，请点“使用 ChatGPT 登录”"
  ),
  "connections.thatSignInExpiredTry": line(
    "Message",
    "That sign-in expired. Try again.",
    "登录已过期，请重试"
  ),
  "connections.couldntConnectToChatgptTry": line(
    "Message",
    "Couldn’t connect to ChatGPT. Try again.",
    "连接失败，请重试"
  ),
  "connections.couldntStartConnectingToChatgpt": line(
    "Message",
    "Couldn’t start connecting to ChatGPT. Try again.",
    "无法开始连接 ChatGPT，请重试"
  ),
  "connections.chatgptAcceptedThisAccountYoure": line(
    "Message",
    "ChatGPT accepted this account. You’re connected.",
    "该账号可以使用，已连接"
  ),
  "connections.chatgptStillRefusesPlanUsage": line(
    "Message",
    "ChatGPT still refuses plan usage for this account. Try another account.",
    "该账号仍不支持使用套餐，请换一个账号"
  ),
  "connections.youveReachedAUsageLimit": line(
    "Sentence",
    "You’ve reached a usage limit. It may be your ChatGPT plan’s or one set for Plato. Manage usage",
    "额度已用完，可能是 ChatGPT 套餐的额度，也可能是给 Plato 设的额度。管理用量"
  ),
  "connections.couldntReachChatgptTryAgain": line(
    "Message",
    "Couldn’t reach ChatGPT. Try again.",
    "无法连接 ChatGPT，请重试"
  ),
  "connections.switchedAccounts": line(
    "Message",
    "Switched accounts.",
    "已切换账号"
  ),
  "connections.yourCurrentAccountStaysActive": line(
    "Sentence",
    "Your current account stays active until the new one allows plan usage.",
    "新账号授权使用套餐前，仍使用当前账号。"
  ),
  "connections.orAddAnotherAccountOr": line(
    "Title",
    "Or add another account or workspace:",
    "或添加其他账号或工作区："
  ),
  "connections.disconnectChatgpt": line(
    "Title",
    "Disconnect ChatGPT?",
    "确定断开 ChatGPT 吗？"
  ),
  "connections.keepConnected": line("Button", "Keep connected", "取消"),
  "connections.yourNotesStayToFully": line(
    "Sentence",
    "Your notes stay. To fully revoke access, also remove Plato in ChatGPT settings.",
    "笔记不会被删除。如需彻底撤销授权，还要在 ChatGPT 设置中移除 Plato。"
  ),
  "connections.disconnectedYourNotesStayAvailable": line(
    "Message",
    "Disconnected. Your notes stay available.",
    "已断开连接，笔记不受影响"
  ),
  "connections.toFullyRevokeAccessRemove": line(
    "Message",
    "To fully revoke access, remove Plato in ChatGPT settings.",
    "如需彻底撤销授权，请在 ChatGPT 设置中移除 Plato"
  ),
  "connections.couldntDisconnectChatgptTryAgain": line(
    "Message",
    "Couldn’t disconnect ChatGPT. Try again.",
    "断开失败，请重试"
  ),
  "connections.connectFromYourComputer": line(
    "Title",
    "Connect from your computer",
    "在电脑上连接"
  ),
  "connections.chatgptCantReturnToA": line(
    "Sentence",
    "ChatGPT can’t return to a server, so sign in on your computer and send the session here. From your Plato folder on your computer, run:",
    "无法在此设备登录 ChatGPT。请在电脑上登录，并在 Plato 文件夹中运行以下命令："
  ),
  "connections.chatgptCantShowUsageOr": line(
    "Sentence",
    "ChatGPT can’t show usage or revoke access for this server separately. To remove access, disconnect here, then remove Plato in ChatGPT settings.",
    "此设备的用量和授权在 ChatGPT 中统一管理。如需撤销授权，请先断开连接，再前往 ChatGPT 设置移除 Plato。"
  ),
  "dialogs.learnWithYourChatgptPlan": line(
    "Title",
    "Learn with your ChatGPT plan",
    "用你的 ChatGPT 套餐学习"
  ),
  "dialogs.notNow": line("Button", "Not now", "以后再说"),
  "dialogs.fixYourChatgptConnection": line(
    "Title",
    "Fix your ChatGPT connection",
    "ChatGPT 连接异常"
  ),
  "dialogs.platoNeedsItToContinue": line(
    "Sentence",
    "Plato needs it to continue.",
    "重新连接后才能继续学习。"
  ),
  "dialogs.goToSettings": line("Button", "Go to Settings", "去设置"),
  "dialogs.youreUsingYourChatgptPlan": line(
    "Title",
    "You’re using your ChatGPT plan",
    "当前使用的是你的 ChatGPT 套餐"
  ),
  "dialogs.eligibleUsageInPlatoCounts": line(
    "Sentence",
    "Eligible usage in Plato counts toward your ChatGPT plan. You can manage it in ChatGPT settings.",
    "在 Plato 里的用量计入你的 ChatGPT 套餐，可以在 ChatGPT 设置中管理。"
  ),
  "dialogs.gotIt": line("Button", "Got it", "知道了"),
  "phone.cantReachPlato": line("Title", "Can’t reach Plato", "无法连接 Plato"),
  "phone.platoRunsOnYourComputer": line(
    "Sentence",
    "Plato runs on your computer. Check that it’s on and awake, and that this phone is on your private network.",
    "Plato 运行在你的电脑上。请确认电脑已开机且未休眠，手机已连接 Tailscale。"
  ),
  "phone.stillCantReachPlato": line(
    "Message",
    "Still can’t reach Plato.",
    "仍无法连接，请稍后重试"
  ),
  "phone.trying": line("State", "Trying…", "正在连接…"),
  "phone.checkingConnection": line(
    "State",
    "Checking connection…",
    "正在检测网络…"
  ),
  "unlock.plato": line("Title", "Plato", "Plato"),
  "unlock.enterYourPasscodeToContinue": line(
    "Message",
    "Enter your passcode to continue.",
    "请输入密码"
  ),
  "unlock.passcode": line("Title", "Passcode", "密码"),
  "unlock.unlock": line("Button", "Unlock", "解锁"),
  "unlock.unlocking": line("State", "Unlocking…", "正在解锁…"),
  "unlock.enterYourPasscode": line(
    "Message",
    "Enter your passcode.",
    "请输入密码"
  ),
  "unlock.thatPasscodeIsntRight": line(
    "Message",
    "That passcode isn’t right.",
    "密码错误"
  ),
  "notFound.pageNotFound": line("Title", "Page not found", "未找到页面"),
  "notFound.theresNothingAtThisAddress": line(
    "Sentence",
    "There’s nothing at this address.",
    "该地址没有内容，请检查链接。"
  ),
  "notFound.backToToday": line("Button", "Back to Today", "返回首页"),
  "notFound.sessionNotFound": line(
    "Title",
    "Session not found",
    "找不到这节课"
  ),
  "notFound.theresNoSessionAtThis": line(
    "Sentence",
    "There’s no session at this address.",
    "这个地址没有这节课，可能是链接错了。"
  ),
  "tabTitle.settingsPlato": line("Title", "Settings · Plato", "设置 · Plato"),
  "tabTitle.lessonPlato": line("Title", "Lesson · Plato", "上课 · Plato"),
  "tabTitle.unlockPlato": line("Title", "Unlock · Plato", "解锁 · Plato"),
  "tabTitle.pageNotFoundPlato": line(
    "Title",
    "Page not found · Plato",
    "未找到页面 · Plato"
  ),
  "tabTitle.subject": fn(
    "Title",
    (title: string) => `${title} · Plato`,
    (title) => `${title} · Plato`,
    [["Istio"]]
  ),
  "names.settings": line("Button", "Settings", "设置"),
  "names.newSubject": line("Button", "New subject", "新建课程"),
  "names.switchToDark": line("Button", "Switch to dark", "切换到深色"),
  "names.switchToLight": line("Button", "Switch to light", "切换到浅色"),
  "names.more": line("Button", "More", "更多"),
  "names.close": line("Button", "Close", "关闭"),
  "names.opensInANewTab": line(
    "Message",
    "(opens in a new tab)",
    "（在新标签页打开）"
  ),
  "names.opensChatgpt": line("Message", "(opens ChatGPT)", "（打开 ChatGPT）"),
  "names.loading": line("State", "Loading…", "加载中…"),
  "names.notifications": line("Title", "Notifications", "通知"),
  "names.leaveTheLesson": line("Button", "Leave the lesson", "离开这节课"),
  "names.subjectActions": line("Button", "Subject actions", "课程操作"),
  "names.chatgptActions": line("Button", "ChatGPT actions", "ChatGPT 操作"),
  "names.yourMessage": line("Title", "Your message", "你的消息"),
  "names.main": line("Title", "Main", "主导航"),
  "names.skipToContent": line("Button", "Skip to content", "跳到正文"),
  "names.taught": line("State", "Taught", "已讲过"),
  // A diagram's name: its description, then its blue boxes in the tutor's
  // order; a small box is said "small at box" ("box 里的 small").
  "names.trafficEntersTheMeshIn": fn(
    "Sentence",
    (description: Described, blue: Blue[]) =>
      blue.length
        ? `${said(description, "en")} In blue: ${blue
            .map((b) => (b.at ? `${b.words} at ${b.at}` : b.words))
            .join(", ")}.`
        : said(description, "en"),
    (description, blue) =>
      blue.length
        ? `${said(description, "zh")}蓝色部分：${blue
            .map((b) => (b.at ? `${b.at} 里的 ${b.words}` : b.words))
            .join("、")}。`
        : said(description, "zh"),
    [
      [
        { en: "Traffic enters the mesh.", zh: "流量进入网格。" },
        [{ words: "Gateway" }, { words: "Policy", at: "Sidecar" }],
      ],
    ]
  ),

  // v3: the chat and Subjects, the wireframes' F (D60). Lines that stay as
  // they were keep their keys above.
  "chat.teacher": line("Title", "Teacher", "老师"),
  "chat.notSure": line("Button", "Not sure", "不确定"),
  "chat.optionsCount": fn(
    "Button",
    (n: number) => `${n} options`,
    (n) => `${n} 个选项`,
    [[5]]
  ),
  "chat.chosen": line("State", "Chosen", "已选"),
  "chat.typeAMessage": line("State", "Type a message", "输入消息"),
  "chat.listening": line("State", "Listening", "正在聆听"),
  "chat.transcribing": line("State", "Transcribing…", "正在识别…"),
  "chat.microphoneBlockedPhone": line(
    "Message",
    "Microphone blocked. Allow it in Settings.",
    "未获得麦克风权限，请在“设置”中开启"
  ),
  "chat.microphoneBlockedBrowser": line(
    "Message",
    "Microphone blocked. Allow it in your browser.",
    "未获得麦克风权限，请在浏览器设置中开启"
  ),
  "chat.noMicrophone": line("Message", "No microphone found.", "未找到麦克风"),
  "chat.nothingHeard": line("Message", "Nothing was heard.", "未识别到语音"),
  "chat.noSoundYet": line(
    "Message",
    "Nothing heard yet. Check your microphone.",
    "未检测到语音，请检查麦克风"
  ),
  "chat.voiceUnavailable": line(
    "Message",
    "Voice input isn’t available.",
    "语音输入暂不可用"
  ),
  "chat.voiceInterrupted": line(
    "Message",
    "Voice input was interrupted.",
    "语音输入已中断"
  ),
  "chat.copy": line("Button", "Copy", "复制"),
  "chat.copied": line("State", "Copied", "已复制"),
  "chat.terminal": line("Title", "Terminal", "终端"),
  "chat.couldntLoadEarlier": line(
    "State",
    "Couldn’t load earlier messages · Try again",
    "加载失败 · 重试"
  ),
  "chat.couldntReply": line(
    "State",
    "Your teacher couldn’t reply · Try again",
    "回复失败 · 重试"
  ),
  "chat.couldntFinish": line(
    "State",
    "Your teacher couldn’t finish · Try again",
    "回复中断 · 重试"
  ),
  "chat.usageResetsAt": fn(
    "State",
    (time: string) => `Usage limit reached. Resets at ${time} · Try again`,
    (time) => `额度已用完，${time} 恢复 · 重试`,
    [["16:00"]]
  ),
  "chat.usageResetsOn": fn(
    "State",
    (day: { month: number; day: number }, time: string) =>
      `Usage limit reached. Resets ${dayEn(day)} at ${time} · Try again`,
    (day, time) => `额度已用完，${dayZh(day)} ${time} 恢复 · 重试`,
    [[{ month: 12, day: 28 }, "16:00"]]
  ),
  "chat.usageReached": line(
    "State",
    "Usage limit reached · Try again",
    "额度已用完 · 重试"
  ),
  "chat.signedOut": line(
    "State",
    "Claude is signed out. Sign in on your computer · Try again",
    "Claude 未登录，请在电脑上登录 · 重试"
  ),
  "chat.onlyPictures": line(
    "Message",
    "Only pictures can be sent.",
    "仅支持发送图片"
  ),
  "chat.cantReadPicture": line(
    "Message",
    "Can’t read this picture. Choose another.",
    "无法读取该图片，请更换"
  ),
  "chat.pictureTooLong": line(
    "Message",
    "Picture too long. Send it in parts.",
    "图片过长，请分段截图"
  ),
  "chat.upToFourPictures": line(
    "Message",
    "You can send up to 4 pictures at a time.",
    "每条消息最多 4 张图片"
  ),
  "subjects.title": line("Title", "Subjects", "课程"),
  "subjects.itsChatAndPictures": line(
    "Sentence",
    "Its chat and pictures will be deleted. This can’t be undone.",
    "聊天记录和图片会一起删除，删除后无法恢复。"
  ),
  "subjects.memoryNotAffected": line(
    "Sentence",
    "Your teacher’s memory is not affected.",
    "老师的记忆不受影响。"
  ),
  "subjects.none": line("State", "No subjects yet.", "暂无课程"),
  "subjects.addOnPhone": line(
    "Message",
    "Press + at the top right to add one.",
    "点击右上角的 + 新建课程"
  ),
  "subjects.addOnComputer": line(
    "Message",
    "Press New subject on the left to add one.",
    "点击左侧的 + 新建课程"
  ),
  "subjects.couldntAdd": line(
    "Message",
    "Couldn’t add a subject. Try again.",
    "新建失败，请重试"
  ),
  "subjects.picture": line("State", "Picture", "图片"),
  "subjects.diagram": line("State", "Diagram", "图示"),
  "subjects.formula": line("State", "Formula", "公式"),
  "subjects.code": line("State", "Code", "代码"),
  "subjects.table": line("State", "Table", "表格"),
  "names.addPictures": line("Button", "Add pictures", "添加图片"),
  "names.removePicture": line("Button", "Remove picture", "移除图片"),
  "names.openPicture": line("Button", "Open picture", "查看图片"),
  "names.voiceInput": line("Button", "Voice input", "语音输入"),
  "names.stopVoiceInput": line("Button", "Stop voice input", "停止语音输入"),
  "names.latestMessages": line("Button", "Latest messages", "回到最新消息"),
  "names.backToSubjects": line("Button", "Back to Subjects", "返回课程列表"),
}
