import SwiftUI

// The cards (docs/cards.md): the dock between the chat and the reply box, the folded cards in the chat, the
// "Answer ready" pill and the "Up next" bar.

/// An option, step or chip with its index on the card (the index the server wants).
struct Indexed<T>: Identifiable {
    let id: Int
    let value: T
}

/// A remind option or step: its index, label and when.
struct RemindItem: Identifiable {
    let id: Int
    let label: String
    let at: String?
}

/// One option in the dock: the first (recommended) one dark, the others quiet. With text in the reply box it reads
/// "EU + note" and the dark one says "Send".
struct DockOption: View {
    let label: String
    var description: String? = nil
    let primary: Bool
    /// A small tag on the right ("Recommended", "New task").
    var tag: String? = nil
    var tagIcon: String? = nil
    /// The reply box has text: the option sends it along.
    var note = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    // Long labels wrap; they never end in "…".
                    Text(note ? "\(label) + note" : label).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                        .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    if let d = description, !d.isEmpty, !note {
                        Text(d).font(.caption).opacity(0.72).multilineTextAlignment(.leading)
                            .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if note && primary {
                    Text("Send").font(.caption.weight(.semibold)).opacity(0.8)
                } else if let tag {
                    HStack(spacing: 3) {
                        if let tagIcon { Image(systemName: tagIcon).font(.caption2.weight(.bold)) }
                        Text(tag)
                    }
                    .font(.caption.weight(.medium)).opacity(0.75).fixedSize()
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .foregroundStyle(primary ? Palette.onInk : Palette.ink)
            .background(primary ? Palette.ink : Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(primary ? .clear : Palette.line, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
    }
}

/// The agent's remind options or steps: one row of small bell chips ("🔔 Fri 9:35"), not big buttons.
struct BellChips: View {
    let items: [RemindItem]
    let tap: ((Int) -> Void)?

    var body: some View {
        if !items.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(items) { item in
                    let when = RemindTime.tag(item.at)
                    Button { tap?(item.id) } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "bell").font(.system(size: 10, weight: .semibold))
                            Text(when.isEmpty ? item.label : when).lineLimit(1)
                        }
                        .font(.caption.weight(.medium))
                        .padding(.horizontal, 10).frame(height: 28)
                        .background(Palette.surfaceHover, in: Capsule())
                        .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                        .foregroundStyle(Palette.ink)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .disabled(tap == nil)
                    .accessibilityLabel("\(item.label), remind \(when)")
                }
            }
        }
    }
}

/// A question card in the dock: question, context (3 lines), the options (tap = send, single choice unless `multi`),
/// remind chips, commands with Run, the server browser button, links and media. No text field: the reply box answers.
struct DockAskCard: View {
    let event: ChatEvent
    /// Shared server: the owner of a teammate's task ("Needs Alice").
    var owner: String? = nil
    /// The reply box has text: options read "X + note".
    let note: Bool
    /// One option (by index), sent at once (with the note, if any).
    let pick: (Int) -> Void
    /// Several options (a `multi` card).
    let pickMany: ([Int]) -> Void
    var explain: ((Int) -> Void)? = nil
    var remindOption: ((Int) -> Void)? = nil
    /// Runs a command of the card (`card-command`); returns what happened, or throws.
    var run: ((Int) async throws -> String)? = nil
    @State private var picked: [Int] = Picks.demo
    @State private var ran: [Int: String] = [:]

