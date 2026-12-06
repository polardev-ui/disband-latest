import SwiftUI

/// Everything you can do with a message, in a drawer you can drag: reactions
/// along the top, then the actions in groups.
struct MessageActionsSheet: View {
    struct Action: Identifiable {
        let id: String
        let symbol: String
        var destructive = false
        let run: () -> Void
    }

    let message: DisplayMessage
    let reacted: Set<String>
    let groups: [[Action]]
    let onReact: (String) -> Void

    @Environment(\.dismiss) private var dismiss

    static let reactions = ["👍", "❤️", "😂", "😮", "😢", "🔥", "🎉", "👀", "😭", "💀", "🙏", "✅",
                                    "👎", "😍", "🤔", "😡", "💯", "👏", "🤣", "🥲", "😎", "🫡", "✨", "💜"]

    var body: some View {
        DrawerShell {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Self.reactions, id: \.self) { emoji in
                        Button {
                            Haptics.tap()
                            dismiss()
                            onReact(emoji)
                        } label: {
                            Text(emoji)
                                .font(.system(size: 25))
                                .frame(width: 48, height: 48)
                                .background(reacted.contains(emoji) ? Brand.accent.opacity(0.35) : Brand.surface, in: Squircle())
                                .overlay(Squircle().strokeBorder(reacted.contains(emoji) ? Brand.accent : .clear, lineWidth: 1.5))
                        }
                        .buttonStyle(PressScaleStyle(scale: 0.88))
                        .accessibilityLabel("React with \(emoji)")
                    }
                }
                .padding(.horizontal, 14)
            }
            .padding(.horizontal, -14)

            ForEach(Array(groups.enumerated()), id: \.offset) { _, actions in
                if !actions.isEmpty {
                    DrawerGroup {
                        ForEach(actions) { action in
                            DrawerRow(title: action.id, symbol: action.symbol,
                                      destructive: action.destructive, action: action.run)
                        }
                    }
                }
            }
        }
    }
}

/// The emoji a double tap leaves on a message.
enum DoubleTapReaction {
    static let key = "settings.doubleTapReaction"
    static let standard = "👍"
    static let off = ""

    /// Nil when double tapping is turned off.
    static var emoji: String? {
        let chosen = UserDefaults.standard.string(forKey: key) ?? standard
        return chosen.isEmpty ? nil : chosen
    }
}

/// Choosing that emoji, from Settings.
struct DoubleTapReactionSheet: View {
    @AppStorage(DoubleTapReaction.key) private var chosen = DoubleTapReaction.standard
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 6)

    var body: some View {
        DrawerShell {
            VStack(spacing: 4) {
                Text("Double-tap reaction").font(.system(size: 18, weight: .bold)).foregroundStyle(Brand.textPrimary)
                Text("Double tap a message to react with this emoji.")
                    .font(.system(size: 14)).foregroundStyle(Brand.textSecondary)
            }
            LazyVGrid(columns: columns, spacing: 8) {
                ForEach(MessageActionsSheet.reactions, id: \.self) { emoji in
                    Button { pick(emoji) } label: {
                        Text(emoji)
                            .font(.system(size: 26))
                            .frame(maxWidth: .infinity, minHeight: 50)
                            .background(chosen == emoji ? Brand.accent.opacity(0.35) : Brand.surface, in: Squircle())
                            .overlay(Squircle().strokeBorder(chosen == emoji ? Brand.accent : .clear, lineWidth: 1.5))
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.9))
                    .accessibilityAddTraits(chosen == emoji ? .isSelected : [])
                }
            }
            TextField("Or type any emoji", text: $typed)
                .font(.system(size: 16))
                .foregroundStyle(Brand.textPrimary)
                .padding(.horizontal, 16)
                .frame(minHeight: 50)
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .onChange(of: typed) { _, text in
                    guard let last = text.last else { return }
                    if last.isEmojiCharacter { pick(String(last)) } else { typed = "" }
                }
            DrawerGroup {
                DrawerRow(title: chosen.isEmpty ? "Double tap is off" : "Turn off double tap",
                          symbol: "hand.tap.fill") { chosen = DoubleTapReaction.off }
            }
        }
    }

    private func pick(_ emoji: String) {
        Haptics.tap()
        chosen = emoji
        dismiss()
    }
}
