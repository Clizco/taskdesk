import SwiftUI

/// GET /api/usage (server/usagelog.ts `UsageSummary`, the web's `UsageSummary` in web/api.ts): where the Claude capacity
/// went and what was paid. Fields the page does not show are left out; older servers' missing fields stay optional.
struct UsageSummary: Codable {
    var days: Int
    var scope: String
    var total: Total
    var fees: [Fee]
    var plans: Plans
    var paid: [UsageShare]
    var prices: Prices
    var people: [UsageShare]
    var kinds: [UsageShare]
    var categories: [UsageShare]
    var models: [UsageShare]
    var daily: [Day]
    var top: [Top]
    var stats: Stats
    var change: Change?
    var classifying: Bool?

    struct Total: Codable { var cost: Double; var paid: Double; var perUse: Double?; var subscriptions: Double?; var calls: Int }
    /// A Claude account's plan: `api` = Anthropic says so; `manual` = picked by hand on the web (may be out of date).
    struct Fee: Codable, Identifiable {
        var id: String
        var label: String
        var plan: String?
        var planName: String?
        var source: String?
        var setAt: Double?
        var setBy: String?
        var monthly: Double?
        var inPeriod: Double
    }
    struct Plans: Codable { var fetched: Double?; var error: String?; var source: String }
    struct Prices: Codable { var fetched: Double }
    struct Day: Codable, Identifiable {
        var day: String
        var cost: Double
        var paid: Double?
        var byPerson: [String: Double]
        var id: String { day }
    }
    struct Top: Codable, Identifiable {
        var id: String
        var title: String
        var person: String?
        var category: String
        var cost: Double
        var calls: Int
        var avgContext: Double
        var cacheHit: Double
        var why: String
    }
    struct Stats: Codable {
        var cacheHit: Double
        var over400k: Double
        var over400kCalls: Double
        var opusShare: Double
        var avgContext: Double
        var contexts: [Context]
        var parts: Parts?
        var night: Double?
        struct Context: Codable { var label: String; var calls: Int; var cost: Double; var perCall: Double }
        struct Parts: Codable { var input: Double; var output: Double; var cacheRead: Double; var cacheWrite: Double }
    }
    struct Change: Codable { var at: Double; var beforePerDay: Double; var afterPerDay: Double; var afterHours: Double }
}

struct UsageShare: Codable, Identifiable {
    var id: String
    var label: String
    var cost: Double
    var share: Double
    var calls: Int
}

/// The money and share texts of the web's Usage page (web/Usage.tsx), so both read the same.
enum UsageText {
    static func money(_ x: Double) -> String {
        if x >= 100 { return "$" + Int(x.rounded()).formatted(.number.locale(Locale(identifier: "en_US"))) }
        return x >= 10 ? "$\(Int(x.rounded()))" : String(format: "$%.2f", x)
    }
    static func pct(_ x: Double) -> String { "\(Int((x * 100).rounded())) %" }
    static func kTok(_ x: Double) -> String { "\(Int((x / 1000).rounded()))k" }
    static func count(_ n: Int) -> String { n.formatted(.number.locale(Locale(identifier: "en_US"))) }
    static func ago(_ ms: Double) -> String {
        let h = (Date().timeIntervalSince1970 * 1000 - ms) / 3_600_000
        return h < 1 ? "less than an hour ago" : h < 48 ? "\(Int(h.rounded())) h ago" : "\(Int((h / 24).rounded())) days ago"
    }
    /// The colour of a person in the per-person bars (web/team.ts `personColor`: their own, else from their id).
    static func personColor(_ id: String, _ own: String?) -> Color {
        if let own, let c = hexColor(own) { return c }
        var h: UInt32 = 0
        for u in id.unicodeScalars { h = h &* 31 &+ UInt32(u.value) }
        let palette: [UInt32] = [0x6366F1, 0x0EA5E9, 0x10B981, 0xF59E0B, 0xEC4899, 0x8B5CF6, 0x14B8A6, 0xEF4444]
        let v = palette[Int(h % UInt32(palette.count))]
        return Color(hex: v, dark: v)
    }
    private static func hexColor(_ s: String) -> Color? {
        var t = s.hasPrefix("#") ? String(s.dropFirst()) : s
        if t.count == 3 { t = t.map { "\($0)\($0)" }.joined() }
        guard t.count == 6, let v = UInt32(t, radix: 16) else { return nil }
        return Color(hex: v, dark: v)
    }
}

