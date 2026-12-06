import Foundation
import Security
import UIKit

// MARK: - Models (the parts of server/store.ts the phone needs)

struct TaskItem: Codable, Identifiable, Equatable {
    let id: String
    var title: String
    var prompt: String?
    var brief: String?
    var cwd: String
    var model: String?
    var provider: String? // nil: Claude
    var route: Route? // Automatic model routing (server modelroute.ts): on while set
    struct Route: Codable, Equatable { var pick: String }
    /// What the session runs on now, always: "Sonnet 5.5 · Auto", "Opus 5.5", "glm-5.4 · OpenRouter".
    var modelText: String? {
        guard let m = model, !m.isEmpty else { return nil }
        let names = ["opus": "Opus 5.5", "sonnet": "Sonnet 5.5", "haiku": "Haiku 5.5", "claude-fable-5-2": "Fable 5.2", "auto": "Automatic"]
        let name = names[m] ?? String(m.split(separator: "/").last ?? Substring(m))
        if let p = provider, p != "claude" { return "\(name) · \(p == "openrouter" ? "OpenRouter" : p)" }
        if let r = route { return r.pick == "pending" ? "Automatic · picking…" : "\(name) · Auto" }
        return name
    }
    var status: String // working | input | archived
    var busy: Bool
    var pending: String? // ask | done | reply | stopped | error | limit
    var updatedAt: Double
    var viewAt: Double? // when it came into its current list (server store.ts); nil on old servers, then updatedAt
    var archivedAt: Double? // when it was archived (old archived tasks: nil, then updatedAt)
    var createdAt: Double?
    var remindAt: Double?
    /// When the reminder is due the agent goes on with this reply (a "remind" step or option of a card).
    var remindThen: RemindThen?
    var limitResetsAt: Double?
    /// The limit wait is for a Claude login that expired (sign in again), not a usage limit.
    var limitLogin: Bool?
    var workflow: Workflow?
    var place: String? // nil: the default place
    var owner: String? // multiplayer: the person the task belongs to (nil in single-user Taskdesk)
    var bot: BotRef? // a Bot task: its team and who it asks (web/view.ts PeopleTask)
    var followers: [String]? // a task a Bot started: the Bot's manager and team follow it (web/view.ts follows)
    var asking: Bool? // a card waits for the person, also while the agent still works
    var approval: String? // the label of the open approval card (a passkey OK): the list shows "Passkey"
    var preview: String? // Needs input: the open question or the done summary in one line (server push.ts previewOf)
    var incognito: Bool? // an incognito task: its agent runs in an empty box and knows nothing of the person (server incognito.ts)
    /// The open to-dos of the newest done card (`i`: its index on the card); they stay after Archive ("Your to-dos").
    var openTodos: [OpenTodo]?
    /// The ticked to-dos of that card (`at`: when, ms), for To-dos › Done: a misclick is undone there.
    var doneTodos: [DoneTodo]?
    /// While the agent works: what it does right now (server/now.ts), e.g. "Running the tests", step 4 of 6.
    var now: NowLine?

    struct OpenTodo: Codable, Equatable { var i: Int; var text: String; var due: String?; var remind: [Int]?; var group: String?; var agentTask: String? }
    struct DoneTodo: Codable, Equatable { var i: Int; var text: String; var at: Double }
    struct NowLine: Codable, Equatable {
        var text: String; var step: Int?; var of: Int?
        /// "step 4 of 6", nil without a plan.
        var stepText: String? { if let step, let of, of > 0 { return "step \(step) of \(of)" }; return nil }
    }

    struct RemindThen: Codable, Equatable { var reply: String; var askId: String? }
    struct Workflow: Codable, Equatable {
        var jobs: [Job]
        /// One scheduled run (a Bot's routine). `paused`: since when (by hand, or after failed runs); nil = it runs.
        struct Job: Codable, Equatable { var cron: String; var id: String?; var nextRunAt: Double?; var lastRunAt: Double?; var paused: Double?; var prompt: String?; var title: String? }
    }

    /// An incognito task has no folder: the list says so instead.
    var folderName: String { incognito == true ? "Incognito" : (cwd as NSString).lastPathComponent }
    var updated: Date { Date(timeIntervalSince1970: updatedAt / 1000) }
    /// The Archived list sorts and shows by when a task was archived, not by its last change.
    var archivedTime: Double { archivedAt ?? updatedAt }
    /// The lists sort by it, newest on top: a task keeps its place while it stays in a list.
    var listTime: Double { viewAt ?? updatedAt }
    var isReminded: Bool { (remindAt ?? 0) > Date().timeIntervalSince1970 * 1000 }
    var isWorkflow: Bool { !(workflow?.jobs.isEmpty ?? true) }
    /// Archive on a task with a schedule sends it back to Workflows (its runs go on): the buttons say so (web/view.ts archiveLabel).
    var archiveLabel: String { isWorkflow ? "Back to Workflows" : "Archive" }

