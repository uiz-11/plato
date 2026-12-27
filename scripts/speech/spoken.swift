// Whether anybody speaks, while a recording comes in (v3.1 D100 to D102): the
// system's sound classifier with the limit that `hear` has. No model is loaded.
//
//   spoken
//
// Input: 16 kHz mono s16le sound until the input closes. Output, a line each:
// `no <seconds>` for every window in which nobody is heard, with where it ends,
// and `yes` the first time somebody is, after which the program ends.
import AVFoundation
import SoundAnalysis

func say(_ line: String) {
  FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

final class Ears: NSObject, SNResultsObserving {
  func request(_ request: SNRequest, didProduce result: SNResult) {
    guard let result = result as? SNClassificationResult,
      let speech = result.classification(forIdentifier: "speech")
    else { return }
    if speech.confidence >= 0.3 {
      say("yes")
      exit(0)
    }
    say(String(format: "no %.2f", result.timeRange.end.seconds))
  }
  func request(_ request: SNRequest, didFailWithError error: Error) { exit(1) }
}

let ears = Ears()
let format = AVAudioFormat(
  commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
let analyzer = SNAudioStreamAnalyzer(format: format)
do {
  let request = try SNClassifySoundRequest(classifierIdentifier: .version1)
  request.windowDuration = CMTime(seconds: 1.5, preferredTimescale: 16000)
  request.overlapFactor = 0.75
  try analyzer.add(request, withObserver: ears)
} catch { exit(1) }

var position: AVAudioFramePosition = 0
var bytes = [UInt8](repeating: 0, count: 32000)
/// A byte whose sample is not whole yet.
var rest = 0
while true {
  // `read` gives what has arrived; it does not wait for the room to be full.
  let got = bytes.withUnsafeMutableBytes { read(0, $0.baseAddress! + rest, $0.count - rest) }
  if got <= 0 { break }
  let count = (rest + got) / 2
  rest = (rest + got) % 2
  if count > 0 {
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count))!
    buffer.frameLength = buffer.frameCapacity
    for i in 0..<count {
      let sample = Int16(bitPattern: UInt16(bytes[2 * i]) | UInt16(bytes[2 * i + 1]) << 8)
      buffer.floatChannelData![0][i] = Float(sample) / 32768
    }
    analyzer.analyze(buffer, atAudioFramePosition: position)
    position += AVAudioFramePosition(count)
    if rest == 1 { bytes[0] = bytes[2 * count] }
  }
}
