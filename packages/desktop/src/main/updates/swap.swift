// Puts the new app in the place of the old one while neither runs, and opens it. It runs from its own
// copy beside the two, so that it goes on when they change places:
//
//   framevise-swap <app> <stage> [what the app is opened with]
//
// `stage` holds the new app under the app's own name. The order of its steps, and what a loss of power
// between any two of them leaves, stands in place.ts. It writes `failed` into the stage when the old
// app is there again, and takes the stage away when the new one has written `opened`.
import AppKit

let words = CommandLine.arguments
guard words.count >= 3 else { exit(2) }
let (app, stage) = (words[1], words[2])
let passed = Array(words.dropFirst(3))
let other = stage + "/" + (app as NSString).lastPathComponent
let opened = stage + "/opened"

/// How long the old app has to close, and the new one to open: one that runs, and one that is gone.
let closeLimit = 20.0
let openLimit = 60.0
let goneLimit = 5.0

func say(_ line: String) {
  FileHandle.standardError.write(Data("framevise update: \(line)\n".utf8))
}

/// Until `limit` seconds are over. The run loop is what tells of apps that open and close.
func waits(_ limit: Double, until done: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(limit)
  while !done() {
    if Date() > end { return false }
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
  }
  return true
}

/// Both apps change places in one step of the disk: at no moment is there none. What was written
/// before is on the disk first, and the change itself after.
func swap() -> Bool {
  let all = SYNC_VOLUME_FULLSYNC | SYNC_VOLUME_WAIT
  _ = sync_volume_np(app, all)
  guard renamex_np(app, other, UInt32(RENAME_SWAP)) == 0 else {
    say("the two apps could not change places: \(String(cString: strerror(errno)))")
    return false
  }
  _ = sync_volume_np(app, all)
  return true
}

func running() -> [NSRunningApplication] {
  let here = URL(fileURLWithPath: app).resolvingSymlinksInPath().path
  return NSWorkspace.shared.runningApplications.filter {
    !$0.isTerminated && $0.bundleURL?.resolvingSymlinksInPath().path == here
  }
}

func open() {
  let how = NSWorkspace.OpenConfiguration()
  how.createsNewApplicationInstance = true
  how.arguments = passed
  // An app opened by the Mac has none of the settings the one before was started with.
  how.environment = ProcessInfo.processInfo.environment.filter {
    $0.key == "HOME" || $0.key.hasPrefix("FRAMEVISE_")
  }
  var answered = false
  NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: app), configuration: how) { _, error in
    if let error { say("the app did not open: \(error.localizedDescription)") }
    DispatchQueue.main.async { answered = true }
  }
  _ = waits(10) { answered || FileManager.default.fileExists(atPath: opened) }
}

func give(up why: String) {
  say(why)
  try? why.write(toFile: stage + "/failed", atomically: true, encoding: .utf8)
}

signal(SIGHUP, SIG_IGN)

// 1. The old app closes. Its end is known by this process getting another parent.
let old = getppid()
if old > 1 && !waits(closeLimit, until: { getppid() != old }) {
  say("the app did not close in \(Int(closeLimit)) s, and is ended")
  kill(old, SIGKILL)
  if !waits(5, until: { getppid() != old }) {
    give(up: "open")
    exit(1)
  }
}

// 2. They change places.
guard swap() else {
  give(up: "place")
  open()
  exit(1)
}

// 3. The new one opens, and says so itself.
open()
var seen = Date()
let arrived = waits(openLimit) {
  if !running().isEmpty { seen = Date() }
  return FileManager.default.fileExists(atPath: opened) || Date().timeIntervalSince(seen) > goneLimit
}
_ = arrived
if !FileManager.default.fileExists(atPath: opened) {
  // 4. It does not: it is ended, and the old one is back in its place.
  for one in running() { one.forceTerminate() }
  _ = waits(5) { running().isEmpty }
  // It may have said so in this very moment, and its engine may have begun its work.
  if !FileManager.default.fileExists(atPath: opened) {
    if swap() { give(up: "opened") }
    open()
    exit(1)
  }
  open()
}
try? FileManager.default.removeItem(atPath: stage)
say("the new version is in its place")
