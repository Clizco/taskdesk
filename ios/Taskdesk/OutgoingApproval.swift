import LocalAuthentication
import SwiftUI

/// A message an agent wants to send to other people, held until the person approves it (server/outgoingreq.ts; on with
/// Settings › Behavior › Approve outgoing messages on Taskdesk, off by default). Shown in the approval popup
/// (ApprovalPrompt.swift) and on the task's approvals card: recipients, channel and the exact text.
struct OutgoingRequest: Codable, Identifiable {
    var id: String
    var taskId: String
    var taskTitle: String
    var channel: String
    var tool: String
    var recipients: [String]
    var subject: String?
    var text: String
    var state: String
    var createdAt: Double
    var decidedAt: Double?

    var to: String { recipients.isEmpty ? tr("Unknown recipients") : recipients.joined(separator: ", ") }
}

extension ApproveActions {
    /// Face ID, then the approval of exactly this message (the agent's same call goes through once).
    static func outgoing(api: API, _ r: OutgoingRequest) async -> Note? {
        let ctx = LAContext()
        do {
            guard try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: tr("Send this message to {to}", ["to": r.to]) + " (\(r.channel))") else { return nil }
        } catch { return nil }
        do {
            _ = try await api.send("/api/vault/outgoing/\(r.id)/approve", method: "POST", body: [:], timeout: 20)
            return (true, tr("Approved. The agent sends it now."))
        } catch { return (false, error.localizedDescription) }
    }
}
