// Stops an engine whose window gets in the way of the person at the Mac.
//
//   guard            says once what is on the screen
//   guard <words>    watches the process whose arguments hold these words, until it ends
//
// Once a second it looks at two things. Is the engine the app in front? Is its window on the screen
// while the space in front is that of a full screen app? If either is so it stops the engine and
// ends with 3. It ends with 0 when the engine ended by itself.
import AppKit
import CoreGraphics

setbuf(stdout, nil)

struct Window {
    let pid: pid_t
    let owner: String
    let layer: Int
    let bounds: CGRect
}

/// The windows of the spaces that are in front now, from front to back.
func onScreen() -> [Window] {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
    return (list as? [[String: Any]] ?? []).compactMap { info in
        guard let pid = info[kCGWindowOwnerPID as String] as? pid_t,
            let raw = info[kCGWindowBounds as String] as? NSDictionary,
            let bounds = CGRect(dictionaryRepresentation: raw)
        else { return nil }
        return Window(
            pid: pid, owner: info[kCGWindowOwnerName as String] as? String ?? "?",
            layer: info[kCGWindowLayer as String] as? Int ?? 0, bounds: bounds)
    }
}

/// Says whose full screen space is in front, or nil on a space with a desktop. A full screen space
/// has no menu bar, or has a window that fills the whole display.
func fullScreenApp(_ windows: [Window], but pid: pid_t) -> String? {
    var count: UInt32 = 0
    var displays = [CGDirectDisplayID](repeating: 0, count: 8)
    CGGetActiveDisplayList(8, &displays, &count)
    let screens = displays.prefix(Int(count)).map { CGDisplayBounds($0) }
    let menuBar = windows.contains { $0.owner == "Window Server" && $0.layer == 24 }
    let filling = windows.first { window in
        window.pid != pid && window.layer == 0 && screens.contains { $0 == window.bounds }
    }
    if menuBar && filling == nil { return nil }
    return filling?.owner ?? windows.first { $0.pid != pid && $0.layer == 0 }?.owner ?? "somebody"
}

func processes(with words: String) -> [pid_t] {
    let pgrep = Process()
    let pipe = Pipe()
    pgrep.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
    pgrep.arguments = ["-f", words]
    pgrep.standardOutput = pipe
    try? pgrep.run()
    let said = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
    pgrep.waitUntilExit()
    return said.split(separator: "\n").compactMap { pid_t($0) }.filter { $0 != getpid() }
}

func front() -> NSRunningApplication? {
    // Without a turn of the run loop the answer is that of the start.
    RunLoop.current.run(until: Date().addingTimeInterval(0.05))
    return NSWorkspace.shared.frontmostApplication
}

let words = CommandLine.arguments.dropFirst().first
if words == nil {
    let windows = onScreen()
    print("in front: \(front()?.localizedName ?? "nobody"), full screen: \(fullScreenApp(windows, but: 0) ?? "nobody")")
    for w in windows { print("  layer \(w.layer) \(w.owner) \(w.bounds)") }
    exit(0)
}

var seen = false
var said = ""
let started = Date()
while true {
    // The engine alone, and not the test that has the same words in its arguments.
    let engines = processes(with: words!).filter { pid in
        var path = [CChar](repeating: 0, count: 4096)
        proc_pidpath(pid, &path, 4096)
        return String(cString: path).hasSuffix("/spring")
    }
    if let pid = engines.first {
        seen = true
        let windows = onScreen()
        let shown = windows.contains { $0.pid == pid }
        let full = fullScreenApp(windows, but: pid)
        let inFront = front()?.processIdentifier == pid
        let policy = NSRunningApplication(processIdentifier: pid)?.activationPolicy.rawValue
        let now =
            "engine \(pid): window on the screen \(shown), in front \(inFront), full screen app \(full ?? "none"), policy \(policy.map(String.init) ?? "unknown")"
        if now != said {
            print("\(Int(Date().timeIntervalSince(started))) s: \(now)")
            said = now
        }
        // The probe ends a run after 540 seconds of its own. This is for an engine that hangs.
        if Date().timeIntervalSince(started) > 700 {
            print("STOPPED the engine, because it hangs")
            kill(pid, SIGKILL)
            exit(5)
        }
        if inFront || (shown && full != nil) {
            print("STOPPED the engine, because its window is in the way")
            kill(pid, SIGKILL)
            exit(3)
        }
    } else if seen {
        print("the engine ended")
        exit(0)
    } else if Date().timeIntervalSince(started) > 60 {
        print("no engine came")
        exit(4)
    }
    Thread.sleep(forTimeInterval: seen ? 1 : 0.2)
}