    /// The list the task belongs in: the rule of web/view.ts (web, Mac app and the server's push), written again here.
    /// The cases both must pass: web/view.cases.json (web/view.test.ts, ios/TaskdeskTests/ViewTests.swift).
    /// A schedule never hides an agent that works: a task with a schedule shows in Workflows only while it is idle
    /// between its runs (also archived: Archive does not stop a workflow).
    var view: Section4 { view(now: Date().timeIntervalSince1970 * 1000) }

    func view(now: Double) -> Section4 {
        if status == "archived" && !isWorkflow { return .archived }
        if let remindAt, remindAt > now { return .reminders }
        if needsYou { return .input }
        if busy || status == "working" { return .working }
        // A reply to read (a run or an answer with something for the person) shows under Needs input until Archive.
        if isWorkflow && !(status == "input" && pending == "reply") { return .workflows }
        return .input
    }

    /// A Bot between its runs is in no list: it lives in the Bots section and leaves Workflows; when it works or needs the
    /// person it shows in Working or Needs you like every task (web/view.ts botAway). `botsOn`: Bots are on (`caps.bots`).
    func botAway(now: Double, botsOn: Bool) -> Bool {
        botsOn && bot != nil && view(now: now) == .workflows && !needsYou
    }

    /// The task waits for the person: an open card, or a stop not yet put away (also the badge in Workflows). Not while
    /// its agent is at work (busy, or status working: between its own turns) unless a card is open.
    var needsYou: Bool {
        asking == true || (!busy && status != "working" && pending != nil && pending != "reply")
    }

    var pendingLabel: String? {
        switch pending {
        case "ask": return "Question"
        case "done": return "Done"
        case "reply": return "Reply"
        case "stopped": return "Stopped"
        case "error": return "Error"
        case "limit": return "Usage limit"
        default: return nil
        }
    }
}

/// `kind == "remind"`: a reminder the agent suggests (`at`: when, see remindAtOf in web/when.ts), not an answer.
struct Option: Codable, Hashable {
    var label: String; var reply: String?; var description: String?; var kind: String? = nil; var at: String? = nil
    var isRemind: Bool { kind == "remind" }
}
/// A button on the done card: "here" goes on in this task, "new" archives it and starts a new task.
/// Something left that only the person can do. While any is open, the done card offers no Archive.
struct TodoItem: Codable, Hashable { var text: String; var done: Bool? }
/// The person's own to-dos and groups (server/todos.ts, docs/todos.md).
struct TodoGroup: Codable, Hashable, Identifiable { var id: String; var name: String; var color: String }
struct OwnTodo: Codable, Hashable, Identifiable {
    var id: String; var text: String; var notes: String?; var group: String?; var due: String?; var remind: [Int]?
    var done: Bool?; var doneAt: Double?; var taskId: String?; var agentTask: String?; var at: Double
}
struct TodosPage: Codable { var todos: [OwnTodo]; var groups: [TodoGroup] }
/// kind "remind": hides the task until `at`, then it comes back (or the agent goes on with `reply`).
struct NextStep: Codable, Hashable { var label: String; var description: String?; var kind: String; var reply: String?; var prompt: String?; var at: String? = nil }
struct LinkItem: Codable, Hashable { var label: String; var url: String }
/// "Run on my Mac without asking" (commands, shell syntax, file writes, moves to the Mac).
struct MacAuto: Codable, Equatable { var on: Bool }
/// The person's Mac as the server sees it (only what the app shows).
struct MacPage: Decodable {
    struct Node: Decodable { var name: String }
    var side: String
    var paired: Node?
    var online: Bool?
    var host: String?
    var auto: MacAuto?
}

/// `where == "mac"`: runs on the person's Mac over the server's Mac channel: a run_on_mac card's buttons, or a click in the web UI or the Mac app.
struct CommandItem: Codable, Hashable { var label: String; var command: String; var cwd: String?; var secret: Bool?; var `where`: String? }

/// An approval card's page: `done` is when Taskdesk saw its `check` answer OK (then the card closed by itself).
struct ApprovalInfo: Codable, Equatable, Hashable {
    var url: String
    var label: String?
    var check: String?
    var done: Double?
    var host: String { URL(string: url)?.host ?? url }
}

