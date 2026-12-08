import SwiftUI
import Supabase

/// Secret DMs (migration 0311): messages disappear. This is not end-to-end
/// encryption, and the copy never says it is.
enum SecretMode: String, CaseIterable, Identifiable {
    case off, leave
    case oneDay = "1d", twoDays = "2d", week = "7d"
    var id: String { rawValue }

    var label: String {
        switch self {
        case .off: "Off"
        case .leave: "When you leave the chat"
        case .oneDay: "After 1 day"
        case .twoDays: "After 2 days"
        case .week: "After 1 week"
        }
    }

    var summary: String {
        self == .leave ? "messages disappear when you leave" : "messages disappear \(label.lowercased())"
    }
}

@MainActor
@Observable
final class SecretChatState {
    let threadId: String
    var mode: SecretMode = .off
    var setBy: String?
    /// 0...1 while pulling past the oldest message; 1 = ghost armed.
    var pull: CGFloat = 0

    init(threadId: String) { self.threadId = threadId }

    private struct Row: Decodable {
        let secret_mode: String?
        let secret_set_by: String?
    }

    func load() async {
        guard let row: Row = try? await SupabaseManager.client
            .from("dm_threads").select("secret_mode, secret_set_by")
            .eq("id", value: threadId).single().execute().value else { return }
        mode = SecretMode(rawValue: row.secret_mode ?? "off") ?? .off
        setBy = row.secret_set_by
    }

    func set(_ next: SecretMode, by userId: String?) async {
        struct Params: Encodable { let p_thread: String; let p_mode: String }
        do {
            try await SupabaseManager.client
                .rpc("dm_set_secret_mode", params: Params(p_thread: threadId, p_mode: next.rawValue))
                .execute()
            mode = next
            setBy = userId
        } catch {}
    }

    /// Pull gesture: on goes to "when you leave", on again turns it off.
    func toggle(by userId: String?) async {
        await set(mode == .off ? .leave : .off, by: userId)
    }

    /// Leaving the chat (closing it, or the app going to the background).
    nonisolated static func leave(threadId: String) {
        Task {
            try? await SupabaseManager.client
                .rpc("dm_secret_leave", params: ["p_thread": threadId]).execute()
        }
    }
}

struct SecretChatBanner: View {
    let state: SecretChatState
    let currentUserId: String?
    let peerName: String
    let onChange: () -> Void

    var body: some View {
        if state.mode != .off {
            Button(action: onChange) {
                HStack(spacing: 8) {
                    Image(systemName: "eye.slash.fill").font(.caption)
                    Text("\(state.setBy == currentUserId ? "You" : peerName) turned on Secret Chat · \(state.mode.summary)")
                        .font(.caption.weight(.medium))
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption2)
                }
                .foregroundStyle(Color.purple.opacity(0.95))
                .padding(.horizontal, 12).padding(.vertical, 7)
                .background(Color.purple.opacity(0.12))
            }
            .buttonStyle(.plain)
            .accessibilityHint("Change when messages disappear")
        }
    }
}

/// Shown above the composer while pulling up past the newest message: an
/// arrow, then a ghost at the threshold.
struct SecretPullIndicator: View {
    let state: SecretChatState

    var body: some View {
        let armed = state.pull >= 1
        VStack(spacing: 4) {
            Group {
                if armed { Text("👻").font(.system(size: 30)) }
                else { Image(systemName: "arrow.up").font(.system(size: 18, weight: .semibold)) }
            }
            Text(armed ? (state.mode == .off ? "Let go for Secret Chat" : "Let go to turn off Secret Chat")
                       : "Keep pulling up for Secret Chat")
                .font(.caption2.weight(.medium))
        }
        .foregroundStyle(armed ? Color.purple : Brand.textSecondary)
        .opacity(Double(min(state.pull * 1.6, 1)))
        .scaleEffect(0.7 + 0.3 * state.pull)
        .padding(.bottom, 10)
        .allowsHitTesting(false)
        .animation(.spring(response: 0.25, dampingFraction: 0.7), value: armed)
    }
}

struct SecretChatSettingsSheet: View {
    let state: SecretChatState
    let currentUserId: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            AppForm {
                AppSection {
                    ForEach(SecretMode.allCases) { mode in
                        Button {
                            Task { await state.set(mode, by: currentUserId); dismiss() }
                        } label: {
                            HStack {
                                Text(mode.label).foregroundStyle(Brand.textPrimary)
                                Spacer()
                                if state.mode == mode {
                                    Image(systemName: "checkmark").foregroundStyle(Color.purple)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                    }
                } header: {
                    Text("Delete messages")
                } footer: {
                    Text("Messages disappear for both of you. With \u{201C}When you leave the chat\u{201D}, they vanish for you when you leave, and are deleted for good once you have both left. Messages disappear; they are not encrypted, and the other person can still take screenshots.")
                }
            }
            .background(Brand.background)
            .navigationTitle("Secret Chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .confirmationAction) { CloseButton(label: "Done") { dismiss() } }
            }
        }
        .sheetDetents([.medium, .large])
    }
}
