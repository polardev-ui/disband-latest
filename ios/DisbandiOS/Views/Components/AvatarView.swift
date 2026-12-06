import SwiftUI

/// Circular avatar that loads a remote image with a colored initials fallback.
struct AvatarView: View {
    let url: String?
    let name: String
    var size: CGFloat = 40
    var status: UserStatus? = nil
    /// Optional gradient ring drawn around the avatar (e.g. a profile's accent gradient).
    var ringColors: [Color]? = nil
    var ringWidth: CGFloat = 0
    /// An equipped avatar decoration (shop item id).
    var decoration: String? = nil

    var body: some View {
        // Status dot is the LAST element so it always overlays the ring/avatar.
        ZStack(alignment: .bottomTrailing) {
            avatar
                .overlay {
                    if let ringColors, ringColors.count >= 2, ringWidth > 0 {
                        Circle().strokeBorder(
                            LinearGradient(colors: ringColors,
                                           startPoint: .topLeading, endPoint: .bottomTrailing),
                            lineWidth: ringWidth)
                    }
                }
                .overlay {
                    if let decoration, !decoration.isEmpty {
                        AvatarDecoration(item: decoration, avatarSize: size).id(decoration)
                    }
                }
            if let status {
                Circle()
                    .fill(status.color)
                    .frame(width: size * 0.30, height: size * 0.30)
                    .overlay(Circle().stroke(Brand.background, lineWidth: size * 0.06))
                    .offset(x: size * 0.02, y: size * 0.02)
            }
        }
    }

    @ViewBuilder private var avatar: some View {
        RemoteImage(url: url, contentMode: .fill) { fallback }
            .frame(width: size, height: size)
            .clipShape(Circle())
    }

    private var fallback: some View {
        Circle()
            .fill(Color(seed: name))
            .overlay(
                Text(initials)
                    .font(.system(size: size * 0.4, weight: .semibold))
                    .foregroundStyle(.white)
            )
    }

    /// Two characters, as the web draws them (`initials()` in `utils.ts`).
    private var initials: String { Profile.initials(of: name) }
}

/// An avatar decoration over its photo, in art exported from the web and
/// centred on the photo, so it reaches past it on every side as on desktop.
/// Profile-sized avatars play a film of the decoration's hover performance,
/// where it has one; everywhere else it's a still.
private struct AvatarDecoration: View {
    let item: String
    let avatarSize: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var filmReady = false

    private var playsFilm: Bool { avatarSize >= 80 && !reduceMotion }

    var body: some View {
        ZStack {
            RemoteImage(url: art("png"), contentMode: .fit) { Color.clear }
                .frame(width: avatarSize * 2, height: avatarSize * 2)
                .opacity(playsFilm && filmReady ? 0 : 1)
            if playsFilm {
                // Pieces swing out further than the still reaches, so it's a wider picture.
                StickerImage(url: art("webp")) { filmReady = true }
                    .frame(width: avatarSize * 8 / 3, height: avatarSize * 8 / 3)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func art(_ kind: String) -> String {
        AppConfig.webAppURL.appendingPathComponent("decorations/\(item).\(kind)").absoluteString
    }
}

/// Generic loading / empty / error placeholder.
struct StateView: View {
    enum Kind { case loading, empty, error }
    let kind: Kind
    var title: String = ""
    var systemImage: String = "tray"
    /// Shown under an error as a "Try again" button. Without one, a failure
    /// that is only momentary — a database timeout, a dropped connection —
    /// leaves the reader with nothing to do but back out of the screen.
    var retry: (() async -> Void)? = nil

    @State private var retrying = false

    var body: some View {
        VStack(spacing: 12) {
            switch kind {
            case .loading:
                ProgressView().controlSize(.large).tint(Brand.accent)
            case .empty:
                Image(systemName: systemImage)
                    .font(.system(size: 40))
                    .foregroundStyle(Brand.textMuted)
                Text(title).font(.headline).foregroundStyle(Brand.textSecondary)
            case .error:
                Image(systemName: "exclamationmark.triangle")
                    .font(.system(size: 40))
                    .foregroundStyle(Brand.dnd)
                Text(title.isEmpty ? "Something went wrong" : title)
                    .font(.subheadline)
                    .foregroundStyle(Brand.textSecondary)
                    .multilineTextAlignment(.center)
                if let retry {
                    Button {
                        guard !retrying else { return }
                        retrying = true
                        Task {
                            await retry()
                            retrying = false
                        }
                    } label: {
                        HStack(spacing: 6) {
                            if retrying { ProgressView().tint(Brand.textPrimary) }
                            Text(retrying ? "Trying…" : "Try again")
                        }
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 18)
                        .frame(height: 40)
                        .background(Brand.elevated, in: Squircle())
                        .foregroundStyle(Brand.textPrimary)
                    }
                    .buttonStyle(.plain)
                    .disabled(retrying)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding()
    }
}
