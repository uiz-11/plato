// Hears one recording (v3.1 decisions D1 to D10).
//
//   hear <model file> [--warm]
//
// Input: one line, the words joined with ", ", then 16 kHz mono s16le sound
// until the input closes. Output: one line, {"text":"…"}; an empty text means
// nothing was heard. --warm asks the model even when nobody speaks, so that
// fetch.sh can have the graphics code prepared.
import AVFoundation
import Foundation
import SoundAnalysis
import whisper

let fixedLine = "好，我们继续。Okay, let's go on."
/// One under the model's room of 224, so that nothing is dropped from the front.
let promptTokens = 223
/// Three seconds, the speech classifier's window.
let window = 3 * 16000

/// The loaded model. It is freed before every exit: the graphics code's own
/// clean-up otherwise aborts the program, which leaves a crash report (D3).
var loaded: OpaquePointer?

func fail(_ status: Int32) -> Never {
  if let loaded { whisper_free(loaded) }
  exit(status)
}

let arguments = CommandLine.arguments
guard arguments.count >= 2 else { fail(64) }
let warm = arguments.dropFirst(2).contains("--warm")

// The model's own log could quote the words.
whisper_log_set({ _, _, _ in }, nil)
var contextParams = whisper_context_default_params()
contextParams.flash_attn = true
// Loaded before the input is read, so it loads while the learner talks.
guard let context = whisper_init_from_file_with_params(arguments[1], contextParams) else { fail(2) }
loaded = context

var input = Data()
do {
  while let part = try FileHandle.standardInput.read(upToCount: 1 << 16), !part.isEmpty {
    input.append(part)
  }
} catch { fail(1) }
guard let end = input.firstIndex(of: 10) else { fail(1) }
var words = String(decoding: input[..<end], as: UTF8.self)
  .components(separatedBy: ", ").filter { !$0.isEmpty }
let pcm = input[(end + 1)...]
var samples = [Int16](repeating: 0, count: pcm.count / 2)
_ = samples.withUnsafeMutableBytes { pcm.copyBytes(to: $0) }
let sound = samples.map { Float(Int16(littleEndian: $0)) / 32768 }

// Whether anybody spoke: Whisper writes words for silence and for a keyboard.

final class Ears: NSObject, SNResultsObserving {
  var speech = 0.0
  var error: Error?
  func request(_ request: SNRequest, didProduce result: SNResult) {
    if let found = (result as? SNClassificationResult)?.classification(forIdentifier: "speech") {
      speech = max(speech, found.confidence)
    }
  }
  func request(_ request: SNRequest, didFailWithError error: Error) { self.error = error }
}

func spoken(_ sound: [Float]) throws -> Bool {
  if sound.isEmpty { return false }
  let ears = Ears()
  let format = AVAudioFormat(
    commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
  let analyzer = SNAudioStreamAnalyzer(format: format)
  try analyzer.add(SNClassifySoundRequest(classifierIdentifier: .version1), withObserver: ears)
  // A shorter sound is made as long as the window with silence, here only.
  let padded = sound + [Float](repeating: 0, count: max(0, window - sound.count))
  let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(padded.count))!
  buffer.frameLength = buffer.frameCapacity
  padded.withUnsafeBufferPointer {
    buffer.floatChannelData![0].update(from: $0.baseAddress!, count: padded.count)
  }
  analyzer.analyze(buffer, atAudioFramePosition: 0)
  analyzer.completeAnalysis()
  if let error = ears.error { throw error }
  return ears.speech >= 0.3
}

// Text only, from here to the next mark: hear.test.ts builds this part alone.

// The conversion of a whole text spoils words that are simplified already, so
// it goes character by character and leaves those of GB2312 alone (D9).

let gb2312 = String.Encoding(
  rawValue: CFStringConvertEncodingToNSStringEncoding(
    CFStringEncoding(CFStringEncodings.EUC_CN.rawValue)))
let traditionalInGB2312: Set<Character> = ["於", "後", "徵", "夥", "摺", "麽"]

func simplified(_ text: String) -> String {
  // Simplified already, yet with a character that is changed: these are set aside.
  let kept = ["瞭望", "乾隆", "乾坤"]
  var replaced = text
  for (i, word) in kept.enumerated() {
    replaced = replaced.replacingOccurrences(of: word, with: String(UnicodeScalar(0xE000 + i)!))
  }
  // `乾` is in GB2312 for those names; anywhere else it is a traditional `干`.
  replaced = replaced.replacingOccurrences(of: "乾", with: "干")
    .replacingOccurrences(of: "瞭解", with: "了解")
    .replacingOccurrences(of: "藉口", with: "借口")
  var result = replaced.map { character -> String in
    let one = String(character)
    if one.data(using: gb2312) != nil && !traditionalInGB2312.contains(character) { return one }
    return one.applyingTransform(StringTransform("Hant-Hans"), reverse: false) ?? one
  }.joined()
  for (i, word) in kept.enumerated() {
    result = result.replacingOccurrences(of: String(UnicodeScalar(0xE000 + i)!), with: word)
  }
  return result
}

