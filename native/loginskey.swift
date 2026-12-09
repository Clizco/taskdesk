// Taskdesk logins key: this Mac's key for website logins on request (docs/logins.md, "On the Mac"). A P-256 key made
// in the Secure Enclave with an access control that needs Touch ID (or the Mac's password) for every use; it cannot
// be exported. The key file holds only the Enclave's wrapped blob (useless on any other Mac) and the public key.
// Started by the service (server/loginsmac.ts), built by install.sh into ~/.taskdesk/bin/taskdesk-logins.
//
//   taskdesk-logins pubkey --file F    {"publicKey":"…"} or {"publicKey":null}
//   taskdesk-logins key --file F       makes the key if there is none, prints {"publicKey":"…"} (for the pairing
//                                      with the iPhone, whose one code covers this key: server/macguardsig.ts pairCode)
//   taskdesk-logins open --file F      stdin {title, info, person, sealed: {vault: {v, epk, box, kid}}}: shows the
//                                      request, asks for Touch ID, opens each sealed token (ECIES as server/sealed.ts:
//                                      ECDH, HKDF-SHA256 salt "taskdesk-logins/v1", AES-256-GCM, the AAD names the
//                                      purpose "release", person and vault: the Mac only ever opens on-request tokens
//                                      to hand them to Taskdesk) and prints {"ok":true,"tokens":{vault: token}}, else {"ok":false}
//   taskdesk-logins confirm --file F   stdin {title, info}: shows it, asks for Touch ID, prints {"ok":true|false}
//   taskdesk-logins token-put --file F stdin {name, token}: keeps an item vault's 1Password token in the login
//                                      Keychain (service dev.taskdesk.logins); only this helper reads it without a
//                                      prompt (the Keychain asks the person for any other program, e.g. `security`)
//   taskdesk-logins token-get --file F stdin {name}: prints {"ok":true,"token":"…"} (to the service only)
//   taskdesk-logins token-del --file F stdin {name}
//
// The decision happens here: without the person's finger (or password) the Secure Enclave opens nothing.
import AppKit
import CryptoKit
import Foundation
import LocalAuthentication
import Security

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGTERM) { _ in
  print("{\"ok\":false}")
  exit(0)
}

/// The AAD of an on-request token sealed to this Mac (server/sealed.ts aadFor('release', …)). The Mac holds no other
/// kind of box: a box sealed for another purpose (a phone's "keep" token) does not open here.
func releaseAAD(person: String, vault: String) -> Data {
  Data("taskdesk-seal/v2\nrelease\n\(person)\n\(vault)".utf8)
}

func emit(_ o: [String: Any]) {
  let d = (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data("{\"ok\":false}".utf8)
  print(String(data: d, encoding: .utf8) ?? "{\"ok\":false}")
}
func fail(_ why: String) -> Never {
  emit(["ok": false, "error": why])
  exit(0)
}

var cmd = ""
var file = NSString(string: "~/.taskdesk/logins-key.json").expandingTildeInPath
var args = CommandLine.arguments.dropFirst().makeIterator()
while let a = args.next() {
  switch a {
  case "--file": file = args.next() ?? file
  default: if cmd.isEmpty { cmd = a }
  }
}

struct KeyFile: Codable { var v: Int; var publicKey: String; var blob: String }

func readKey() -> KeyFile? {
  guard let d = FileManager.default.contents(atPath: file), let k = try? JSONDecoder().decode(KeyFile.self, from: d), k.v == 1 else { return nil }
  return k
}

func makeKey() -> KeyFile {
  guard SecureEnclave.isAvailable else { fail("This Mac has no Secure Enclave.") }
  var err: Unmanaged<CFError>?
  guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], &err) else { fail("No access control.") }
  guard let k = try? SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access) else { fail("The Secure Enclave did not make a key.") }
  let kf = KeyFile(v: 1, publicKey: k.publicKey.x963Representation.base64EncodedString(), blob: k.dataRepresentation.base64EncodedString())
  let dir = (file as NSString).deletingLastPathComponent
  try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
  let tmp = file + ".tmp"
  guard let data = try? JSONEncoder().encode(kf), FileManager.default.createFile(atPath: tmp, contents: data, attributes: [.posixPermissions: 0o600]) else { fail("The key file could not be written.") }
  guard rename(tmp, file) == 0 else { fail("The key file could not be written.") }
  return kf
}

func dialog(_ title: String, _ info: String, buttons: [String]) -> Int {
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  app.activate(ignoringOtherApps: true)
  let alert = NSAlert()
  alert.messageText = title
  alert.informativeText = info.count > 1500 ? String(info.prefix(1500)) + "…" : info
  alert.alertStyle = .warning
  for b in buttons { alert.addButton(withTitle: b) }
  alert.window.level = .floating
  return alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
}