struct ChatEvent: Codable, Identifiable, Equatable {
    let id: String
    let at: Double
    let kind: String
    var text: String?
    var by: String?
    var mode: String?
    var name: String?
    var summary: String?
    var isError: Bool?
    var question: String?
    var context: String?
    var options: [Option]?
    var links: [LinkItem]?
    var commands: [CommandItem]?
    /// Server mode: the sign-in page the agent wants signed in to, in the server browser (ask_user `browser`).
    var browser: String?
    /// A passkey OK on a page of another site (ask_user `approval`, server/approval.ts): opens in a Safari sheet.
    var approval: ApprovalInfo?
    var media: [String]?
    var answered: Bool?
    /// The agent closed the question card because it no longer applies: why.
    var closed: String?
    var nextSteps: [NextStep]?
    var todos: [TodoItem]?
    var chosen: Int?
    /// Several next steps picked at once (`chosen` is the first of them).
    var chosenMany: [Int]?
    var action: String?
    var reason: String?
    var label: String?
    var command: String?
    var exitCode: Int?
    /// Multiplayer: who typed a message (a person id).
    var person: String?
    /// A reply sent while the agent works that it has not read yet ("Queued": Send now or Cancel).
    var queued: Bool?
    /// Send now was pressed: the agent's step is being stopped and it reads this at once ("Sending now…").
    var sendingNow: Bool?
    /// An "Explain" click (asks.ts explainText): answers no card, so the open done card stays at the bottom.
    var explain: Bool?
    /// A question the agent only answered (server runner.ts stamps it when the turn ends): like an Explain, the done
    /// card the task went back to stays open.
    var asks: Bool?
    /// A merge or split card ("merge" / "split"): only its buttons answer it.
    var proposal: Proposal?
    /// An activity row (kind "activity"): what happened (its icon), the other task it names, who did it.
    var act: String?
    var ref: TaskRef?
    var who: String?
    /// A compaction of the session (kind "compact", server/runner.ts): the summary the agent keeps from now on, the
    /// size before and after it, and whether the person asked for it ("manual") or Claude Code compacted by itself.
    var before: Int?
    var after: Int?
    var trigger: String?
    struct TaskRef: Codable, Equatable { var id: String; var title: String }
    /// `report`: a bug report offer's report id (kind "bug", server bugreport.ts offerReport).
    struct Proposal: Codable, Equatable { var kind: String; var report: String? }
    /// A voice message (server voice.ts): sent at once, Taskdesk transcribes it afterwards. While `state` is "pending"
    /// `text` is only the typed part; when "done" it is the typed part plus the transcript (`voice.text`).
    var voice: VoiceInfo?
    struct VoiceInfo: Codable, Equatable {
        var id: String
        var seconds: Double
        /// "pending", "done", "empty" (nothing was said) or "failed" (the agent got the audio file instead).
        var state: String
        var text: String?
        var error: String?
    }
    /// An open question: the agent wants a written answer (ask_user `input`), with an optional placeholder.
    var input: AskInputSpec?
    /// The person may tick several options and send them together (else one choice).
    var multi: Bool?
    /// ask_user: the orchestrator still decides whether it answers in the person's place; not shown as waiting yet.
    var deciding: Bool?
    /// Tool events use `input` for a string (the tool's input): that decodes as an empty spec instead of failing the whole chat.
    struct AskInputSpec: Codable, Equatable {
        var placeholder: String?
        private enum CodingKeys: String, CodingKey { case placeholder }
        init(from decoder: Decoder) throws {
            placeholder = try? decoder.container(keyedBy: CodingKeys.self).decodeIfPresent(String.self, forKey: .placeholder)
        }
    }

    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

struct Folder: Codable, Hashable { var path: String; var recent: Bool }

/// Where an agent runs: "mac", another machine, or "auto" (Taskdesk picks per new task).
struct PlaceItem: Codable, Hashable, Identifiable {
    let id: String
    var name: String
    var `default`: Bool
    var status: Status?
    struct Status: Codable, Hashable { var ok: Bool; var memAvailableMb: Double?; var memTotalMb: Double?; var error: String? }

