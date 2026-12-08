import SwiftUI

/// The Issues tab (docs/todos.md, the web's Issues page in web/Issues.tsx): the issue tracker on the phone. Like the
/// web's board by default: one lane at a time, Backlog · You · Agents · Done (`lane`, web/issues.ts laneOf), the Agents
/// lane with each agent's task live (working, needs you); Done shows the last 14 days. The other view (⋯ menu) is the
/// list by status. Group chips, search, Only mine; a tap opens the issue, a swipe marks it done or starts an agent on
/// it. Same words and rules as web/issues.ts.
enum IssueRules {
    static let statuses = ["backlog", "todo", "progress", "review", "done", "canceled"]
    static let names = ["backlog": "Todo", "todo": "To do", "progress": "Doing", "review": "To check", "done": "Done", "canceled": "Won't do"]
    static let priorities = ["No priority", "Urgent", "High", "Medium", "Low"]
    /// The list's sections: active work first (web/issues.ts LIST_ORDER); Done and Canceled fold below.
    static let open = ["progress", "review", "todo", "backlog"]
    static func name(_ s: String) -> String { names[s] ?? s.capitalized }
    static func closed(_ i: Issue) -> Bool { i.status == "done" || i.status == "canceled" }

    /// Urgent first by priority (none last), then the manual order, newest first (web/issues.ts byPriority).
    static func byPriority(_ a: Issue, _ b: Issue) -> Bool {
        let p = { (x: Issue) in x.priority == 0 ? 5 : x.priority }
        if p(a) != p(b) { return p(a) < p(b) }
        if (a.order ?? 0) != (b.order ?? 0) { return (a.order ?? 0) < (b.order ?? 0) }
        return a.at > b.at
    }

    /// Search: every word in the key, the title, the notes or a label (web/issues.ts matches).
    static func matches(_ i: Issue, _ q: String) -> Bool {
        let words = q.lowercased().split(whereSeparator: \.isWhitespace)
        if words.isEmpty { return true }
        let hay = "\(i.key) \(i.text) \(i.notes ?? "") \(i.labels.joined(separator: " "))".lowercased()
        return words.allSatisfy { hay.contains($0) }
    }

    /// The board's lanes (web/issues.ts LANES): Todo, I do it, Agent does it, Done.
    enum Lane: String, CaseIterable, Identifiable {
        case backlog, people, agents, done
        var id: String { rawValue }
        var name: String { switch self { case .backlog: "Todo"; case .people: "I do it"; case .agents: "Agent does it"; case .done: "Done" } }
    }

    /// The board's lane of an issue (web/issues.ts laneOf): Done (also canceled), Agents (an agent does it), Backlog
    /// (nobody does it yet), else the people's lane (a person does it).
    static func lane(_ i: Issue) -> Lane {
        if closed(i) { return .done }
        if i.assignee == "agent" { return .agents }
        if i.assignee == nil || i.assignee == "" { return .backlog }
        return .people
    }

    /// The manual order (smaller first), then newest first (web/Issues.tsx `manual`).
    static func manual(_ a: Issue, _ b: Issue) -> Bool {
        if (a.order ?? 0) != (b.order ?? 0) { return (a.order ?? 0) < (b.order ?? 0) }
        return a.at > b.at
    }

    /// Last done first (web/issues.ts byDone).
    static func byDone(_ a: Issue, _ b: Issue) -> Bool { (a.doneAt ?? a.updatedAt) > (b.doneAt ?? b.updatedAt) }

    /// A lane's issues in the web board's order: the people's lane by due date (none last), Done last done first, the
    /// others in the manual order.
    static func inLane(_ lane: Lane, _ all: [Issue]) -> [Issue] {
        let items = all.filter { self.lane($0) == lane }
        switch lane {
        case .people:
            return items.sorted { a, b in
                switch (a.due, b.due) {
                case let (x?, y?) where x != y: return x < y
                case (.some, nil): return true
                case (nil, .some): return false
                default: return manual(a, b)
                }
            }
        case .done: return items.sorted(by: byDone)
        default: return items.sorted(by: manual)
        }
    }

    /// Done shows the last 14 days unless "Show older" (web/Issues.tsx recentDone).
    static func recentDone(_ i: Issue, now: Double = Date().timeIntervalSince1970 * 1000) -> Bool { now - (i.doneAt ?? i.updatedAt) < 14 * 86_400_000 }

