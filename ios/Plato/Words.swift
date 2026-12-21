import Foundation

/// The app's own words (v2.1 D52): the lines of wireframes B10, in English and Chinese, in B10's order. The English
/// follows the list (`lib/words/list.ts`), and `test/phone-words.test.ts` checks both against B10.
enum Words {
  enum Language: String { case en, zh }

  /// One line of B10.
  struct Line {
    let en: String
    let zh: String
    func `in`(_ language: Language) -> String { language == .zh ? zh : en }
  }

  static let cantReach = Line(en: "Can’t reach Plato", zh: "无法连接 Plato")
  static let sentence = Line(
    en: "Plato runs on your computer. Check that it’s on and awake, and that this phone is on your private network.",
    zh: "Plato 运行在你的电脑上。请确认电脑开着、没有休眠，手机也连上了 Tailscale。")
  static let still = Line(en: "Still can’t reach Plato.", zh: "还是连不上，请稍后重试")
  static let tryAgain = Line(en: "Try again", zh: "重试")
  static let trying = Line(en: "Trying…", zh: "正在连接…")
  static let checking = Line(en: "Checking connection…", zh: "正在检测网络…")

  /// D51: the language of the last Plato page this phone showed, English before there is one. Read each time a word is
  /// drawn or announced.
  static var language: Language {
    UserDefaults.standard.string(forKey: key).flatMap(Language.init) ?? .en
  }

  /// D51: a page told its language.
  static func keep(_ language: Language) { UserDefaults.standard.set(language.rawValue, forKey: key) }

  /// For VoiceOver (D53): the language of the words drawn.
  static func voice(_ language: Language) -> String { language == .zh ? "zh-Hans" : "en" }

  static let key = "platoLanguage"
}