/// Settings › Usage › Cost: the web's Usage page (Settings › Usage), read only. The list price of every model call
/// (how fast the Claude limits fill), what was actually paid (calls paid per use + the Claude subscriptions), the
/// shares per person, kind, category and model, per day, and the tasks that cost most. Plans are picked on the web.
struct UsageCostView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var days = 7
    @State private var s: UsageSummary?
    @State private var error: String?

    var body: some View {
        LazyVStack(spacing: 12) {
            Picker("Days", selection: $days) {
                ForEach([7, 14, 30], id: \.self) { Text("\($0) days").tag($0) }
            }
            .pickerStyle(.segmented)
            if let error {
                Label(error, systemImage: "wifi.exclamationmark").font(.footnote).foregroundStyle(Palette.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let s {
                Totals(s: s)
                UsageGroup(title: "Per day", tip: "List price of each day" + (s.people.count > 1 && s.scope == "all" ? ", split by person." : ".")) { Daily(s: s, color: color) }
                if s.scope == "all" && s.people.count > 1 {
                    UsageGroup(title: "Per person") { Bars(rows: s.people, color: color) }
                }
                if !s.fees.isEmpty { Subscriptions(s: s, name: { store.personName($0) }) }
                if !s.paid.isEmpty {
                    UsageGroup(title: "Paid per use", tip: "What the calls paid per use (OpenRouter, an API key, a custom endpoint) cost, per model.") { Bars(rows: s.paid) }
                }
                UsageGroup(title: "Per kind", tip: "Task turns: your tasks' own sessions. Workflow runs: scheduled runs.") { Bars(rows: s.kinds) }
                UsageGroup(title: "Per category", tip: s.classifying == true ? "Sorting new tasks…" : "A small model sorts each task once.") { Bars(rows: s.categories) }
                UsageGroup(title: "Per model") { Bars(rows: s.models) }
                UsageGroup(title: "Why the limits fill fast", tip: "Every call sends the whole context again; above 400k a call costs 2–3× a 100k call.") { Why(s: s) }
                if let parts = s.stats.parts {
                    UsageGroup(title: "What the cost pays for", tip: "A long session pays mostly for reading and writing its prompt cache, not for the answers.") {
                        Bars(rows: [("cacheRead", "Reading the prompt cache", parts.cacheRead), ("cacheWrite", "Writing the prompt cache", parts.cacheWrite), ("output", "The answers", parts.output), ("input", "New input", parts.input)]
                            .map { UsageShare(id: $0.0, label: $0.1, cost: $0.2, share: s.total.cost > 0 ? $0.2 / s.total.cost : 0, calls: 0) })
                        if let night = s.stats.night { Line(label: "Night work (00:00–07:00)", value: UsageText.pct(night)) }
                    }
                }
                if !s.top.isEmpty {
                    UsageGroup(title: "Top tasks") {
                        ForEach(s.top) { t in TopRow(t: t, s: s, color: color, open: t.id.contains(":") ? nil : { open(t.id) }) }
                    }
                }
                Text(s.prices.fetched > 0 ? "Prices from OpenRouter's model list, updated \(UsageText.ago(s.prices.fetched)). List prices: discounts and vouchers are not included." : "Built-in Claude prices: the price list was not fetched yet.")
                    .font(.caption).foregroundStyle(Palette.inkFaint)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
            } else if error == nil {
                ProgressView().padding(.top, 40)
            }
        }
        .task(id: days) { await load() }
    }

    private func color(_ id: String) -> Color { UsageText.personColor(id, store.people[id]?.color) }

    func load() async {
        guard let api = store.api else { return }
        do {
            let r = try await api.usage(days: days)
            withAnimation(.snappy) { s = r; error = nil }
            // The server sorts new tasks into categories in the background: look again shortly, like the web.
            if r.classifying == true {
                try? await Task.sleep(for: .seconds(5))
                if !Task.isCancelled { await load() }
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// A top task opens in the Tasks tab (the sheet closes first).
    private func open(_ id: String) {
        dismiss()
        Task { @MainActor in try? await Task.sleep(for: .milliseconds(350)); Push.shared.openTask = id }
    }
}

private struct Totals: View {
    let s: UsageSummary
    var body: some View {
        let unknown = s.plans.error != nil && !s.fees.isEmpty ? "plan prices unavailable" : s.fees.contains { $0.plan == nil } ? "some plans unknown" : nil
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                Tile(value: UsageText.money(s.total.cost), label: "list price · " + (s.scope == "all" ? "everyone" : "your tasks"))
                Tile(value: UsageText.money(s.total.paid), label: "actually paid" + (unknown.map { " · \($0)" } ?? ""))
            }
            HStack(alignment: .top, spacing: 12) {
                Tile(value: UsageText.count(s.total.calls), label: "model calls")
                if let c = s.change, c.afterHours >= 6 {
                    Tile(value: "\(UsageText.money(c.beforePerDay)) → \(UsageText.money(c.afterPerDay))", label: "a day, before → since 3 Dec")
                } else {
                    Spacer().frame(maxWidth: .infinity)
                }
            }
            Text("List price: what the tokens cost at list price; for Claude accounts it shows how fast the limits fill, not money. Actually paid: the Claude subscriptions spread over these \(s.days) days (\(UsageText.money(s.total.subscriptions ?? 0))) + calls paid per use (\(UsageText.money(s.total.perUse ?? 0))).")
                .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .raisedCard()
    }
}

private struct Tile: View {
    let value: String
    let label: String
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink).lineLimit(1).minimumScaleFactor(0.6)
            Text(label).font(.caption).foregroundStyle(Palette.inkMuted).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// A titled block of the page: heading, an optional note under it, the rows in one card.
private struct UsageGroup<Content: View>: View {
    let title: String
    var tip: String? = nil
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted).padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 10) { content }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .raisedCard()
            if let tip {
                Text(tip).font(.caption).foregroundStyle(Palette.inkFaint).padding(.horizontal, 4).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.top, 4)
    }
}

