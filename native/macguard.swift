// Taskdesk Mac guard helper: asks the person at this Mac to approve a request of the Taskdesk server, with Touch ID
// (or the Mac's password). Started by the service (server/macguardmac.ts), one request at a time; SIGTERM closes it.
//
//   taskdesk-guard --title T --info I [--window M]     a Mac request: the dialog has "Approval lasts" (every time,
//                                                      15 min … 24 h), M (minutes) preselected
//   taskdesk-guard --title T --info I --confirm B      a step of the person here (the Mac guard on or off, forget
//                                                      the iPhone): button B, then Touch ID; no "Approval lasts"
//
// Prints one JSON line: {"ok":true,"minutes":M} or {"ok":false}. The decision happens here,
// on this Mac: the server only learns the answer, it cannot make one.
import AppKit
import Foundation
import LocalAuthentication

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGTERM) { _ in
  print("{\"ok\":false}")
  exit(0)
}

var title = "Taskdesk"
var info = ""
var window = 120
var confirm: String?
var args = CommandLine.arguments.dropFirst().makeIterator()
while let a = args.next() {
  switch a {
  case "--title": title = args.next() ?? title
  case "--info": info = args.next() ?? info
  case "--window": window = Int(args.next() ?? "") ?? window
  case "--confirm": confirm = args.next()
  default: break
  }
}

let windows: [(minutes: Int, label: String)] = [
  (0, "Only this step"), (15, "15 minutes"), (60, "1 hour"), (120, "2 hours"), (240, "4 hours"), (480, "8 hours"), (1440, "24 hours"),
]

func done(_ ok: Bool, _ minutes: Int? = nil) -> Never {
  if ok, let minutes { print("{\"ok\":true,\"minutes\":\(minutes)}") } else { print(ok ? "{\"ok\":true}" : "{\"ok\":false}") }
  exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate(ignoringOtherApps: true)

let alert = NSAlert()
alert.messageText = title
alert.informativeText = info.count > 900 ? String(info.prefix(900)) + "…" : info
alert.alertStyle = .warning
alert.addButton(withTitle: confirm ?? "Approve with Touch ID")
alert.addButton(withTitle: confirm == nil ? "Deny" : "Cancel")
var popup: NSPopUpButton?
if confirm == nil {
  let row = NSView(frame: NSRect(x: 0, y: 0, width: 300, height: 28))
  let label = NSTextField(labelWithString: "Approval lasts")
  label.frame = NSRect(x: 0, y: 4, width: 110, height: 20)
  let p = NSPopUpButton(frame: NSRect(x: 112, y: 0, width: 180, height: 28), pullsDown: false)
  for w in windows { p.addItem(withTitle: w.label) }
  p.selectItem(at: windows.firstIndex { $0.minutes == window } ?? 3)
  row.addSubview(label)
  row.addSubview(p)
  alert.accessoryView = row
  popup = p
}
alert.window.level = .floating

// Touch ID or the Mac's password. macOS's own sheet has no way back from "Use Password…" to Touch ID, so its Cancel
// brings this dialog back: "Approve with Touch ID" again asks for the finger; "Deny" really denies.
let step = title.replacingOccurrences(of: "Taskdesk: ", with: "").replacingOccurrences(of: "?", with: "")
while true {
  guard alert.runModal() == .alertFirstButtonReturn else { done(false) }
  let minutes = popup.map { windows[max(0, $0.indexOfSelectedItem)].minutes }
  let reason = confirm != nil ? step.prefix(1).lowercased() + String(step.dropFirst()) : minutes == 0 ? "let the Taskdesk server run this step on this Mac" : "open this Mac to the Taskdesk server for \(windows.first { $0.minutes == minutes }?.label ?? "a while")"
  let ctx = LAContext()
  var result: (ok: Bool, error: Error?)?
  ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
    DispatchQueue.main.async { result = (ok, error) }
  }
  while result == nil { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
  if result?.ok == true { done(true, confirm == nil ? minutes : nil) }
  guard (result?.error as? LAError)?.code == .userCancel else { done(false) }
}