    /// What a move into a lane changes (web/issues.ts dropInto); the agents' lane is "Start with an agent" instead.
    static func moveInto(_ lane: Lane, _ i: Issue, me: String) -> [String: Any] {
        switch lane {
        case .done: return ["status": "done"]
        case .backlog: return ["status": "backlog", "assignee": NSNull()]
        case .people:
            let keep = ["backlog", "done", "canceled"].contains(i.status) ? "todo" : i.status
            let who = i.assignee.flatMap { $0 == "agent" || $0.isEmpty ? nil : $0 } ?? me
            return ["status": keep, "assignee": who]
        case .agents: return ["assignee": "agent", "status": "progress"]
        }
    }

    /// Only mine (the web's Mine): I do it or I made it.
    static func mine(_ i: Issue, me: String) -> Bool { i.assignee == me || i.creator == me }

    /// The live state of an agent's task (web/Issues.tsx AgentState): Archived, Needs you (Done · check it), Working, Idle.
    static func agentState(_ t: TaskItem) -> (text: String, color: Color, dot: Bool) {
        if t.status == "archived" { return ("Archived", Palette.inkFaint, false) }
        if t.view == .input { return (t.pending == "done" ? "Done · check it" : "Needs you", Palette.danger, true) }
        if t.busy || t.status == "working" { return ("Working", Palette.live, true) }
        return ("Idle", Palette.inkMuted, false)
    }

    static func statusIcon(_ s: String) -> String {
        switch s {
        case "backlog": return "circle.dashed"
        case "todo": return "circle"
        case "progress": return "circle.lefthalf.filled"
        case "review": return "circle.righthalf.filled"
        case "done": return "checkmark.circle.fill"
        default: return "xmark.circle"
        }
    }

    static func statusColor(_ s: String) -> Color {
        switch s {
        case "progress": return Color(hex: 0xB45309, dark: 0xF59E0B)
        case "review": return Color(hex: 0x2563EB, dark: 0x60A5FA)
        case "done": return Color(hex: 0x16A34A, dark: 0x4ADE80)
        default: return Palette.inkFaint
        }
    }

    static func priorityIcon(_ p: Int) -> String {
        switch p {
        case 1: return "exclamationmark.square.fill"
        case 2: return "chart.bar.fill"
        case 3: return "chart.bar"
        case 4: return "chart.bar.xaxis"
        default: return "minus"
        }
    }
}

extension Store {
    /// Loads the issue list; a server without the tracker (404, or a phone listener that refuses it) hides the tab.
    func loadIssues() async {
        guard let api else { return }
        do {
            let l = try await api.issues()
            if l != issueList { issueList = l }
        } catch APIError.http(let code, _) where code == 404 || code == 403 {
            if issueList != nil { issueList = nil }
        } catch {
            // Offline or slow: keep what was there.
        }
    }

    var issueGroups: [IssueGroup] { issueList?.groups ?? [] }
    func issueGroup(_ id: String?) -> IssueGroup? { issueGroups.first { $0.id == id } }
    func labelColor(_ name: String) -> Color { Color(personHex: issueList?.labels.first { $0.name == name }?.color ?? "") ?? Palette.inkFaint }
    /// "You", a teammate's name, "Agent" or "Nobody yet".
    func assigneeName(_ a: String?) -> String {
        guard let a else { return "Nobody yet" }
        if a == "agent" { return "Agent" }
        if a == issueList?.me { return "You" }
        return issueList?.people.first { $0.id == a }?.name ?? a
    }

    func editIssue(_ i: Issue, _ fields: [String: Any]) async -> Bool {
        guard let api else { return false }
        // Shown at once; the reload brings the server's version.
        if var l = issueList, let n = l.issues.firstIndex(where: { $0.id == i.id }) {
            if let s = fields["status"] as? String { l.issues[n].status = s; if s == "done" { l.issues[n].doneAt = Date().timeIntervalSince1970 * 1000 } }
            if let t = fields["title"] as? String { l.issues[n].text = t }
            if let p = fields["priority"] as? Int { l.issues[n].priority = p }
            if fields.keys.contains("assignee") { l.issues[n].assignee = fields["assignee"] as? String }
            issueList = l
        }
        do {
            // By id like the web: a key changes when the issue moves to another group.
            try await api.editIssue(i.id, fields)
            await loadIssues()
            return true
        } catch {
            notice = error.localizedDescription
            await loadIssues()
            return false
        }
    }