    private var options: [Indexed<Option>] { (event.options ?? []).enumerated().filter { !$0.element.isRemind }.map { Indexed(id: $0.offset, value: $0.element) } }
    private var reminds: [RemindItem] { (event.options ?? []).enumerated().filter { $0.element.isRemind }.map { RemindItem(id: $0.offset, label: $0.element.label, at: $0.element.at) } }
    private var multi: Bool { event.multi == true && options.count > 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            CardHead(icon: event.approval != nil ? "lock.fill" : "questionmark", title: event.approval != nil ? (owner.map { "Needs \($0)'s passkey" } ?? "Needs your passkey") : "Needs \(owner ?? "you")", strong: true)
            // Links (docs/cards.md "Links on cards"): a line that is only a link is a button there, the card's first one
            // dark (not on a passkey card: its passkey button is the action); the `links` field's ones follow in a row.
            let lead = event.approval == nil
            let q = event.question ?? ""
            let qLinks = !LinkLine.all(in: q).isEmpty
            if qLinks {
                Markdown(text: q, links: lead ? .primary : .plain).font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
            } else {
                Text(Markdown.inline(q)).font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }
            if let c = event.context, !c.isEmpty {
                Markdown(text: c, links: lead && !qLinks ? .primary : .plain).font(.subheadline).foregroundStyle(Palette.inkMuted)
            }
            LinkButtonRow(links: LinkButtonRow.rest(event.plainLinks, texts: [q, event.context]),
                          primary: lead && !qLinks && LinkLine.all(in: event.context ?? "").isEmpty)
            MediaList(paths: event.mediaPaths)
            if let page = event.browser, !page.isEmpty { LiveBrowserButton(url: page) }
            if let a = event.approval { ApprovalButton(approval: a, open: event.answered != true && event.closed == nil) }
            if !options.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(options) { item in
                        let i = item.id
                        let o = item.value
                        // An approval card's button is its main action; "Approved" is only the fallback.
                        let first = i == options.first?.id && event.approval == nil
                        let recommended = first && !o.label.localizedCaseInsensitiveContains("recommend")
                        HStack(spacing: 6) {
                            DockOption(label: o.label, description: o.description, primary: first, tag: recommended ? "Recommended" : nil,
                                       note: note && !multi) {
                                if multi { withAnimation(.snappy) { Picks.toggle(i, in: &picked) } } else { pick(i) }
                            }
                            .contextMenu {
                                if let explain { Button("Explain", systemImage: "questionmark.bubble") { explain(i) } }
                            }
                            if multi {
                                Button { withAnimation(.snappy) { Picks.toggle(i, in: &picked) } } label: {
                                    Image(systemName: picked.contains(i) ? "checkmark.square.fill" : "square")
                                        .font(.system(size: 22))
                                        .foregroundStyle(picked.contains(i) ? Palette.ink : Palette.inkFaint)
                                        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                                }
                                .buttonStyle(PressStyle())
                                .accessibilityLabel(picked.contains(i) ? "Picked" : "Pick")
                            }
                            if let explain { ExplainButton { explain(i) } }
                        }
                    }
                    if multi && !picked.isEmpty {
                        Button {
                            let p = picked
                            picked = []
                            pickMany(p)
                        } label: {
                            Label(note ? "Send \(picked.count) + note" : "Send \(picked.count)", systemImage: "paperplane.fill")
                                .font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 14).frame(height: 34)
                                .background(Palette.ink, in: Capsule())
                                .foregroundStyle(Palette.onInk)
                        }
                        .buttonStyle(PressStyle())
                    }
                }
            }
            BellChips(items: reminds, tap: remindOption)
            if let cmds = event.commands, !cmds.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(cmds.enumerated()), id: \.offset) { i, c in commandRow(i, c) }
                }
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
        .onAppear { if multi { Picks.demoSend { let p = picked; picked = []; if !p.isEmpty { pickMany(p) } } } }
    }

    /// A command: its label and line, and Run (`card-command`). Secret ones need the web's terminal.
    @ViewBuilder private func commandRow(_ i: Int, _ c: CommandItem) -> some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(c.where == "mac" ? "On your computer · \(c.label)" : c.label).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                Text(c.command).font(.caption.monospaced()).lineLimit(2).foregroundStyle(Palette.ink)
                if let r = ran[i] { Text(r).font(.caption).foregroundStyle(Palette.inkFaint) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if c.secret == true {
                Text("Run it on the web").font(.caption).foregroundStyle(Palette.inkFaint).multilineTextAlignment(.trailing).frame(width: 70)
            } else if let run {
                Button {
                    ran[i] = "Starting…"
                    Task {
                        do { ran[i] = try await run(i) } catch { ran[i] = error.localizedDescription }
                    }
                } label: {
                    Text(c.where == "mac" ? "Run on computer" : "Run").font(.caption.weight(.semibold))
                        .padding(.horizontal, 12).frame(height: 30)
                        .background(Palette.ink, in: Capsule())
                        .foregroundStyle(Palette.onInk)
                        .fixedSize()
                }
                .buttonStyle(PressStyle())
                .disabled(ran[i] != nil)
            }
        }
        .padding(8)
        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}