/// A half-width mark beside a Chinese character becomes a full-width one, and
/// loses the spaces around it. The model writes them half-width; between two
/// words that are not Chinese, as in `a, b` and `3:15`, they stay.
func punctuated(_ text: String) -> String {
  let full: [Character: Character] = [",": "，", "?": "？", "!": "！", ":": "：", ";": "；"]
  let characters = Array(text)
  func chinese(from start: Int, by step: Int) -> Bool {
    var i = start + step
    while characters.indices.contains(i) && (characters[i] == " " || full[characters[i]] != nil) {
      i += step
    }
    return characters.indices.contains(i)
      && characters[i].unicodeScalars.first!.properties.isIdeographic
  }
  var result = ""
  var changed = false
  for (i, character) in characters.enumerated() {
    if let wide = full[character], chinese(from: i, by: -1) || chinese(from: i, by: 1) {
      while result.hasSuffix(" ") { result.removeLast() }
      result.append(wide)
      changed = true
    } else if !(changed && character == " ") {
      result.append(character)
      changed = false
    }
  }
  return result
}

/// The text without punctuation and case: each Chinese character is a word.
func bare(_ text: String) -> [String] {
  var found: [String] = []
  var word = ""
  for character in text.lowercased().replacingOccurrences(of: "’", with: "'") {
    let chinese = character.unicodeScalars.first!.properties.isIdeographic
    if !chinese && (character.isLetter || character.isNumber || character == "'") {
      word.append(character)
      continue
    }
    if !word.isEmpty { found.append(word) }
    word = ""
    if chinese { found.append(String(character)) }
  }
  if !word.isEmpty { found.append(word) }
  return found
}

/// Whether the model may have made the text up itself (D8).
func couldBeItsOwn(_ text: [String]) -> Bool {
  if text == ["you"] || text == ["thank", "you"] { return true }
  let line = bare(fixedLine)
  if text.count > line.count { return false }
  return (0...(line.count - text.count)).contains { Array(line[$0..<($0 + text.count)]) == text }
}

// End of the text part.

// The prompt, and the model.

func listed(_ words: [String], line: Bool) -> String {
  let list = words.joined(separator: ", ")
  if !line { return list }
  return list.isEmpty ? fixedLine : list + "。" + fixedLine
}

// Words that do not fit are left out from the end of the list (D6).
while !words.isEmpty && whisper_token_count(context, listed(words, line: true)) > promptTokens {
  words.removeLast()
}

func heard(prompt: String) -> String {
  var params = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH)
  params.print_realtime = false
  params.print_progress = false
  params.print_timestamps = false
  params.no_timestamps = true
  params.n_threads = 4
  params.temperature_inc = 0.2
  params.carry_initial_prompt = !prompt.isEmpty
  // Of the two languages Plato hears, the likelier one: left to guess among
  // all of them, a lone `对` came out as Dutch (D10).
  var chances = [Float](repeating: 0, count: Int(whisper_lang_max_id()) + 1)
  guard whisper_pcm_to_mel(context, sound, Int32(sound.count), 4) == 0,
    whisper_lang_auto_detect(context, 0, 4, &chances) >= 0
  else { fail(3) }
  let spokenIn =
    chances[Int(whisper_lang_id("zh"))] >= chances[Int(whisper_lang_id("en"))] ? "zh" : "en"
  let status = spokenIn.withCString { language in
    prompt.withCString { text in
      params.language = language
      params.initial_prompt = prompt.isEmpty ? nil : text
      return whisper_full(context, params, sound, Int32(sound.count))
    }
  }
  if status != 0 { fail(3) }
  var text = ""
  for i in 0..<whisper_full_n_segments(context) {
    text += String(cString: whisper_full_get_segment_text(context, i))
  }
  return punctuated(simplified(text.split(whereSeparator: \.isWhitespace).joined(separator: " ")))
}

var text = ""
do {
  if try warm || spoken(sound) { text = heard(prompt: listed(words, line: true)) }
} catch { fail(4) }
let said = bare(text)
if said.isEmpty {
  text = ""
} else if couldBeItsOwn(said) && bare(heard(prompt: listed(words, line: false))) != said {
  text = ""
}

FileHandle.standardOutput.write(
  try! JSONSerialization.data(withJSONObject: ["text": text]) + Data([10]))
// Without this the process aborts as it exits.
whisper_free(context)
exit(0)