    var isAuto: Bool { id == "auto" }
    var subtitle: String {
        if isAuto { return "Taskdesk picks per task" }
        guard let s = status else { return "" }
        if !s.ok { return s.error ?? "Not reachable" }
        if let a = s.memAvailableMb, let t = s.memTotalMb { return String(format: "%.1f of %.0f GB free", a / 1024, t / 1024) }
        return id == "mac" ? "Runs here" : "Same account and connectors"
    }
}

// MARK: - Who the app talks to

/// A saved attachment (POST /api/upload).
struct Upload: Codable { var path: String; var name: String; var size: Int }
/// A saved voice recording (POST /api/voice).
struct VoiceUpload: Codable { var id: String; var seconds: Double }

/// The person the phone acts as (GET /api/me). Single-user Taskdesk: person nil, multiplayer false.
/// Logins (multiplayer): my connector logins and stored keys on the server, names and states only.
struct LoginsPage: Codable, Equatable {
    var available: Bool
    var connectors: [LoginConnector]
    var secrets: [LoginSecret]
    var broken: [LoginBroken]
    var at: String?
}
struct LoginConnector: Codable, Equatable, Identifiable {
    var name: String
    var kind: String
    var state: String
    var error: String?
    var errorAt: String?
    var expiresAt: String?
    var refreshedAt: String?
    var canLogin: Bool
    /// How it signs in: login, key, account, protected, server (server/logins.ts `groupOf`).
    var group: String
    /// The stored keys it uses, as secret ids (`service/name`).
    var keys: [String]?
    var email: String?
    var id: String { name }
    var ok: Bool { state == "ok" }
    var how: String { group }
}
struct LoginSecret: Codable, Equatable, Identifiable {
    var service: String
    var name: String
    var updatedAt: String?
    var check: Check?
    struct Check: Codable, Equatable { var ok: Bool?; var at: String; var detail: String? }
    var id: String { "\(service)/\(name)" }
    var label: String { service == "taskdesk" ? name : "\(service) / \(name)" }
}
struct LoginBroken: Codable, Equatable { var kind: String; var id: String; var name: String; var reason: String }
struct LoginCheck: Codable, Equatable { var ok: Bool?; var error: String?; var detail: String? }
struct LoginStart: Codable { var url: String; var callbackScheme: String? }

struct Me: Codable, Equatable {
    var person: String?
    var name: String?
    var admin: Bool?
    var multiplayer: Bool
    var incognito: Bool? // this server can run incognito tasks: New task shows the switch
    var workingChip: Bool // the person's "Working as its own chip" in the task list
    var voice: Bool? // the person's voice input switch (the mic); nil from an older server: on
    var caps: MeCaps? // what the server has set up (server/caps.ts); nil from an older server
}

/// What the server has set up (server/caps.ts). A missing field means an older server: show as before.
struct MeCaps: Codable, Equatable {
    var vault: Bool? // protected connectors are configured (TASKDESK_VAULT_*_CLIENT_ID)
    var logins: Bool? // website logins from 1Password are set up for this person
    var bots: Bool? // Bots are on for this person (TASKDESK_BOTS)
}

/// One Bot with its stats (`GET /api/bots`, server bots.ts `BotStats`): a task with a job, a level and wake-ups.
/// What the list needs of a Bot task's `bot`: team, manager and who it asks (the rest is in BotStats).
struct BotRef: Codable, Equatable {
    var team: [String]?
    var manager: String?
    var notify: String?
}

struct BotStats: Codable, Identifiable, Equatable {
    struct Info: Codable, Equatable {
        var name: String
        var face: String
        var job: String
        var budget: Double
        var level: Int
        var metric: Metric?
        /// The company it works for (`bot.company`); the Bots list groups by it like the web.
        var company: String?
        struct Metric: Codable, Equatable { var text: String; var at: Double }
    }
    struct Stuck: Codable, Equatable { var why: String; var since: Double }
    let id: String
    var title: String
    var bot: Info
    /// Company spend this month (not Claude use) against the monthly budget.
    var spent: Double
    var budget: Double
    var budgetState: String // ok | near | over
    /// Claude use this week, information only.
    var aiCost: Double?
    var shipped: Int
    var lastWake: Double?
    var nextWake: Double?
    var needsYou: Bool
    var stuck: Stuck?
    var working: Bool
    /// "whatsapp": the Personal Assistant, the WhatsApp chat shown like a Bot (read only; it runs in WhatsApp).
    var channel: String?
    var isAssistant: Bool { channel == "whatsapp" }