/// The open done card in the dock: "✓ Done", the summary (3 lines, "more"), the to-dos as a checklist, the next steps as
/// one list (first one dark, boxes to send several together, "?" to explain), Archive below, remind chips, links.
struct DockDoneCard: View {
    let event: ChatEvent
    /// Archive is the owner's (and not there for an archived task).
    let canArchive: Bool
    var archiveLabel = "Archive"
    /// The reply box has text: the steps send it along.
    let note: Bool
    let archive: () -> Void
    let next: (Int) -> Void
    let nextMany: ([Int]) -> Void
    let tick: (Int, Bool) -> Void
    var explain: ((Int) -> Void)? = nil
    var remind: ((Int) -> Void)? = nil
    @State private var picked: [Int] = Picks.demo

    private var steps: [Indexed<NextStep>] { (event.nextSteps ?? []).enumerated().filter { $0.element.kind != "remind" }.map { Indexed(id: $0.offset, value: $0.element) } }
    private var reminds: [RemindItem] { (event.nextSteps ?? []).enumerated().filter { $0.element.kind == "remind" }.map { RemindItem(id: $0.offset, label: $0.element.label, at: $0.element.at) } }
    private var todos: [TodoItem] { event.todos ?? [] }
    private var openTodos: Int { todos.filter { $0.done != true }.count }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            CardHead(icon: "checkmark", title: "Done", strong: false)
            Markdown(text: event.summary ?? "", links: .primary).font(.callout).foregroundStyle(Palette.ink)
            LinkButtonRow(links: LinkButtonRow.rest(event.plainLinks, texts: [event.summary]),
                          primary: LinkLine.all(in: event.summary ?? "").isEmpty)
            MediaList(paths: event.mediaPaths)
            if !todos.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(todos.enumerated()), id: \.offset) { i, t in
                        let done = t.done == true
                        Button { tick(i, !done) } label: {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: done ? "checkmark.square.fill" : "square")
                                    .foregroundStyle(done ? Palette.ink : Palette.inkMuted)
                                Text(t.text).font(.callout).multilineTextAlignment(.leading)
                                    .strikethrough(done).foregroundStyle(done ? Palette.inkMuted : Palette.ink)
                                Spacer(minLength: 0)
                            }
                            .padding(.vertical, 4)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            // The next steps as one list, the first (recommended) one dark; several can be ticked and sent together.
            if !steps.isEmpty {
                Text("Next steps").font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(steps) { item in
                        let i = item.id
                        let s = item.value
                        HStack(spacing: 6) {
                            DockOption(label: s.label, description: s.description, primary: i == steps.first?.id,
                                       tag: s.kind == "new" ? "New task" : nil, tagIcon: s.kind == "new" ? "plus" : nil, note: note) { next(i) }
                                .contextMenu { if let explain { Button("Explain", systemImage: "questionmark.bubble") { explain(i) } } }
                            if steps.count > 1 {
                                Button { withAnimation(.snappy) { Picks.toggle(i, in: &picked) } } label: {
                                    Image(systemName: picked.contains(i) ? "checkmark.square.fill" : "square")
                                        .font(.system(size: 22))
                                        .foregroundStyle(picked.contains(i) ? Palette.ink : Palette.inkFaint)
                                        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                                }
                                .buttonStyle(PressStyle())
                                .accessibilityLabel(picked.contains(i) ? "Picked" : "Pick")
                            }
                            if let explain { ExplainButton { explain(i) } }
                        }
                    }
                    if !picked.isEmpty {
                        Button {
                            let p = picked
                            picked = []
                            nextMany(p)
                        } label: {
                            Label(note ? "Send \(picked.count) together + note" : "Send \(picked.count) together", systemImage: "paperplane.fill")
                                .font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 14).frame(height: 34)
                                .background(Palette.ink, in: Capsule())
                                .foregroundStyle(Palette.onInk)
                        }
                        .buttonStyle(PressStyle())
                    }
                }
            }
            if canArchive {
                HStack(spacing: 10) {
                    Button(action: archive) {
                        Label(archiveLabel, systemImage: "archivebox").font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 16).frame(height: 38)
                            .background(steps.isEmpty ? Palette.ink : Palette.surfaceHover, in: Capsule())
                            .overlay(Capsule().strokeBorder(steps.isEmpty ? .clear : Palette.line, lineWidth: 1))
                            .foregroundStyle(steps.isEmpty ? Palette.onInk : Palette.ink)
                    }
                    .buttonStyle(PressStyle())
                    if openTodos > 0 { Text("Open to-dos stay in Your to-dos.").font(.caption).foregroundStyle(Palette.inkFaint) }
                }
            }
            BellChips(items: reminds, tap: remind)
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
        .onAppear {
            if !picked.isEmpty { Picks.demoSend { let p = picked; picked = []; nextMany(p) } }
        }
    }
}

