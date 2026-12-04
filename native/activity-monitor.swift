import Cocoa
import ApplicationServices
import Foundation

struct Snapshot: Codable {
    let activeSeconds: Int
    let keyCount: Int
    let apps: [String: Int]
    let accessibilityGranted: Bool
}

var intervalActiveSeconds = 0
var intervalKeyCount = 0
var intervalApps: [String: Int] = [:]

let promptOptions = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
let accessibilityGranted = AXIsProcessTrustedWithOptions(promptOptions)

let keyMask = CGEventMask(1 << CGEventType.keyDown.rawValue)
let eventTap = CGEvent.tapCreate(
    tap: .cgSessionEventTap,
    place: .headInsertEventTap,
    options: .listenOnly,
    eventsOfInterest: keyMask,
    callback: { _, type, event, _ in
        if type == .keyDown { intervalKeyCount += 1 }
        return Unmanaged.passUnretained(event)
    },
    userInfo: nil
)

if let eventTap {
    let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, eventTap, 0)
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
    CGEvent.tapEnable(tap: eventTap, enable: true)
}

Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
    let anyInput = CGEventType(rawValue: UInt32.max)!
    let idleSeconds = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput)
    guard idleSeconds < 300 else { return }
    intervalActiveSeconds += 1
    let appName = NSWorkspace.shared.frontmostApplication?.localizedName ?? "未知应用"
    intervalApps[appName, default: 0] += 1
}

Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { _ in
    let snapshot = Snapshot(
        activeSeconds: intervalActiveSeconds,
        keyCount: intervalKeyCount,
        apps: intervalApps,
        accessibilityGranted: accessibilityGranted
    )
    if let data = try? JSONEncoder().encode(snapshot), let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
    }
    intervalActiveSeconds = 0
    intervalKeyCount = 0
    intervalApps = [:]
}

RunLoop.current.run()