/// Share bars, longest = the biggest cost (web `Bars`).
private struct Bars: View {
    let rows: [UsageShare]
    var color: ((String) -> Color)? = nil
    var body: some View {
        let max = rows.map(\.cost).max().flatMap { $0 > 0 ? $0 : nil } ?? 1
        if rows.isEmpty {
            Text("Nothing in these days.").font(.caption).foregroundStyle(Palette.inkFaint)
        }
        ForEach(rows) { r in
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(r.label).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 8)
                    Text(UsageText.pct(r.share)).font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
                    Text("· " + UsageText.money(r.cost)).font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint)
                }
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Palette.surfaceStrong)
                        Capsule().fill(color?(r.id) ?? Palette.ink).frame(width: Swift.max(3, g.size.width * Swift.min(1, r.cost / max)))
                    }
                }
                .frame(height: 5)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

private struct Line: View {
    let label: String
    let value: String
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(.subheadline).foregroundStyle(Palette.ink)
            Spacer(minLength: 8)
            Text(value).font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The days as columns, each split by person when there are several (web `Daily`).
private struct Daily: View {
    let s: UsageSummary
    let color: (String) -> Color
    var body: some View {
        let max = s.daily.map(\.cost).max().flatMap { $0 > 0 ? $0 : nil } ?? 1
        let people = Array(Set(s.daily.flatMap { $0.byPerson.keys })).sorted()
        let many = people.count > 1
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .bottom, spacing: s.daily.count > 20 ? 2 : 4) {
                ForEach(s.daily) { d in
                    VStack(spacing: 4) {
                        VStack(spacing: 0) {
                            Spacer(minLength: 0)
                            VStack(spacing: 0) {
                                // Several people: one segment each in their colour; else one bar of the day's cost.
                                ForEach(many ? people.reversed() : ["all"], id: \.self) { p in
                                    let v = many ? d.byPerson[p] ?? 0 : d.cost
                                    if v > 0 {
                                        Rectangle().fill(many ? color(p) : Palette.ink)
                                            .frame(height: Swift.max(1, 110 * v / max))
                                    }
                                }
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 2))
                        }
                        .frame(height: 110)
                        Text(String(d.day.suffix(2))).font(.system(size: 9).monospacedDigit()).foregroundStyle(Palette.inkFaint)
                            .lineLimit(1).minimumScaleFactor(0.5)
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(d.day): \(UsageText.money(d.cost)) list price")
                }
            }
            if let top = s.daily.max(by: { $0.cost < $1.cost }), top.cost > 0 {
                Text("Highest: \(UsageText.money(top.cost)) on \(top.day)").font(.caption).foregroundStyle(Palette.inkFaint)
            }
        }
    }
}