/// "Taskdesk suggests": a merge, split, move or Mac card as one slim bar with small buttons.
struct SuggestBar: View {
    let event: ChatEvent
    let pick: (Int) -> Void

    private var icon: String {
        switch event.proposal?.kind {
        case "merge": return "arrow.triangle.merge"
        case "split": return "arrow.triangle.branch"
        case "move": return "arrow.right.square"
        case "bug": return "ladybug"
        default: return "desktopcomputer"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: icon).font(.system(size: 11, weight: .semibold))
                    .frame(width: 22, height: 22).background(Palette.surfaceStrong, in: Circle()).foregroundStyle(Palette.inkMuted)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Taskdesk suggests").font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    Text(event.question ?? "").font(.footnote.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                }
                Spacer(minLength: 4)
                DockFoldButton()
            }
            // Wraps onto a second row when the buttons do not fit (a bug report offer has four).
            FlowLayout(spacing: 6) {
                ForEach(Array((event.options ?? []).enumerated()), id: \.offset) { i, o in
                    Button { pick(i) } label: {
                        Text(o.label).font(.caption.weight(.semibold)).lineLimit(1)
                            .padding(.horizontal, 12).frame(height: 30)
                            .background(i == 0 ? Palette.ink : Palette.surfaceHover, in: Capsule())
                            .overlay(Capsule().strokeBorder(i == 0 ? .clear : Palette.line, lineWidth: 1))
                            .foregroundStyle(i == 0 ? Palette.onInk : Palette.ink)
                    }
                    .buttonStyle(PressStyle())
                }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
    }

    /// What happened after a choice, for the Up next bar.
    static func result(_ event: ChatEvent, _ i: Int) -> String {
        if event.proposal?.kind == "bug" {
            switch event.options?[safe: i]?.reply {
            case "bug-github": return BugReport.githubText
            case "bug-send": return BugReport.sentText("sent")
            case "bug-never": return "No more bug report offers"
            default: return "Not now"
            }
        }
        guard i == 0 else { return "Sent: \(event.options?[safe: i]?.label ?? "")" }
        switch event.proposal?.kind {
        case "split": return "Split into its own task"
        case "merge": return "Merged"
        case "move": return "Moved"
        default: return "Sent"
        }
    }
}

extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}

/// An answered or closed card (or an older done card) in the chat: one quiet line; a tap unfolds it.
struct FoldedCard: View {
    let event: ChatEvent
    /// How the person answered it (the next message after the card).
    var answer: PastAnswer? = nil
    let open: Bool
    var owner: String? = nil
    var answeredBy: String? = nil
    let toggle: () -> Void

    var body: some View {
        if event.kind == "done" { doneLine } else { askCard }
    }