    func addIssue(_ fields: [String: Any]) async -> Issue? {
        guard let api else { return nil }
        do {
            let i = try await api.addIssue(fields)
            await loadIssues()
            return i
        } catch {
            notice = error.localizedDescription
            return nil
        }
    }

    /// "Start with an agent" (web/Issues.tsx startAgent): a new task does the issue and marks it done. Its id to open.
    func startAgent(on i: Issue) async -> String? {
        guard let api else { return nil }
        if let t = i.agentTask, let task = task(t), task.status != "archived" { return task.id }
        // Into the Agents lane at once (web/Issues.tsx startAgent); the reload brings the task's id.
        if var l = issueList, let n = l.issues.firstIndex(where: { $0.id == i.id }) {
            l.issues[n].assignee = "agent"; l.issues[n].status = "progress"
            issueList = l
        }
        do {
            let t = try await api.todoTask(["id": i.id])
            await refresh()
            return t.id
        } catch {
            notice = error.localizedDescription
            await loadIssues()
            return nil
        }
    }
}

/// The Issues tab's page: the lanes (default) or the list by status.
struct IssuesView: View {
    @EnvironmentObject var store: Store
    /// Opens a task (the agent's, or the one the issue came from).
    let openTask: (String) -> Void
    /// "lanes" (the web's board, one lane at a time) or "list" (by status); this device remembers it.
    @AppStorage("issueView") private var view = "lanes"
    @AppStorage("issueLane") private var lane = IssueRules.Lane.people.rawValue
    @AppStorage("issueMine") private var onlyMine = false
    @AppStorage("issueGroupFilter") private var groupFilter = "all"
    @State private var query = ""
    @State private var editing: Issue?
    @State private var adding = false
    @State private var showDone = false
    @State private var showOlder = false

    private var me: String { store.issueList?.me ?? "me" }
    private var currentLane: IssueRules.Lane { IssueRules.Lane(rawValue: lane) ?? .people }

    private var shown: [Issue] {
        guard let l = store.issueList else { return [] }
        return l.issues.filter { i in
            (groupFilter == "all" || i.group == groupFilter)
                && (!onlyMine || IssueRules.mine(i, me: l.me))
                && IssueRules.matches(i, query)
        }
    }