/// The approve dialog, then Touch ID (or the Mac's password); the LAContext that passed, nil for a no.
/// macOS's own sheet has no way back from "Use Password…" to Touch ID, so its Cancel brings the dialog back:
/// "Approve with Touch ID" again asks for the finger, "Deny" really denies.
func approve(_ title: String, _ info: String, reason: String) -> LAContext? {
  while true {
    guard dialog(title, info, buttons: ["Approve with Touch ID", "Deny"]) == 0 else { return nil }
    let ctx = LAContext()
    ctx.localizedReason = reason
    var result: (ok: Bool, error: Error?)?
    ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
      DispatchQueue.main.async { result = (ok, error) }
    }
    while result == nil { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
    if result?.ok == true { return ctx }
    guard (result?.error as? LAError)?.code == .userCancel else { return nil }
  }
}

switch cmd {
case "pubkey":
  if let k = readKey() { emit(["publicKey": k.publicKey]) } else { emit(["publicKey": NSNull()]) }

case "key":
  let k = readKey() ?? makeKey()
  emit(["ok": true, "publicKey": k.publicKey])

case "open":
  struct Sealed: Decodable { var v: Int; var epk: String; var box: String; var kid: String }
  struct Req: Decodable { var title: String; var info: String; var person: String; var sealed: [String: Sealed] }
  let input = FileHandle.standardInput.readDataToEndOfFile()
  guard input.count < 200_000, let req = try? JSONDecoder().decode(Req.self, from: input), !req.sealed.isEmpty else { fail("Bad request.") }
  guard let k = readKey(), let blob = Data(base64Encoded: k.blob) else { fail("This Mac has no logins key: pair your iPhone with this Mac (iPhone → Settings → Your Mac).") }
  guard let ctx = approve(req.title, req.info, reason: "approve this website login for a Taskdesk agent") else { emit(["ok": false]); exit(0) }
  guard let priv = try? SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob, authenticationContext: ctx) else { fail("The Secure Enclave key did not open.") }
  var tokens: [String: String] = [:]
  for (vault, s) in req.sealed {
    guard s.v == 2, !(req.person + vault).contains(where: \.isNewline), let epkData = Data(base64Encoded: s.epk), let boxData = Data(base64Encoded: s.box),
      let epk = try? P256.KeyAgreement.PublicKey(x963Representation: epkData),
      let shared = try? priv.sharedSecretFromKeyAgreement(with: epk)
    else { continue }
    let key = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: Data("taskdesk-logins/v1".utf8), sharedInfo: epkData + priv.publicKey.x963Representation, outputByteCount: 32)
    guard let box = try? AES.GCM.SealedBox(combined: boxData),
      let plain = try? AES.GCM.open(box, using: key, authenticating: releaseAAD(person: req.person, vault: vault)),
      let token = String(data: plain, encoding: .utf8)
    else { continue }
    tokens[vault] = token
  }
  emit(["ok": true, "tokens": tokens])

case "confirm":
  // One item per approval (server/macitemlogins.ts): only the person's yes with Touch ID; the Mac reads or changes
  // the item itself afterwards with its own token. No key is opened here.
  struct Ask: Decodable { var title: String; var info: String }
  let input = FileHandle.standardInput.readDataToEndOfFile()
  guard input.count < 200_000, let ask = try? JSONDecoder().decode(Ask.self, from: input) else { fail("Bad request.") }
  emit(["ok": approve(ask.title, ask.info, reason: "approve this for a Taskdesk agent") != nil])

case "token-put", "token-get", "token-del":
  struct T: Decodable { var name: String; var token: String? }
  let input = FileHandle.standardInput.readDataToEndOfFile()
  guard input.count < 20_000, let t = try? JSONDecoder().decode(T.self, from: input), !t.name.isEmpty, t.name.count < 200 else { fail("Bad request.") }
  let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "dev.taskdesk.logins", kSecAttrAccount as String: t.name]
  if cmd == "token-get" {
    var q = base
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data, let token = String(data: d, encoding: .utf8) else { fail("No token for \(t.name) in the Keychain.") }
    emit(["ok": true, "token": token])
  } else {
    SecItemDelete(base as CFDictionary)
    if cmd == "token-put" {
      guard let token = t.token, !token.isEmpty, token.count < 10_000 else { fail("No token.") }
      var add = base
      add[kSecValueData as String] = Data(token.utf8)
      add[kSecAttrLabel as String] = "Taskdesk: 1Password token for \(t.name)"
      let st = SecItemAdd(add as CFDictionary, nil)
      guard st == errSecSuccess else { fail("The Keychain refused the token (\(st)).") }
    }
    emit(["ok": true])
  }

default:
  fail("Usage: taskdesk-logins pubkey|key|open|confirm|token-put|token-get|token-del --file F")
}
