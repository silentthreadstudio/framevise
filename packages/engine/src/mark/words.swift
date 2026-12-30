// Where words and faces are in the pictures of a folder, one line of JSON for each picture, in the
// order of their names: [[left, top, right, bottom], ...] as shares of the picture. The system of
// this Mac reads them; nothing leaves it.
import AppKit
import Vision

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let names = try FileManager.default.contentsOfDirectory(atPath: folder.path)

for name in names.filter({ $0.hasSuffix(".jpg") }).sorted() {
  try autoreleasepool {
    let words = VNRecognizeTextRequest()
    words.recognitionLevel = .accurate
    words.usesLanguageCorrection = false
    words.minimumTextHeight = 0.012
    let faces = VNDetectFaceRectanglesRequest()
    try VNImageRequestHandler(url: folder.appendingPathComponent(name)).perform([words, faces])
    let seen: [VNDetectedObjectObservation] =
      (words.results ?? []).filter { $0.confidence > 0.25 } + (faces.results ?? [])
    let boxes = seen.map { one -> [Double] in
      let box = one.boundingBox
      let edges: [CGFloat] = [box.minX, 1 - box.maxY, box.maxX, 1 - box.minY]
      return edges.map { Double($0) }
    }
    let line = try JSONSerialization.data(withJSONObject: boxes)
    print(String(decoding: line, as: UTF8.self))
    fflush(stdout)
  }
}