    /// A past done card: folded to the summary's first sentence and the picked step(s) with the note (as on the web);
    /// a tap shows the whole card.
    @ViewBuilder private var doneLine: some View {
        if open {
            VStack(alignment: .leading, spacing: 8) {
                Button(action: { withAnimation(.snappy) { toggle() } }) {
                    HStack {
                        Spacer()
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel("Fold the card")
                DoneCard(event: event)
                if let note = answer?.note, !note.isEmpty {
                    Text(note).font(.subheadline).foregroundStyle(Palette.inkMuted)
                        .padding(.leading, 10).overlay(alignment: .leading) { Rectangle().fill(Palette.line).frame(width: 2) }
                }
            }
        } else {
            let steps = (event.chosenMany ?? event.chosen.map { [$0] } ?? []).compactMap { i -> String? in
                guard let s = event.nextSteps?[safe: i] else { return nil }
                return s.kind == "new" ? s.label + " (new task)" : s.label
            }
            let note = answer?.note ?? ""
            Button(action: { withAnimation(.snappy) { toggle() } }) {
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Palette.inkFaint)
                        Text(DoneCard.headline(event.summary ?? "")).font(.footnote.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    if !steps.isEmpty {
                        (Text(Image(systemName: "checkmark")).font(.caption2.weight(.bold)) + Text(" " + steps.joined(separator: " · ")).font(.footnote.weight(.semibold))
                            + Text(note.isEmpty ? "" : "  " + note).font(.footnote).foregroundStyle(Palette.inkMuted))
                            .foregroundStyle(Palette.ink).lineLimit(3).padding(.leading, 15)
                    }
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Shows the card")
        }
    }

    /// A past question card: folded to the question and what was picked (with the note) or that the answer is the
    /// message below; a tap shows the whole card with its options (web: AskCard in Chat.tsx).
    @ViewBuilder private var askCard: some View {
        if open {
            AskCard(event: event, owner: owner, answeredBy: answeredBy, answer: answer, fold: { withAnimation(.snappy) { toggle() } })
        } else {
            Button(action: { withAnimation(.snappy) { toggle() } }) {
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: "questionmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Palette.inkFaint)
                        Text(event.question ?? "").font(.footnote.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    PastAnswerLine(event: event, answer: answer).padding(.leading, 15)
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Shows the card")
        }
    }
}

/// An approval card's main action: the passkey page of another site in Safari's in-app view (SFSafariViewController:
/// Safari's own passkeys, iCloud Keychain, for that site's origin). The sheet closes by itself once the card is no
/// longer open (Taskdesk saw the approval, or the person tapped Approved on another device).
struct ApprovalButton: View {
    let approval: ApprovalInfo
    let open: Bool
    @State private var showing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            (Text(approval.label ?? "This approval").font(.subheadline.weight(.semibold)) + Text(" waits for your passkey").font(.subheadline))
                .foregroundStyle(Palette.ink)
            Button { showing = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "lock.fill")
                    Text("Approve with passkey").font(.subheadline.weight(.semibold))
                    Spacer(minLength: 4)
                    Text(approval.host).font(.caption).opacity(0.7).lineLimit(1)
                }
                .padding(.horizontal, 14).frame(height: 44)
                .foregroundStyle(Palette.onInk)
                .background(Palette.ink, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .disabled(!open || URL(string: approval.url) == nil)
            Text(approval.check != nil ? "This card closes by itself once you approved." : "Tap Approved below when you are done.")
                .font(.caption).foregroundStyle(Palette.inkMuted)
        }
        .padding(12)
        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .sheet(isPresented: $showing) {
            if let url = URL(string: approval.url) { SafariView(url: url).ignoresSafeArea() }
        }
        .onChange(of: open) { _, now in if !now { showing = false } }
    }
}

/// How a past card was answered, in one or two lines: the picked option(s) and the note, the written answer below,
/// or why it closed.
struct PastAnswerLine: View {
    let event: ChatEvent
    let answer: PastAnswer?

    var body: some View {
        let opts = event.options ?? []
        if let why = event.closed {
            Text("No longer needed" + (why.isEmpty ? "" : " · " + why)).font(.footnote).foregroundStyle(Palette.inkMuted).lineLimit(2)
        } else if event.approval?.done != nil {
            (Text(Image(systemName: "checkmark")).font(.caption2.weight(.bold)) + Text(" Approved with your passkey").font(.footnote.weight(.semibold)))
                .foregroundStyle(Palette.ink)
        } else if let a = answer, !a.picked.isEmpty {
            let labels = a.picked.compactMap { opts[safe: $0]?.label }.joined(separator: " · ")
            (Text(Image(systemName: "checkmark")).font(.caption2.weight(.bold)) + Text(" " + labels).font(.footnote.weight(.semibold))
                + Text(a.note.isEmpty ? "" : "  " + a.note).font(.footnote).foregroundStyle(Palette.inkMuted))
                .foregroundStyle(Palette.ink).lineLimit(3)
        } else if answer != nil {
            Text("Answered in your message below").font(.footnote).foregroundStyle(Palette.inkMuted)
        }
    }
}

/// What a person's message after a card means for it (web/dock.ts `readAnswer`): the option(s) it picked and the note
/// after them, or a written answer (no picks).
struct PastAnswer: Hashable {
    let eventId: String
    let text: String
    let picked: [Int]
    let note: String

    static func read(eventId: String, options: [Option], text: String) -> PastAnswer {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let replies = options.map { $0.isRemind ? "" : ($0.reply ?? $0.label).trimmingCharacters(in: .whitespacesAndNewlines) }
        let several = "I pick several of the options:\n"
        if t.hasPrefix(several) {
            let parts = t.dropFirst(several.count).components(separatedBy: "\n\n")
            let picked = (parts.first ?? "").split(separator: "\n").compactMap { l -> Int? in
                let r = l.hasPrefix("- ") ? String(l.dropFirst(2)) : String(l)
                return replies.firstIndex { !$0.isEmpty && $0 == r.trimmingCharacters(in: .whitespaces) }
            }
            if !picked.isEmpty {
                return PastAnswer(eventId: eventId, text: text, picked: picked, note: parts.dropFirst().joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines))
            }
        }
        // The longest reply first: "Send" must not win over "Send and archive".
        for i in replies.indices.filter({ !replies[$0].isEmpty }).sorted(by: { replies[$0].count > replies[$1].count }) {
            let r = replies[i]
            if t == r { return PastAnswer(eventId: eventId, text: text, picked: [i], note: "") }
            if t.hasPrefix(r + "\n\n") {
                return PastAnswer(eventId: eventId, text: text, picked: [i], note: String(t.dropFirst(r.count)).trimmingCharacters(in: .whitespacesAndNewlines))
            }
        }
        return PastAnswer(eventId: eventId, text: text, picked: [], note: "")
    }

    /// A question mark outside code and links: the text asks something (web/dock.ts `asksSomething`).
    static func asksSomething(_ text: String) -> Bool {
        text.replacingOccurrences(of: "```[\\s\\S]*?```|`[^`]*`|https?://\\S+", with: "", options: .regularExpression).contains("?")
    }

    /// A side question while a choice card is open (web/dock.ts `sideQuestion`): the message asks something (a "?"
    /// outside code and links), picks none of the card's options, and the card has options to click. It answers no
    /// card: the card stays open for the pick after it.
    static func sideQuestion(card: ChatEvent, text: String) -> Bool {
        let options = card.options ?? []
        let wantsText = card.input != nil || (options.allSatisfy(\.isRemind) && (card.commands ?? []).isEmpty && (card.browser ?? "").isEmpty)
        if card.proposal != nil || wantsText { return false }
        if !asksSomething(text) { return false }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // A pick (also "option + note" with a "?" in the note) is an answer.
        let replies = options.filter { !$0.isRemind }.map { ($0.reply ?? $0.label).trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        if replies.contains(where: { t == $0 || t.hasPrefix($0 + "\n") }) { return false }
        return read(eventId: "", options: options, text: t).picked.isEmpty
    }
}

/// Above the reply box while the open card is scrolled out of sight: what waits; a tap scrolls to the card's top.
struct DockLine: View {
    let text: String
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Circle().fill(Palette.ink).frame(width: 7, height: 7)
                Text(text).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                Spacer(minLength: 4)
                Image(systemName: "chevron.down").font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            }
            .padding(.horizontal, 14).frame(height: 44)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.line))
        }
        .buttonStyle(.plain)
    }
}

/// The "?" next to an option or a next step: the agent explains it before the person decides (also on long-press).
struct ExplainButton: View {
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: "questionmark").font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Palette.inkFaint)
                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("Explain this")
    }
}
