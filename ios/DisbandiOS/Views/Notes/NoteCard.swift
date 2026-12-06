import SwiftUI

/// A note on the board: its picture, the start of its words, and when it was
/// written. Tapping opens the whole note.
struct NoteCard: View {
    let note: Note
    var onOpen: () -> Void
    var onTogglePin: () -> Void
    var onDelete: () -> Void

    private var link: URL? { NoteLinks.only(in: note.content) }

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 0) {
                media
                VStack(alignment: .leading, spacing: 10) {
                    words
                    Text(RelativeTime.compact(note.createdAt))
                        .font(.caption)
                        .foregroundStyle(Brand.textMuted)
                }
                .padding(14)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Brand.surface)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(PressScaleStyle(scale: 0.97))
        .holdMenu {
            Button(action: onTogglePin) {
                Label(note.pinned ? "Unpin" : "Pin to top", systemImage: note.pinned ? "pin.slash" : "pin")
            }
            if !note.content.isEmpty {
                Button { UIPasteboard.general.string = note.content } label: {
                    Label("Copy text", systemImage: "doc.on.doc")
                }
            }
            if let link {
                Button { UIApplication.shared.open(link) } label: {
                    Label("Open link", systemImage: "safari")
                }
            }
            Button(role: .destructive, action: onDelete) { Label("Delete", systemImage: "trash") }
        }
    }

    // MARK: - Pieces

    @ViewBuilder private var media: some View {
        if let raw = note.attachmentUrl, let url = URL(string: raw) {
            switch note.attachmentType {
            case .video:
                VideoThumbnail(url: url, maxWidth: .infinity)
            case .image, .gif, nil:
                NotePicture(url: raw, tallest: 0.75)
            default:
                EmptyView()
            }
        }
    }

    @ViewBuilder private var words: some View {
        if let label = note.fileLabel {
            HStack(spacing: 10) {
                Image(systemName: note.attachmentType == .audio ? "waveform" : "doc.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Brand.accentText)
                    .frame(width: 34, height: 34)
                    .background(Brand.elevated, in: Squircle())
                Text(label)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Brand.textPrimary)
                    .lineLimit(2)
                    .truncationMode(.middle)
            }
        }
        if let link {
            VStack(alignment: .leading, spacing: 3) {
                Text(NoteLinks.site(link))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Brand.accentText)
                    .lineLimit(1)
                if let rest = NoteLinks.path(link) {
                    Text(rest)
                        .font(.caption)
                        .foregroundStyle(Brand.textMuted)
                        .lineLimit(2)
                }
            }
        } else if !note.content.isEmpty {
            Text(note.content)
                .font(wordFont)
                .foregroundStyle(Brand.textPrimary)
                .multilineTextAlignment(.leading)
                .lineLimit(10)
        }
    }

    /// Most notes are a word or two, so those are set larger.
    private var wordFont: Font {
        if let size = EmojiText.jumboSize(for: note.content) { return .system(size: min(size, 40)) }
        return note.content.count <= 28 && note.attachmentUrl == nil ? .title3.weight(.semibold) : .subheadline
    }
}

/// A picture in its own shape, cropped only when it is very tall.
struct NotePicture: View {
    let url: String
    /// Width over height: nothing is drawn taller than this.
    var tallest: CGFloat = 0.5

    @State private var loaded: CGFloat?

    var body: some View {
        let natural = loaded ?? MediaSize.shared.aspect(for: url).map { CGFloat($0) } ?? 1
        Brand.elevated
            .aspectRatio(max(natural, tallest), contentMode: .fit)
            .overlay {
                RemoteImage(url: url, contentMode: .fill) {
                    ProgressView().controlSize(.small).tint(Brand.textMuted)
                } onLoad: { image in
                    loaded = image.size.width / max(image.size.height, 1)
                }
                .allowsHitTesting(false)
            }
            .clipped()
            .accessibilityLabel("Picture")
    }
}

extension Note {
    /// The name to show for something that isn't a picture or a video.
    var fileLabel: String? {
        guard let attachmentUrl else { return nil }
        switch attachmentType {
        case .file, .audio, .unknown, .sticker:
            if let attachmentName, !attachmentName.isEmpty { return attachmentName }
            let last = URL(string: attachmentUrl)?.lastPathComponent ?? ""
            return last.isEmpty ? "File" : last
        case .poll:
            return "Poll"
        default:
            return nil
        }
    }
}

/// Finding the web addresses in a note.
enum NoteLinks {
    private static let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    static func all(in text: String) -> [URL] {
        let range = NSRange(text.startIndex..., in: text)
        var seen = Set<URL>()
        return (detector?.matches(in: text, range: range) ?? [])
            .compactMap(\.url)
            .filter { ["http", "https"].contains($0.scheme?.lowercased() ?? "") && seen.insert($0).inserted }
    }

    /// The address, when it is all the note says.
    static func only(in text: String) -> URL? {
        guard text.hasPrefix("http"), !text.contains(where: \.isWhitespace),
              let url = URL(string: text), url.host() != nil else { return nil }
        return url
    }

    static func site(_ url: URL) -> String {
        let host = url.host() ?? url.absoluteString
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    static func path(_ url: URL) -> String? {
        let path = url.path()
        return path.isEmpty || path == "/" ? nil : path
    }
}