    var body: some View {
        let all = shown
        List {
            Section {
                if view != "list" {
                    Picker("Lane", selection: $lane) {
                        ForEach(IssueRules.Lane.allCases) { Text($0.name).tag($0.rawValue) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                }
                if !store.issueGroups.isEmpty {
                    groupChips.listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
                }
            }
            if view == "list" { listSections(all) } else { laneSection(all) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Palette.bg)
        .listRowSpacing(8)
        .searchable(text: $query, prompt: "Search to-dos")
        .refreshable { await store.refresh() }
        .navigationTitle("To-dos")
        .onChange(of: lane) { _, _ in showOlder = false }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("View", selection: $view) {
                        Label("Lanes", systemImage: "rectangle.split.3x1").tag("lanes")
                        Label("List", systemImage: "list.bullet").tag("list")
                    }
                    Toggle(isOn: $onlyMine) { Label("Only mine", systemImage: "person") }
                } label: {
                    Label("View", systemImage: onlyMine ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { adding = true } label: { Label("New issue", systemImage: "plus") }
                    .keyboardShortcut("n")
            }
        }
        #if DEBUG
        // The shots' `-demoIssue <key>`: that issue's page.
        .onChange(of: store.issueList?.issues.count, initial: true) { _, _ in
            if editing == nil, let k = UserDefaults.standard.string(forKey: "demoIssue"), let i = store.issueList?.issues.first(where: { $0.key == k }) {
                UserDefaults.standard.removeObject(forKey: "demoIssue")
                // A sheet asked for while the tab still switches is dropped (a busy simulator, the CI lanes): wait a moment.
                Task { try? await Task.sleep(for: .milliseconds(600)); editing = i }
            }
        }
        #endif
        .sheet(item: $editing) { i in IssueEditor(issue: i, openTask: openTask).environmentObject(store) }
        .sheet(isPresented: $adding) {
            // A new issue goes where the person looks: their own lane gets it for them, every other place the backlog.
            IssueEditor(issue: nil, defaultGroup: groupFilter == "all" ? nil : groupFilter, mine: view != "list" && currentLane == .people, openTask: openTask).environmentObject(store)
        }
    }

    /// One lane of the board (web/Issues.tsx board): its issues in the web's order; Done the last 14 days, "Show older".
    @ViewBuilder private func laneSection(_ all: [Issue]) -> some View {
        let l = currentLane
        let items = IssueRules.inLane(l, all)
        let recent = l == .done && !showOlder ? items.filter { IssueRules.recentDone($0) } : items
        let hint = switch l {
        case .backlog: "Not sorted yet"
        case .people: "By due date"
        case .agents: "Working on it"
        case .done: showOlder ? "All" : "Last 14 days"
        }
        Section {
            ForEach(recent) { row($0) }
            if recent.isEmpty {
                Text(query.isEmpty ? emptyText(l, hasOlder: items.count > recent.count) : "No to-do matches.")
                    .font(.subheadline).foregroundStyle(Palette.inkMuted)
                    .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
            if l == .done && (items.count > recent.count || (showOlder && items.contains { !IssueRules.recentDone($0) })) {
                Button { withAnimation(.snappy) { showOlder.toggle() } } label: {
                    Text(showOlder ? "Only the last 14 days" : "Show \(items.count - recent.count) older")
                        .font(.subheadline.weight(.medium))
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderless)
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
        } header: {
            HStack(spacing: 6) {
                Text("\(recent.count)").foregroundStyle(Palette.ink)
                Text(hint).foregroundStyle(Palette.inkFaint)
            }
            .font(.footnote.weight(.semibold))
            .textCase(nil)
        }
    }

    private func emptyText(_ l: IssueRules.Lane, hasOlder: Bool) -> String {
        switch l {
        case .backlog: return "Nothing here yet. Add a to-do with +."
        case .people: return "Nothing for you to do."
        case .agents: return "No agent works on a to-do. Swipe a to-do to the left to hand it to one."
        case .done: return hasOlder ? "Nothing done in the last 14 days." : "Nothing done lately."
        }
    }

    /// The list by status (web/Issues.tsx, List by status): active work first, Done and Canceled folded.
    @ViewBuilder private func listSections(_ all: [Issue]) -> some View {
        ForEach(IssueRules.open, id: \.self) { s in
            let rows = all.filter { $0.status == s }.sorted(by: IssueRules.byPriority)
            if !rows.isEmpty {
                Section {
                    ForEach(rows) { row($0) }
                } header: { header(s, rows.count) }
            }
        }
        let done = all.filter(IssueRules.closed).sorted(by: IssueRules.byDone)
        if !done.isEmpty {
            Section {
                if showDone { ForEach(done.prefix(50)) { row($0) } }
            } header: {
                Button { withAnimation(.snappy) { showDone.toggle() } } label: {
                    HStack(spacing: 6) {
                        header("done", done.count)
                        Image(systemName: showDone ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(showDone ? "Hide done to-dos" : "Show done to-dos")
            }
        }
        if all.filter({ !IssueRules.closed($0) }).isEmpty {
            Text(query.isEmpty ? "Nothing to do." : "No to-do matches.")
                .font(.subheadline).foregroundStyle(Palette.inkMuted)
                .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
        }
    }

    private func header(_ status: String, _ n: Int) -> some View {
        HStack(spacing: 6) {
            Image(systemName: IssueRules.statusIcon(status)).foregroundStyle(IssueRules.statusColor(status))
            Text(IssueRules.name(status)).foregroundStyle(Palette.ink)
            Text("\(n)").foregroundStyle(Palette.inkFaint)
        }
        .font(.footnote.weight(.semibold))
        .textCase(nil)
    }

    private var groupChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                Button { groupFilter = "all" } label: { Text("All").padding(.horizontal, 12).frame(height: 28) }
                    .buttonStyle(ChipStyle(on: groupFilter == "all"))
                ForEach(store.issueGroups) { g in
                    Button { groupFilter = groupFilter == g.id ? "all" : g.id } label: {
                        HStack(spacing: 4) {
                            Circle().fill(Color(personHex: g.color) ?? Palette.inkFaint).frame(width: 7, height: 7)
                            Text(g.name)
                        }
                        .padding(.horizontal, 10).frame(height: 28)
                    }
                    .buttonStyle(ChipStyle(on: groupFilter == g.id))
                }
            }
            .font(.footnote)
            .padding(.horizontal, 16)
        }
    }

    private func row(_ i: Issue) -> some View {
        Button { editing = i } label: { IssueRow(issue: i) }
            .buttonStyle(.plain)
            .listRowBackground(Color.clear.raisedCard())
            .listRowSeparator(.hidden)
            .swipeActions(edge: .leading) {
                if !IssueRules.closed(i) {
                    Button { done(i) } label: { Label("Done", systemImage: "checkmark") }.tint(.green)
                } else {
                    Button { Task { _ = await store.editIssue(i, ["status": "todo"]) } } label: { Label("Open again", systemImage: "arrow.uturn.backward") }
                }
            }
            .swipeActions(edge: .trailing) {
                if !IssueRules.closed(i) && i.assignee != "agent" {
                    Button { Task { if let id = await store.startAgent(on: i) { openTask(id) } } } label: { Label("Agent", systemImage: "play") }.tint(.indigo)
                }
                // From the backlog into the person's own lane (web: drop on You do it).
                if IssueRules.lane(i) == .backlog {
                    Button { Task { _ = await store.editIssue(i, IssueRules.moveInto(.people, i, me: me)) } } label: { Label("Take it", systemImage: "person") }.tint(.blue)
                }
            }
    }

    private func done(_ i: Issue) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        Task { _ = await store.editIssue(i, ["status": "done"]) }
    }
}

/// One issue in the list: priority, key, title; below its labels, who does it (an agent's live state) and the due date.
struct IssueRow: View {
    @EnvironmentObject var store: Store
    let issue: Issue

    var body: some View {
        let closed = IssueRules.closed(issue)
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: IssueRules.priorityIcon(issue.priority))
                .font(.system(size: 13))
                .foregroundStyle(issue.priority == 1 ? Palette.danger : Palette.inkMuted)
                .frame(width: 20, height: 22)
                .accessibilityLabel(IssueRules.priorities[min(max(issue.priority, 0), 4)])
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(issue.text).font(.body).foregroundStyle(closed ? Palette.inkFaint : Palette.ink).strikethrough(issue.status == "canceled").multilineTextAlignment(.leading)
                }
                let agent = issue.assignee == "agent" ? issue.agentTask.flatMap { store.task($0) } : nil
                HStack(spacing: 8) {
                    if let agent, !closed {
                        let st = IssueRules.agentState(agent)
                        HStack(spacing: 4) {
                            if st.dot { Circle().fill(st.color).frame(width: 6, height: 6) }
                            Text(st.text)
                        }
                        .fontWeight(.medium)
                        .foregroundStyle(st.color)
                    } else if issue.assignee != nil || store.issueList?.people.count ?? 0 > 1 {
                        Label(store.assigneeName(issue.assignee), systemImage: issue.assignee == "agent" ? "sparkle" : "person")
                            .labelStyle(.titleAndIcon).foregroundStyle(Palette.inkMuted)
                    }
                    if let due = issue.due, !closed {
                        let d = TodoRules.label(due)
                        Text(d.text).fontWeight(.medium).foregroundStyle(TodoRules.color(d.tone))
                    }
                    ForEach(issue.labels.prefix(3), id: \.self) { l in
                        HStack(spacing: 3) {
                            Circle().fill(store.labelColor(l)).frame(width: 6, height: 6)
                            Text(l)
                        }
                        .foregroundStyle(Palette.inkFaint)
                    }
                    if let g = store.issueGroup(issue.group) {
                        Text(g.name).foregroundStyle(Palette.inkFaint).lineLimit(1)
                    }
                }
                .font(.caption)
                .lineLimit(1)
                // A working agent's Now line (web: the card's `is-now`).
                if !closed, let agent = issue.assignee == "agent" ? issue.agentTask.flatMap({ store.task($0) }) : nil,
                   agent.busy || agent.status == "working", let now = agent.now?.text, !now.isEmpty {
                    Text(now).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}

/// An issue's page (sheet): title, notes, status, priority, who does it, group and labels; the agent's task.
/// `issue` nil: a new issue (left without group and labels, a small model files and labels it, like the web's quick add).
struct IssueEditor: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let issue: Issue?
    var defaultGroup: String?
    /// A new issue from the Mine view: for me (else the backlog).
    var mine = false
    let openTask: (String) -> Void

    @State private var text = ""
    @State private var notes = ""
    @State private var status = "backlog"
    @State private var priority = 0
    @State private var assignee: String?
    @State private var group: String?
    @State private var labels: Set<String> = []
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(issue == nil ? "What needs doing" : "Title", text: $text, axis: .vertical)
                    TextField("Notes", text: $notes, axis: .vertical).foregroundStyle(Palette.inkMuted)
                }
                Section {
                    Picker("Status", selection: $status) {
                        ForEach(IssueRules.statuses, id: \.self) { s in Label(IssueRules.name(s), systemImage: IssueRules.statusIcon(s)).tag(s) }
                    }
                    Picker("Priority", selection: $priority) {
                        ForEach(0..<5) { p in Label(IssueRules.priorities[p], systemImage: IssueRules.priorityIcon(p)).tag(p) }
                    }
                    Picker("Who does it", selection: $assignee) {
                        Text("Nobody yet").tag(String?.none)
                        if let me = store.issueList?.me { Text("You").tag(Optional(me)) }
                        ForEach((store.issueList?.people ?? []).filter { $0.id != store.issueList?.me }, id: \.id) { p in Text(p.name).tag(Optional(p.id)) }
                        if issue?.assignee == "agent" { Text("An agent").tag(Optional("agent")) }
                    }
                    Picker("Group", selection: $group) {
                        Text("None").tag(String?.none)
                        ForEach(store.issueGroups) { g in Text(g.name).tag(Optional(g.id)) }
                    }
                }
                if let all = store.issueList?.labels, !all.isEmpty {
                    Section("Tags") {
                        ForEach(all, id: \.name) { l in
                            Button {
                                if labels.contains(l.name) { labels.remove(l.name) } else { labels.insert(l.name) }
                            } label: {
                                HStack {
                                    Circle().fill(Color(personHex: l.color) ?? Palette.inkFaint).frame(width: 8, height: 8)
                                    Text(l.name).foregroundStyle(Palette.ink)
                                    Spacer()
                                    if labels.contains(l.name) { Image(systemName: "checkmark").foregroundStyle(Palette.ink) }
                                }
                            }
                        }
                    }
                }
                if let i = issue {
                    Section {
                        if let t = i.agentTask.flatMap({ store.task($0) }), t.status != "archived" {
                            Button("Open the agent's chat") { dismiss(); openTask(t.id) }
                        } else if !IssueRules.closed(i) {
                            Button {
                                Task {
                                    busy = true
                                    defer { busy = false }
                                    if let id = await store.startAgent(on: i) { dismiss(); openTask(id) }
                                }
                            } label: { Label("Start with an agent", systemImage: "play") }
                            .disabled(busy)
                        }
                        if let from = i.taskId.flatMap({ store.task($0) }), from.id != i.agentTask {
                            Button("Open the chat it came from") { dismiss(); openTask(from.id) }
                        }
                    } footer: {
                        if i.agentTask == nil && !IssueRules.closed(i) { Text("An agent works on it in a new chat. The to-do moves to Doing and you see here what the agent is doing.") }
                    }
                }
            }
            .navigationTitle(issue == nil ? "New to-do" : "To-do")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(issue == nil ? "Add" : "Save") { Task { await save() } }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
            }
        }
        .onAppear(perform: fill)
    }

    private func fill() {
        guard let i = issue else {
            group = defaultGroup
            if mine, let me = store.issueList?.me { assignee = me; status = "todo" }
            return
        }
        text = i.text
        notes = i.notes ?? ""
        status = i.status
        priority = i.priority
        assignee = i.assignee
        group = i.group
        labels = Set(i.labels)
    }

    private func save() async {
        busy = true
        defer { busy = false }
        let fields: [String: Any] = [
            "title": text.trimmingCharacters(in: .whitespacesAndNewlines),
            "notes": notes,
            "status": status,
            "priority": priority,
            "assignee": assignee.map { $0 as Any } ?? NSNull(),
            "group": group.map { $0 as Any } ?? NSNull(),
            "labels": Array(labels).sorted(),
        ]
        if let i = issue {
            // Only what changed: any change makes a task's own issue the person's (server/issues.ts `apply`).
            var changed: [String: Any] = [:]
            if fields["title"] as? String != i.text { changed["title"] = fields["title"] }
            if notes != (i.notes ?? "") { changed["notes"] = notes }
            if status != i.status { changed["status"] = status }
            if priority != i.priority { changed["priority"] = priority }
            if assignee != i.assignee { changed["assignee"] = fields["assignee"] }
            if group != i.group { changed["group"] = fields["group"] }
            if labels != Set(i.labels) { changed["labels"] = fields["labels"] }
            if changed.isEmpty { dismiss(); return }
            if await store.editIssue(i, changed) { dismiss() }
        } else {
            var f = fields
            // Like the web's quick add: without a group or labels a small model names, files and labels it.
            if group == nil && labels.isEmpty { f["tidy"] = true }
            if await store.addIssue(f) != nil { dismiss() }
        }
    }
}