/// The Claude accounts with their plan and its list price (web `Subscriptions`), read only: a plan is picked on the web.
private struct Subscriptions: View {
    let s: UsageSummary
    let name: (String) -> String?
    var body: some View {
        let total = s.fees.reduce(0) { $0 + ($1.monthly ?? 0) }
        let note: String = s.plans.error != nil
            ? "Plan prices can't be read from \(s.plans.source) right now (\(s.plans.error ?? "")). Subscriptions don't count until an update fixes it."
            : s.fees.contains { $0.plan == nil }
            ? "Anthropic doesn't tell Taskdesk the plan of these accounts. Pick it on the web (Settings › Usage)."
            : "\(UsageText.money(total)) a month in total."
        UsageGroup(title: "Subscriptions", tip: "\(note) List prices from \(s.plans.source)\(s.plans.fetched.map { " (read \(UsageText.ago($0)))" } ?? ""), spread over the \(s.days) days shown; discounts and vouchers are not included.") {
            ForEach(s.fees) { f in
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(f.label).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: 8)
                        Text(f.monthly == nil ? "–" : UsageText.money(f.inPeriod)).font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
                    }
                    HStack(spacing: 6) {
                        Text(f.planName ?? f.plan ?? "Plan unknown").font(.caption).foregroundStyle(Palette.inkMuted)
                        if let m = f.monthly { Text("· \(UsageText.money(m)) a month").font(.caption).foregroundStyle(Palette.inkFaint) }
                    }
                    if f.source == "manual" {
                        Text("set by hand · may have changed").font(.caption2.weight(.semibold))
                            .padding(.horizontal, 7).frame(minHeight: 18)
                            .background(Palette.dangerSoft, in: Capsule()).foregroundStyle(Palette.danger)
                        Text("Set by hand\(f.setBy.flatMap { $0.isEmpty ? nil : " by \(name($0) ?? $0)" } ?? "")\(f.setAt.map { " on \(Date(timeIntervalSince1970: $0 / 1000).formatted(date: .abbreviated, time: .omitted))" } ?? ""). Anthropic doesn't say which plan this account has, so it may have changed since.")
                            .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
                    } else if f.source == "api" {
                        Text("Anthropic says this account is on this plan.").font(.caption).foregroundStyle(Palette.inkFaint)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

private struct Why: View {
    let s: UsageSummary
    var body: some View {
        Line(label: "Opus and Fable", value: "\(UsageText.pct(s.stats.opusShare)) of cost")
        Line(label: "Calls above 400k context", value: "\(UsageText.pct(s.stats.over400kCalls)) of calls · \(UsageText.pct(s.stats.over400k)) of cost")
        Line(label: "Average context per call", value: UsageText.kTok(s.stats.avgContext))
        Line(label: "Cache hits", value: UsageText.pct(s.stats.cacheHit))
        Bars(rows: s.stats.contexts.filter { $0.calls > 0 }.map {
            UsageShare(id: $0.label, label: "\($0.label) · \(UsageText.money($0.perCall))/call", cost: $0.cost, share: s.total.cost > 0 ? $0.cost / s.total.cost : 0, calls: $0.calls)
        })
    }
}

private struct TopRow: View {
    let t: UsageSummary.Top
    let s: UsageSummary
    let color: (String) -> Color
    let open: (() -> Void)?
    var body: some View {
        let row = VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if s.scope == "all", let p = t.person { Circle().fill(color(p)).frame(width: 7, height: 7) }
                Text(t.title).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                Text(UsageText.money(t.cost)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
            }
            Text("\(s.categories.first { $0.id == t.category }?.label ?? t.category) · \(t.why) · \(UsageText.count(t.calls)) calls · \(UsageText.kTok(t.avgContext)) avg · \(UsageText.pct(t.cacheHit)) cache hits")
                .font(.caption).foregroundStyle(Palette.inkFaint).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        if let open {
            Button(action: open) { row }.buttonStyle(.plain).accessibilityHint("Opens the task")
        } else {
            row.accessibilityElement(children: .combine)
        }
    }
}