    static let levels = ["Watch and tell", "Propose", "Merge on green", "Deploy"]
    var levelText: String { BotStats.levels.indices.contains(bot.level) ? BotStats.levels[bot.level] : "" }
    static func money(_ d: Double) -> String { d >= 100 || d == d.rounded() ? "$\(Int(d.rounded()))" : String(format: "$%.2f", d) }
    /// "$12 / $150 a month", "$12 this month", "no budget".
    var spendText: String {
        budget > 0 ? "\(BotStats.money(spent)) / \(BotStats.money(budget)) a month" : spent > 0 ? "\(BotStats.money(spent)) this month" : "no budget"
    }
    /// The state in a few words: what the dot means.
    var stateText: String {
        if let s = stuck { return "Stuck: \(s.why)" }
        if needsYou { return "Needs you" }
        if working { return "Working" }
        if let n = nextWake { return "Next wake-up \(BotStats.when(n))" }
        return "Idle"
    }
    static func when(_ ms: Double) -> String {
        let d = Date(timeIntervalSince1970: ms / 1000)
        let f = DateFormatter()
        f.dateFormat = Calendar.current.isDateInToday(d) ? "HH:mm" : "EEE HH:mm"
        return f.string(from: d)
    }
}

/// Someone on a shared server (GET /api/people).
struct PersonItem: Codable, Hashable, Identifiable {
    let id: String
    var name: String
    var color: String?
    var initial: String { String(name.prefix(1)).uppercased() }
}

/// What the paired Taskdesk is, for the texts: a shared server says "the server", else plain "Taskdesk".
/// Saved, so an error right after the app opens already uses the right words.
enum Host {
    private static let key = "hostIsServer"
    static var isServer: Bool {
        get { UserDefaults.standard.bool(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
    /// "the server" or "Taskdesk", inside a sentence.
    static var name: String { isServer ? "the server" : "Taskdesk" }
    /// "on the server" or "in Taskdesk".
    static var on: String { isServer ? "on the server" : "in Taskdesk" }
}

/// "iPhone" or "iPad", for texts about this device.
enum Device {
    @MainActor static var name: String { UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone" }
}

// MARK: - Pairing (host, port, token). The token lives in the Keychain.

struct Pairing: Equatable {
    var host: String
    var port: Int
    var token: String

    var baseURL: URL? { URL(string: "http://\(host):\(port)") }

    private static let service = "dev.taskdesk.mobile"

    static func load() -> Pairing? {
        let d = UserDefaults.standard
        guard let host = d.string(forKey: "host"), !host.isEmpty else { return nil }
        let port = d.integer(forKey: "port")
        guard let token = readToken() else { return nil }
        return Pairing(host: host, port: port == 0 ? 5272 : port, token: token)
    }

    func save() {
        UserDefaults.standard.set(host, forKey: "host")
        UserDefaults.standard.set(port, forKey: "port")
        Pairing.writeToken(token)
    }

    static func clear() {
        UserDefaults.standard.removeObject(forKey: "host")
        Host.isServer = false
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        SecItemDelete(q as CFDictionary)
    }

    /// taskdesk://pair?host=100.x.y.z&port=5272&token=…
    static func from(url: URL) -> Pairing? {
        guard url.scheme == "taskdesk", url.host == "pair",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        let get = { (k: String) in items.first { $0.name == k }?.value }
        guard let host = get("host"), let token = get("token"), isTailnet(host), token.count >= 32 else { return nil }
        return Pairing(host: host, port: Int(get("port") ?? "") ?? 5272, token: token)
    }

    /// Only Tailscale addresses (100.64.0.0/10) or MagicDNS names: a pairing link cannot point the app at another server.
    static func isTailnet(_ host: String) -> Bool {
        if host.hasSuffix(".ts.net") { return true }
        let p = host.split(separator: ".").compactMap { Int($0) }
        return p.count == 4 && p[0] == 100 && (64 ... 127).contains(p[1]) && p.allSatisfy { (0 ... 255).contains($0) }
    }

    private static func readToken() -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func writeToken(_ token: String) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        SecItemDelete(q as CFDictionary)
        var add = q
        add[kSecValueData as String] = Data(token.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }
}

// MARK: - Client

enum APIError: LocalizedError {
    case notPaired, http(Int, String), offline(String), viewOnly
    var errorDescription: String? {
        switch self {
        case .notPaired: return "Not paired yet."
        case let .http(code, msg): return code == 401 ? "The pairing token is wrong. Pair again." : msg.isEmpty ? "Error \(code)" : msg
        case let .offline(msg): return "Cannot reach \(Host.name). Is Tailscale on? (\(msg))"
        case .viewOnly: return "Offline: view only. Nothing is sent until \(Host.name) is reachable again."
        }
    }
}

struct API {
    let pairing: Pairing

    /// No connection to the server (Store.offline): every call that changes something is refused here, before it
    /// leaves the phone, so nothing waits locally and nothing has to be synced later. Reads still go out (they bring
    /// the connection back). Set by the Store on the main actor, read before each request.
    nonisolated(unsafe) static var viewOnly = false
    /// A notification button: it runs straight against the server and fails there when it is down (nothing waits on
    /// the phone), so the app's view-only state does not hold it back.
    var direct = false
    /// The phone's own decisions and sign-ins (`/api/vault/…`: approvals, denials, pairing): they never wait on the
    /// phone, they only work against the live server and show its error when it is down. The approval popup opens
    /// from a push before the app's list has loaded again, while `viewOnly` still holds the state from the background,
    /// so blocking them here made the first Approve fail with "Offline: view only" and only the second one work.
    static func decidesHere(_ path: String) -> Bool { path.hasPrefix("/api/vault/") }

    private static var session = makeSession()

    private static func makeSession() -> URLSession {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 12
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }

    /// Drops the open connections. Call it each time the app opens: after the background, or after Tailscale
    /// reconnected, a kept-alive connection can be dead, and requests on it hang until the timeout.
    @MainActor static func resetConnections() {
        session.invalidateAndCancel()
        session = makeSession()
    }

    func request(_ path: String, method: String = "GET", body: [String: Any]? = nil) -> URLRequest? {
        guard let base = pairing.baseURL, let url = URL(string: path, relativeTo: base) else { return nil }
        var r = URLRequest(url: url)
        r.httpMethod = method
        r.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        if let body {
            r.setValue("application/json", forHTTPHeaderField: "content-type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return r
    }

    func send(_ path: String, method: String = "GET", body: [String: Any]? = nil, timeout: TimeInterval? = nil) async throws -> Data {
        guard var r = request(path, method: method, body: body) else { throw APIError.notPaired }
        if method != "GET", API.viewOnly, !direct, !API.decidesHere(path) { throw APIError.viewOnly }
        if let timeout { r.timeoutInterval = timeout }
        let data: Data, resp: URLResponse
        do {
            (data, resp) = try await API.session.data(for: r)
        } catch let e as URLError where e.code == .cancelled && method == "GET" {
            // The app opened again and `resetConnections()` cancelled this read: run it once on the new connections.
            do { (data, resp) = try await API.session.data(for: r) } catch {
                ErrorLog.add("\(method) \(API.logPath(path)): \(error.localizedDescription)")
                throw APIError.offline(error.localizedDescription)
            }
        } catch {
            ErrorLog.add("\(method) \(API.logPath(path)): \(error.localizedDescription)")
            throw APIError.offline(error.localizedDescription)
        }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(code) else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
            ErrorLog.add("\(method) \(API.logPath(path)): \(code) \(msg)")
            throw APIError.http(code, msg)
        }
        return data
    }

    /// A request's path for the error log (ErrorLog, bug reports): without its query.
    static func logPath(_ path: String) -> String { String(path.split(separator: "?", maxSplits: 1).first ?? Substring(path)) }

    // The to-do list (server/todos.ts): own to-dos and groups; a done card's to-do changes through the `todo` action.
    func todos() async throws -> TodosPage { try JSONDecoder().decode(TodosPage.self, from: await send("/api/todos", timeout: 6)) }
    func addTodo(_ body: [String: Any]) async throws { _ = try await send("/api/todos", method: "POST", body: body) }
    func editTodo(_ id: String, _ body: [String: Any]) async throws { _ = try await send("/api/todos/\(id)", method: "POST", body: body) }
    func deleteTodo(_ id: String) async throws { _ = try await send("/api/todos/\(id)", method: "DELETE") }
    /// "Let an agent do it": a new task does the to-do and ticks it (`todo`: `["id": …]` for an own to-do,
    /// `["task": …, "index": …]` for one of a done card). `note`: the person's own text along with it.
    func todoTask(_ todo: [String: Any], note: String? = nil) async throws -> TaskItem {
        var body: [String: Any] = ["todo": todo]
        if let note, !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["prompt"] = note.trimmingCharacters(in: .whitespacesAndNewlines) }
        return try JSONDecoder().decode(TaskItem.self, from: await send("/api/tasks", method: "POST", body: body))
    }
    func addTodoGroup(_ name: String) async throws -> TodoGroup { try JSONDecoder().decode(TodoGroup.self, from: await send("/api/todos/groups", method: "POST", body: ["name": name])) }
    func deleteTodoGroup(_ id: String) async throws { _ = try await send("/api/todos/groups/\(id)", method: "DELETE") }

    func tasks() async throws -> [TaskItem] { try JSONDecoder().decode([TaskItem].self, from: await send("/api/tasks", timeout: 6)) }
    func events(_ id: String) async throws -> [ChatEvent] { try JSONDecoder().decode([ChatEvent].self, from: await send("/api/tasks/\(id)/events")) }
    func folders() async throws -> [Folder] { try JSONDecoder().decode([Folder].self, from: await send("/api/folders")) }
    func me() async throws -> Me { try JSONDecoder().decode(Me.self, from: await send("/api/me", timeout: 6)) }
    func bots() async throws -> [BotStats] { try JSONDecoder().decode([BotStats].self, from: await send("/api/bots", timeout: 6)) }
    func people() async throws -> [PersonItem] { try JSONDecoder().decode([PersonItem].self, from: await send("/api/people", timeout: 6)) }
    /// The Claude accounts and their usage; `refresh` checks every account now (slower).
    func accounts(refresh: Bool = false) async throws -> [AccountUsage] {
        try JSONDecoder().decode([AccountUsage].self, from: await send(refresh ? "/api/accounts?refresh=1" : "/api/accounts", timeout: refresh ? 30 : 20))
    }
    /// Other providers (Google Antigravity, OpenAI Codex, OpenRouter, …) and their usage limits (read only).
    func providers() async throws -> [ProviderUsage] {
        struct Resp: Codable { var providers: [ProviderUsage] }
        return try JSONDecoder().decode(Resp.self, from: await send("/api/providers", timeout: 35)).providers
    }
    /// Settings › Usage › Cost (GET /api/usage): where the Claude capacity went in the last `days` days, read only.
    func usage(days: Int) async throws -> UsageSummary {
        try JSONDecoder().decode(UsageSummary.self, from: await send("/api/usage?days=\(days)", timeout: 30))
    }
    /// The limit row: put this account first for new tasks (tasks that wait on a limit go on), or let Taskdesk sign a
    /// rejected login in again by itself (a "Claude account re-login" task; shared server only).
    func switchAccount(_ a: AccountUsage) async throws {
        var body: [String: Any] = ["email": a.email, "chrome": false]
        if let id = a.accountId { body["account"] = id }
        _ = try await send("/api/accounts/switch", method: "POST", body: body, timeout: 30)
    }
    func reloginAccount(_ id: String) async throws {
        let q = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? id
        _ = try await send("/api/accounts/\(q)/relogin", method: "POST", body: [:], timeout: 30)
    }
    /// One attachment, saved where the agent can read it; the message then names `path`.
    // Logins: read, log in again (the provider's page; it ends on taskdesk://logins), check, replace a key.
    func logins() async throws -> LoginsPage { try JSONDecoder().decode(LoginsPage.self, from: await send("/api/logins", timeout: 60)) }
    func loginsBroken() async throws -> Int {
        struct S: Codable { var broken: Int }
        return try JSONDecoder().decode(S.self, from: await send("/api/logins/summary", timeout: 30)).broken
    }
    func loginAgain(_ name: String) async throws -> LoginStart { try JSONDecoder().decode(LoginStart.self, from: await send("/api/logins/login", method: "POST", body: ["name": name, "app": true], timeout: 60)) }
    func replaceSecret(service: String, name: String, value: String) async throws -> (LoginCheck?, LoginsPage) {
        struct R: Codable { var result: LoginCheck? }
        let data = try await send("/api/logins/secret", method: "POST", body: ["service": service, "name": name, "value": value], timeout: 130)
        return (try JSONDecoder().decode(R.self, from: data).result, try JSONDecoder().decode(LoginsPage.self, from: data))
    }

    func upload(_ data: Data, name: String) async throws -> Upload {
        let q = name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+?#"))) ?? "file"
        guard var r = request("/api/upload?name=\(q)", method: "POST") else { throw APIError.notPaired }
        if API.viewOnly { throw APIError.viewOnly }
        r.timeoutInterval = 300
        r.setValue("application/octet-stream", forHTTPHeaderField: "content-type")
        let data2: Data, resp: URLResponse
        do { (data2, resp) = try await API.session.upload(for: r, from: data) } catch {
            ErrorLog.add("POST /api/upload: \(error.localizedDescription)")
            throw APIError.offline(error.localizedDescription)
        }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(code) else {
            let msg = (try? JSONSerialization.jsonObject(with: data2) as? [String: Any])?["error"] as? String ?? ""
            ErrorLog.add("POST /api/upload: \(code) \(msg)")
            throw APIError.http(code, msg)
        }
        return try JSONDecoder().decode(Upload.self, from: data2)
    }
    // The Mac channel (server mode): the paired Mac and "Run on my Mac without asking".
    func mac() async throws -> MacPage { try JSONDecoder().decode(MacPage.self, from: await send("/api/mac", timeout: 15)) }
    func setMacAuto(on: Bool) async throws -> MacAuto {
        try JSONDecoder().decode(MacAuto.self, from: await send("/api/mac/auto", method: "POST", body: ["on": on], timeout: 15))
    }
    /// "Working as its own chip", the person's own setting on the server (settings.ts).
    func setWorkingChip(on: Bool) async throws -> Bool {
        let r = try JSONDecoder().decode(MacAuto.self, from: await send("/api/settings/working-chip", method: "POST", body: ["on": on], timeout: 15))
        return r.on
    }
    /// Voice input (the mic here, ⌃⌥R and hold fn on the Mac), the person's own setting on the server (settings.ts).
    func setVoice(on: Bool) async throws -> Bool {
        let r = try JSONDecoder().decode(MacAuto.self, from: await send("/api/settings/voice", method: "POST", body: ["on": on], timeout: 15))
        return r.on
    }
    func places() async throws -> [PlaceItem] { try JSONDecoder().decode([PlaceItem].self, from: await send("/api/places", timeout: 15)) }

    /// `note`: "option + note", the person's own text along with a picked option (server asks.ts withNote).
    /// `voice`: the id of a recording from `voice(wav:)`; `text` is then only the typed part (may be empty).
    func reply(_ id: String, text: String, mode: String = "continue", askId: String? = nil, note: String? = nil, voice: String? = nil) async throws {
        var body: [String: Any] = ["text": text, "mode": mode]
        if let askId { body["askId"] = askId }
        if let note, !note.isEmpty { body["note"] = note }
        if let voice { body["voice"] = voice }
        _ = try await send("/api/tasks/\(id)/reply", method: "POST", body: body)
    }

    func action(_ id: String, _ name: String, body: [String: Any] = [:]) async throws {
        _ = try await send("/api/tasks/\(id)/\(name)", method: "POST", body: body)
    }

    /// `voice`: a recording as the task (`prompt` may be empty then; the title says "Voice message" until the transcript is in).
    func newTask(prompt: String, cwd: String, place: String? = nil, id: String? = nil, incognito: Bool = false, voice: String? = nil) async throws -> TaskItem {
        var body: [String: Any] = ["prompt": prompt, "cwd": cwd]
        if let voice { body["voice"] = voice }
        if incognito { body["incognito"] = true }
        if let place, !incognito { body["place"] = place }
        if let id { body["id"] = id }
        return try JSONDecoder().decode(TaskItem.self, from: await send("/api/tasks", method: "POST", body: body))
    }

    /// Speech to text in Taskdesk (whisper.cpp). Empty when nothing was said.
    func dictate(wav: Data) async throws -> String {
        guard var r = request("/api/dictate?lang=auto", method: "POST") else { throw APIError.notPaired }
        r.setValue("audio/wav", forHTTPHeaderField: "content-type")
        r.timeoutInterval = 60
        let data: Data, resp: URLResponse
        do { (data, resp) = try await API.session.upload(for: r, from: wav) } catch { throw APIError.offline(error.localizedDescription) }
        let body = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(code) else {
            let msg = body["error"] as? String ?? ""
            throw APIError.http(code, msg == "dictation-not-installed" ? "Dictation is not set up \(Host.on) (SETUP.md §5)." : msg)
        }
        return (body["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// A voice message's recording (16 kHz mono WAV): saved in Taskdesk, which starts transcribing it at once. The id
    /// then goes with a reply or a new task; the phone never waits for the text.
    func voice(wav: Data) async throws -> VoiceUpload {
        guard var r = request("/api/voice?lang=auto", method: "POST") else { throw APIError.notPaired }
        if API.viewOnly { throw APIError.viewOnly }
        r.setValue("audio/wav", forHTTPHeaderField: "content-type")
        r.timeoutInterval = 120
        let data: Data, resp: URLResponse
        do { (data, resp) = try await API.session.upload(for: r, from: wav) } catch { throw APIError.offline(error.localizedDescription) }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(code) else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
            throw APIError.http(code, msg)
        }
        return try JSONDecoder().decode(VoiceUpload.self, from: data)
    }

    /// The AI clean-up in Taskdesk (filler words, self-corrections, punctuation).
    func cleanup(_ text: String) async throws -> String {
        guard var r = request("/api/dictate/cleanup", method: "POST", body: ["text": text]) else { throw APIError.notPaired }
        r.timeoutInterval = 10
        let data = try await API.session.data(for: r).0
        return ((try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["text"] as? String ?? text).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func mediaRequest(_ path: String) -> URLRequest? {
        var c = URLComponents()
        c.path = "/media"
        c.queryItems = [URLQueryItem(name: "path", value: path)]
        return c.string.flatMap { request($0) }
    }

    /// A voice message's recording, to play it in the chat (server voice.ts, `/media?voice=<id>`).
    func voiceAudio(_ id: String) async throws -> Data {
        var c = URLComponents()
        c.path = "/media"
        c.queryItems = [URLQueryItem(name: "voice", value: id)]
        guard let r = c.string.flatMap({ request($0) }) else { throw APIError.notPaired }
        let (data, res) = try await API.session.data(for: r)
        guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.fileDoesNotExist) }
        return data
    }

    func data(_ r: URLRequest) async throws -> Data { try await API.session.data(for: r).0 }
}
